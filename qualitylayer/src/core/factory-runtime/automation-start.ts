// What a due automation starts: a report under Runs, a round, one task, or one per changed pull request or
// event.

import type { Ctx } from "../../ctx.ts"
import type {
  FactoryAutomationDef,
  FactoryRef,
  FactorySpec,
  LocalAutomationRuntimeState,
} from "../../factory-contracts.ts"
import { pidDomain, procStart } from "../process-info.ts"
import { collectDeltas } from "./automation-deltas.ts"
import {
  dispatchInboundAutomationTask,
  type InboundDispatchCallback,
} from "./automation-dispatch.ts"
import { newEvents, noteSpent, noteStart } from "./automation-events.ts"
import { onlyReports } from "./automation-overlap.ts"
import { executeRunLog, type HeadlessRunner } from "./automation-runs.ts"
import type { DueSlots } from "./due-slots.ts"
import { consentEnded } from "./enabled-automations.ts"
import type { ForgeKind } from "./forge-command.ts"
import type { fetchForgePrDelta, PrDeltaItem } from "./forge-pr-delta.ts"
import { githubEventOf } from "./github-event-names.ts"
import { aroundIssues, type GithubEvent } from "./github-events.ts"
import type { FrozenCopy } from "./local-state-shape.ts"
import { sha256Text } from "./pin-record.ts"
import { claimPrEffect, updatePrEffectState } from "./pr-effect-ledger.ts"
import { frozenPlace } from "./round-frozen.ts"
import { openWork } from "./round-work.ts"
import { timeWords } from "./schedule-words.ts"
import {
  changeSchedulerEntry,
  type ProcessAtWork,
  type StoredAutomationEntry,
} from "./scheduler-state.ts"
import { wrapUntrustedInboundEvent } from "./untrusted-event.ts"

/** How a start ended: heads are the new PR cursors, absent when the ones before it stand. */
export type Ending = {
  outcome: LocalAutomationRuntimeState["lastOutcome"]
  dispatched?: number
  heads?: Record<string, string>
  lastError?: string
  /** The report it wrote under Runs. */
  run?: string
}

export type TickInput = {
  ref: FactoryRef
  checkoutRoot: string
  automation: FactoryAutomationDef
  definitionDigest: string
  spec?: FactorySpec
  onDispatch?: InboundDispatchCallback
  fetchDelta?: typeof fetchForgePrDelta
  runner?: HeadlessRunner
  planLeftPercent?: number
  instructions?: string
}

/** One automation that may run: what it remembered before, and the schedule slot it starts for. */
export type Tick = {
  ctx: Ctx
  input: TickInput
  now: number
  prev: StoredAutomationEntry
  slot: DueSlots | null
  /** For a round: the copy of the repository its commands run in. */
  frozen?: FrozenCopy
  /** The person asked for one now: whatever is open counts, also what an earlier one took up. */
  asked?: true
}

/** A trigger on a background factory starts a round, whatever its dispatch mode says. */
export const startsRound = ({ spec }: TickInput): boolean => spec?.background === true

export const reportsOnly = (input: TickInput): boolean =>
  !startsRound(input) && onlyReports(input.automation, input.spec)

/** The forge whose pull requests it watches; undefined for one that only follows a schedule. */
export function forgeOf({ automation: def, spec }: TickInput): ForgeKind | undefined {
  const provider = def.triggers.find(
    (t) => ["github", "bitbucket", "forge"].includes(t.provider) && githubEventOf(t) === null,
  )?.provider
  if (provider === "github" || provider === "bitbucket") return provider
  const watches = provider || def.delta || def.pullRequests
  return watches ? (spec?.pr?.forge ?? "github") : undefined
}

const isTimed = ({ automation }: TickInput): boolean =>
  automation.triggers.some(({ schedule }) => schedule !== undefined)

/** Claims an item's effect across all sources; null when another one has it already. */
async function claimItem(
  { ctx, input }: Tick,
  item: PrDeltaItem,
  heads: Readonly<Record<string, string>>,
): Promise<string | null> {
  const cursor = heads[`${item.repository}\0${item.number}`] ?? heads[String(item.number)]
  // A cursor is the PR's state fingerprint (JSON), never a bare head SHA.
  const eventKind = cursor ? `${item.eventKind}:${sha256Text(cursor)}` : item.eventKind
  const claim = await claimPrEffect(ctx, input.ref.projectId, {
    forge: item.forge,
    repository: item.repository,
    pullRequest: item.number,
    eventKind,
    headSha: item.headSha,
    claimedBy: `${input.ref.factoryId}:${input.automation.id}`,
  })
  return claim.claimed ? claim.claim.key : null
}

type Dispatch = (
  event: Omit<
    Parameters<InboundDispatchCallback>[0],
    "automation" | "checkoutRoot" | "coalescedCount" | "definitionDigest" | "ref"
  >,
) => Promise<unknown>

const dispatcherOf = ({ ctx, input, slot }: Tick): Dispatch => {
  const onDispatch = input.onDispatch ?? ((event) => dispatchInboundAutomationTask(ctx, event))
  const { ref, automation, checkoutRoot, definitionDigest } = input
  const coalescedCount = slot?.coalescedCount ?? 0
  return (event) =>
    onDispatch({ ref, automation, checkoutRoot, definitionDigest, coalescedCount, ...event })
}

/** One task per changed pull request that no other source has taken. */
async function dispatchItems(
  tick: Tick,
  items: readonly PrDeltaItem[],
  heads: Record<string, string>,
): Promise<Ending> {
  const { ctx, input } = tick
  const dispatch = dispatcherOf(tick)
  let dispatched = 0
  for (const item of items) {
    const key = await claimItem(tick, item, heads)
    if (key === null) continue
    await updatePrEffectState(ctx, input.ref.projectId, key, "sending")
    try {
      await dispatch({
        eventKey: key,
        prDelta: item,
        waitedFor: isTimed(input),
        untrustedEnvelope: wrapUntrustedInboundEvent({ ...item }),
      })
      await updatePrEffectState(ctx, input.ref.projectId, key, "confirmed")
      dispatched++
    } catch (error) {
      await updatePrEffectState(ctx, input.ref.projectId, key, "unknown", String(error))
      return { outcome: "failed", dispatched, lastError: String(error) }
    }
  }
  return { outcome: dispatched ? "dispatched" : "no-op", dispatched, heads }
}

const markReport = (ctx: Ctx, { ref, automation }: TickInput, report?: ProcessAtWork) =>
  changeSchedulerEntry(ctx, ref, automation.id, (kept) => ({ ...kept, report }))

/**
 * One report under Runs: `reported` when it was written. `read` is called once an agent starts on it, and
 * from then on it is spent: one that failed is not written again every minute, only at its next time.
 */
async function reportUnderRuns(
  { ctx, input, slot }: Tick,
  items: PrDeltaItem[],
  envelope: string,
  reported: Ending,
  read: () => Promise<void> = async () => {},
): Promise<Ending> {
  const { pid } = process
  let wasRead = false
  await markReport(ctx, input, { pid, procStart: procStart(pid), pidDomain: pidDomain() })
  try {
    const { status, title, runId } = await executeRunLog(ctx, input, items, envelope, async () => {
      wasRead = true
      await read()
    })
    if (status !== "paused" && status !== "failed") return { ...reported, run: runId }
    const heads = wasRead && slot === null ? reported.heads : undefined
    return { outcome: status, lastError: title, run: runId, heads }
  } finally {
    await markReport(ctx, input)
  }
}

/** One round for whatever is new; nothing new starts nothing and asks no model. */
async function roundOf(
  tick: Tick,
  again: boolean,
  { started, ...event }: Parameters<Dispatch>[0] & { started: Ending },
): Promise<Ending> {
  const { ctx, input, frozen } = tick
  const { ref, checkoutRoot, automation, definitionDigest, spec } = input
  const trigger = { ref, checkoutRoot, automationId: automation.id }
  if (!spec || !frozen) return { outcome: "blocked-consent" }
  if ((await consentEnded(ctx, trigger, { digest: definitionDigest, frozen })) !== null)
    return { outcome: "blocked-consent" }
  const place = await frozenPlace(ctx, trigger, frozen, true)
  const { work, due, lastError } = await openWork(place.ctx, ref, automation.id, {
    checkoutRoot: place.root,
    spec,
    again,
  })
  if (due) {
    await dispatcherOf(tick)({ ...event, work, frozen })
    return { ...started, lastError }
  }
  return lastError ? { outcome: "failed", lastError } : { outcome: "no-op", heads: started.heads }
}

/** What a due trigger saw change, with the new cursors; `forge` is undefined for a schedule alone. */
type Changes = {
  items: PrDeltaItem[]
  heads: Record<string, string>
  forge: ForgeKind | undefined
}

/** Starts what the changes call for: a report under Runs, a round, one task, or one per change. */
async function startFor(tick: Tick, { items, heads, forge }: Changes): Promise<Ending> {
  const { input, now, prev, slot, asked } = tick
  const coalescedCount = slot?.coalescedCount ?? 0
  const eventKey = asked
    ? `asked:${input.automation.id}:${now}`
    : `cron:${input.automation.id}:${slot?.dueSlotUtcMs ?? now}`
  const untrustedEnvelope = wrapUntrustedInboundEvent({ eventKey, items, coalescedCount })
  const started: Ending = {
    outcome: coalescedCount ? "coalesced-sleep" : "dispatched",
    dispatched: 1,
    heads: forge ? heads : prev.prHeads,
  }
  if (reportsOnly(input)) return reportUnderRuns(tick, items, untrustedEnvelope, started)
  if (startsRound(input)) {
    const changes = items.length > 0 ? untrustedEnvelope : ""
    return roundOf(tick, asked === true, { eventKey, untrustedEnvelope, changes, started })
  }
  if (forge && !asked) return dispatchItems(tick, items, heads)
  const due = slot?.dueSlotUtcMs ?? now
  const title = asked ? "run now" : `due ${timeWords(due, input.spec?.timezone ?? "UTC")}`
  await dispatcherOf(tick)({ eventKey, title, untrustedEnvelope, waitedFor: isTimed(input) })
  return started
}

/** A due schedule, or what changed on the pull requests it watches. */
export async function startDue(tick: Tick): Promise<Ending> {
  const { ctx, input, prev, asked } = tick
  const forge = forgeOf(input)
  const heads: Record<string, string> = Object.create(null)
  const items: PrDeltaItem[] = []
  if (forge) await collectDeltas(ctx, input, forge, asked ? {} : prev.prHeads, { items, heads })
  return forge && items.length === 0
    ? { outcome: "no-op", heads }
    : startFor(tick, { items, heads, forge })
}

const started = (ending: Ending): boolean => (ending.dispatched ?? 0) > 0

/** One report or one round for all of them. */
async function startOnce(
  tick: Tick,
  eventKey: string,
  events: readonly GithubEvent[],
): Promise<Ending> {
  const { ctx, input } = tick
  const factsOf = (pull: boolean) =>
    events.filter((each) => each.pull === pull).map(({ facts }) => facts)
  // A round may act on the pull requests under `items`.
  const heard = { items: factsOf(true), events: factsOf(false) }
  const ending: Ending = { outcome: "dispatched", dispatched: 1 }
  if (reportsOnly(input)) {
    const around = await aroundIssues(ctx, input.checkoutRoot, events)
    const all = wrapUntrustedInboundEvent({ ...heard, ...around })
    return reportUnderRuns(tick, [], all, ending, () => noteSpent(ctx, input))
  }
  const envelope = wrapUntrustedInboundEvent(heard)
  return roundOf(tick, true, {
    eventKey,
    untrustedEnvelope: envelope,
    changes: envelope,
    started: ending,
  })
}

/** Starts for events under one key. One that did not work out is settled by the next look. */
async function startHeard(
  { ctx, input }: Tick,
  events: readonly GithubEvent[],
  start: (eventKey: string) => Promise<Ending>,
): Promise<Ending> {
  const eventKey = events.map(({ key }) => key).join(", ")
  await noteStart(ctx, input, eventKey, events)
  const ending = await start(eventKey)
  if (started(ending) || ending.outcome === "no-op") await noteSpent(ctx, input)
  return ending
}

/** What is new on GitHub starts one round or one report, or a task for each event; null: nothing is. */
export async function startForEvents(tick: Tick): Promise<Ending | null> {
  const { ctx, input, prev } = tick
  const fresh = await newEvents(ctx, input, prev.events)
  if (fresh.length === 0) return null
  if (startsRound(input) || reportsOnly(input))
    return startHeard(tick, fresh, (eventKey) => startOnce(tick, eventKey, fresh))
  const ending: Ending = { outcome: "dispatched", dispatched: fresh.length }
  for (const event of fresh)
    await startHeard(tick, [event], async (eventKey) => {
      const untrustedEnvelope = wrapUntrustedInboundEvent(event.facts)
      await dispatcherOf(tick)({ eventKey, title: event.title, untrustedEnvelope })
      return ending
    })
  return ending
}
