// One bounded tick of one automation: whether it may run and is due, what changed, and what it starts.

import type { Ctx } from "../../ctx.ts"
import type {
  FactoryAutomationDef,
  FactoryRef,
  FactorySpec,
  LocalAutomationRuntimeState,
} from "../../factory-contracts.ts"
import { collectDeltas } from "./automation-deltas.ts"
import {
  dispatchInboundAutomationTask,
  type InboundDispatchCallback,
} from "./automation-dispatch.ts"
import { detectAutomationOverlap, onlyReports } from "./automation-overlap.ts"
import { executeRunLog, type HeadlessRunner } from "./automation-runs.ts"
import { evaluateUtcWatermark, type WatermarkResult } from "./cron-watermark.ts"
import type { ForgeKind } from "./forge-command.ts"
import type { fetchForgePrDelta, PrDeltaItem } from "./forge-pr-delta.ts"
import { type LocalAutomationToggleRecord, readLocalAutomationRecord } from "./local-state.ts"
import { sha256Text } from "./pin-record.ts"
import { claimPrEffect, updatePrEffectState } from "./pr-effect-ledger.ts"
import {
  entryKey,
  readSchedulerState,
  type StoredAutomationEntry,
  writeSchedulerEntry,
} from "./scheduler-state.ts"
import { wrapUntrustedInboundEvent } from "./untrusted-event.ts"

type Outcome = LocalAutomationRuntimeState["lastOutcome"]
type TickResult = { outcome: Outcome; dispatched: number; coalescedCount: number }
/** How a due tick ended: heads are the new PR cursors, absent when the ones before it stand. */
type Ending = {
  outcome: Outcome
  dispatched?: number
  heads?: Record<string, string>
  lastError?: string
}

type TickInput = {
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

const inFlight = new Set<string>()

/** One automation's tick once it may run: what it remembered before, and the schedule slot it fires for. */
type Tick = {
  ctx: Ctx
  input: TickInput
  now: number
  prev: StoredAutomationEntry
  slot: WatermarkResult | null
}

/**
 * Run one bounded 0-token tick for a single automation:
 * - Refuses to run when disabled locally, consent stale, or suppressed by overlap (`keep-existing`).
 * - Evaluates UTC cron watermark or 0-token PR delta check.
 * - Claims cross-source PR effect ledger before dispatching.
 * - Produces 0 LLM tokens and 0 dispatches on no-op!
 */
export async function tickAutomationOnce(ctx: Ctx, input: TickInput) {
  const key = `${ctx.home}::${input.ref.projectId}::${entryKey(input.ref, input.automation.id)}`
  if (inFlight.has(key))
    return { outcome: "suppressed-overlap" as const, dispatched: 0, coalescedCount: 0 }
  inFlight.add(key)
  try {
    return await tickUnlocked(ctx, input)
  } finally {
    inFlight.delete(key)
  }
}

const neverTicked = (now: number): StoredAutomationEntry => ({
  lastWatermarkUtcMs: now,
  lastTickAt: null,
  lastOutcome: "idle",
  noOpCountSinceLastDispatch: 0,
  missedTicksCoalesced: 0,
  expiredSlotsSkipped: 0,
  prHeads: Object.create(null) as Record<string, string>,
})

/** Why a switched-on automation does not run: its consent is for an earlier definition, or another watcher is at work. */
async function refusalOf(
  ctx: Ctx,
  input: TickInput,
  local: LocalAutomationToggleRecord,
): Promise<"blocked-consent" | "suppressed-overlap" | null> {
  if (local.consentedDefinitionDigest !== input.definitionDigest) return "blocked-consent"
  if (onlyReports(input.automation, input.spec)) return null
  const overlap = await detectAutomationOverlap(
    ctx,
    input.checkoutRoot,
    input.automation,
    local.overlapResolution,
  )
  return overlap?.resolution === "keep-existing" ? "suppressed-overlap" : null
}

/** The slot its schedule says about now; null when it has no schedule. */
function slotOf(
  def: FactoryAutomationDef,
  lastWatermarkUtcMs: number,
  nowMs: number,
): WatermarkResult | null {
  const cron = def.triggers.find((t) => t.schedule)?.schedule
  if (!cron) return null
  return evaluateUtcWatermark({
    cronExpr: cron.cronUtc,
    lastWatermarkUtcMs,
    nowMs,
    missed: def.missed,
    maxLatenessSeconds: def.maxLatenessSeconds,
  })
}

/** The forge whose pull requests it watches; undefined for one that only follows a schedule. */
function forgeOf({ automation: def, spec }: TickInput): ForgeKind | undefined {
  const provider = def.triggers.find((t) =>
    ["github", "bitbucket", "forge"].includes(t.provider),
  )?.provider
  if (provider === "github" || provider === "bitbucket") return provider
  const watches = provider || def.delta || def.pullRequests
  return watches ? (spec?.pr?.forge ?? "github") : undefined
}

/** The stored entry once this tick's slot is dealt with. */
function entryAfter({ prev, slot, now }: Tick): StoredAutomationEntry {
  return {
    ...prev,
    lastWatermarkUtcMs: slot?.clockRollback ? prev.lastWatermarkUtcMs : now,
    lastTickAt: now,
    missedTicksCoalesced: prev.missedTicksCoalesced + (slot?.coalescedCount ?? 0),
    expiredSlotsSkipped: prev.expiredSlotsSkipped + (slot?.expiredSkipped ?? 0),
  }
}

async function finish(
  tick: Tick,
  { outcome, dispatched = 0, heads = tick.prev.prHeads, lastError }: Ending,
): Promise<TickResult> {
  const { ctx, input, prev, slot } = tick
  await writeSchedulerEntry(ctx, input.ref, input.automation.id, {
    ...entryAfter(tick),
    lastOutcome: outcome,
    lastError,
    prHeads: heads,
    noOpCountSinceLastDispatch: dispatched
      ? 0
      : prev.noOpCountSinceLastDispatch + Number(outcome === "no-op"),
  })
  return { outcome, dispatched, coalescedCount: slot?.coalescedCount ?? 0 }
}

/**
 * Nothing was due, so nothing was checked: what the last real check said stands. A refusal that no
 * longer holds does not.
 */
async function finishNotDue(tick: Tick, coalescedCount: number): Promise<TickResult> {
  const { ctx, input, prev } = tick
  const refused =
    prev.lastOutcome === "blocked-consent" || prev.lastOutcome === "suppressed-overlap"
  await writeSchedulerEntry(ctx, input.ref, input.automation.id, {
    ...entryAfter(tick),
    ...(refused ? { lastOutcome: "no-op" as const } : {}),
  })
  return { outcome: "no-op", dispatched: 0, coalescedCount }
}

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

type Dispatch = (event: {
  eventKey: string
  untrustedEnvelope: string
  prDelta?: PrDeltaItem
}) => Promise<void>

/** One task per changed pull request that no other source has taken. */
async function dispatchItems(
  tick: Tick,
  items: readonly PrDeltaItem[],
  heads: Record<string, string>,
  dispatch: Dispatch,
): Promise<Ending> {
  const { ctx, input } = tick
  let dispatched = 0
  for (const item of items) {
    const key = await claimItem(tick, item, heads)
    if (key === null) continue
    await updatePrEffectState(ctx, input.ref.projectId, key, "sending")
    try {
      await dispatch({
        eventKey: key,
        prDelta: item,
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

/** One report under Runs: `reported` when it was written; a run held back or failed keeps the old cursors. */
async function reportUnderRuns(
  { ctx, input }: Tick,
  items: PrDeltaItem[],
  envelope: string,
  reported: Ending,
): Promise<Ending> {
  const { status, title } = await executeRunLog(ctx, input, items, envelope)
  return status === "paused" || status === "failed"
    ? { outcome: status, lastError: title }
    : reported
}

/** Reads what changed and starts what it calls for: a report under Runs, one task, or one per change. */
async function runDueTick(tick: Tick): Promise<Ending> {
  const { ctx, input, now, prev, slot } = tick
  const forge = forgeOf(input)
  if (!forge && !slot) return { outcome: "no-op" }
  const def = input.automation
  const coalescedCount = slot?.coalescedCount ?? 0
  const fired = coalescedCount ? "coalesced-sleep" : "dispatched"
  const heads: Record<string, string> = Object.create(null)
  const items: PrDeltaItem[] = []
  if (forge) {
    await collectDeltas(ctx, input, forge, prev.prHeads, { items, heads })
    if (!items.length) return { outcome: "no-op", heads }
  }
  const eventKey = `cron:${def.id}:${slot?.dueSlotUtcMs ?? now}`
  const untrustedEnvelope = wrapUntrustedInboundEvent({ eventKey, items, coalescedCount })
  if (onlyReports(def, input.spec)) {
    return reportUnderRuns(tick, items, untrustedEnvelope, { outcome: fired, dispatched: 1, heads })
  }
  const onDispatch = input.onDispatch ?? ((event) => dispatchInboundAutomationTask(ctx, event))
  const dispatch: Dispatch = (event) =>
    onDispatch({
      ref: input.ref,
      automation: def,
      checkoutRoot: input.checkoutRoot,
      definitionDigest: input.definitionDigest,
      coalescedCount,
      ...event,
    })
  if (forge) return dispatchItems(tick, items, heads, dispatch)
  await dispatch({ eventKey, untrustedEnvelope })
  return { outcome: fired, dispatched: 1 }
}

async function tickUnlocked(ctx: Ctx, input: TickInput): Promise<TickResult> {
  const { ref, automation } = input
  const now = ctx.clock.now()
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  const file = await readSchedulerState(ctx, ref.projectId)
  const prev = file.entries[entryKey(ref, automation.id)] ?? neverTicked(now)

  if (!automation.enabledInDefinition || !local?.enabledLocally)
    return { outcome: "paused", dispatched: 0, coalescedCount: 0 }
  const refusal = await refusalOf(ctx, input, local)
  if (refusal !== null) {
    await writeSchedulerEntry(ctx, ref, automation.id, {
      ...prev,
      lastTickAt: now,
      lastOutcome: refusal,
    })
    return { outcome: refusal, dispatched: 0, coalescedCount: 0 }
  }

  const slot = slotOf(automation, prev.lastWatermarkUtcMs, now)
  const tick: Tick = { ctx, input, now, prev, slot }
  if (slot && !slot.shouldFire) return finishNotDue(tick, slot.coalescedCount)
  const ending = await runDueTick(tick).catch(
    (error): Ending => ({ outcome: "failed", lastError: String(error) }),
  )
  // Outside the catch: a state file that cannot be written is the caller's failure, not this tick's.
  return finish(tick, ending)
}
