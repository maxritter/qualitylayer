// One bounded tick of one automation: whether it may run, what is due or new, and what it starts.

import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef, LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"
import { HeldBack } from "./automation-dispatch.ts"
import { listensToGithub, otherAccount } from "./automation-events.ts"
import { detectAutomationOverlap } from "./automation-overlap.ts"
import {
  type Ending,
  forgeOf,
  reportsOnly,
  startDue,
  startForEvents,
  startsRound,
  type Tick,
  type TickInput,
} from "./automation-start.ts"
import { type DueSlots, dueSlots, schedulesOf } from "./due-slots.ts"
import { type LocalAutomationToggleRecord, readLocalAutomationRecord } from "./local-state.ts"
import { openChange } from "./open-change.ts"
import { inboundSchedulerStatePath } from "./paths.ts"
import { sha256Text } from "./pin-record.ts"
import {
  changeSchedulerEntry,
  entryKey,
  neverTicked,
  readSchedulerEntry,
  type StoredAutomationEntry,
  writeSchedulerEntry,
} from "./scheduler-state.ts"

type Outcome = LocalAutomationRuntimeState["lastOutcome"]
type TickResult = { outcome: Outcome; dispatched: number; coalescedCount: number }

/**
 * One look or start of an automation at a time, whichever process it is in: the App's server and a command
 * line never start the same one twice. Null when another is at it for longer than `waitMs`.
 */
export async function aloneWith<T>(
  ctx: Ctx,
  { ref, automation }: Pick<TickInput, "ref"> & { automation: Pick<FactoryAutomationDef, "id"> },
  waitMs: number,
  action: () => Promise<T>,
): Promise<T | null> {
  const name = sha256Text(entryKey(ref, automation.id)).slice(0, 12)
  const path = `${inboundSchedulerStatePath(ctx, ref.projectId)}.${name}.lock`
  let begun = false
  const begin = () => {
    begun = true
    return action()
  }
  return ctx.fs.withLock(path, begin, { waitMs }).catch((error) => {
    if (error instanceof WorkflowStateBusy && !begun) return null
    throw error
  })
}

/**
 * Runs one bounded tick of a single automation:
 * - Refuses when it is off here, its consent is for an earlier definition, or another watcher does the work.
 * - Looks at its schedules, the pull requests it watches and the events it listens for.
 * - Costs no tokens and starts nothing when nothing is due and nothing is new.
 */
export async function tickAutomationOnce(ctx: Ctx, input: TickInput): Promise<TickResult> {
  const ticked = await aloneWith(ctx, input, 0, () => tickAlone(ctx, input))
  return ticked ?? { outcome: "suppressed-overlap", dispatched: 0, coalescedCount: 0 }
}

/** Why a switched-on automation does not run: its consent is for an earlier definition or another account, or another watcher is at work. */
async function refusalOf(
  ctx: Ctx,
  input: TickInput,
  local: LocalAutomationToggleRecord,
  login: string | undefined,
): Promise<"blocked-consent" | "suppressed-overlap" | null> {
  if (local.consentedDefinitionDigest !== input.definitionDigest) return "blocked-consent"
  if (startsRound(input) && !local.frozen) return "blocked-consent"
  if (await otherAccount(ctx, input, login)) return "blocked-consent"
  if (reportsOnly(input)) return null
  const overlap = await detectAutomationOverlap(
    ctx,
    input.checkoutRoot,
    input.automation,
    local.overlapResolution,
  )
  return overlap?.resolution === "keep-existing" ? "suppressed-overlap" : null
}

/** What its schedules say about now, with a slot that waited; null when it has none. */
function slotOf({ automation: def, spec }: TickInput, prev: StoredAutomationEntry, nowMs: number) {
  const schedules = schedulesOf(def, spec?.timezone)
  if (!schedules) return null
  const { lastWatermarkUtcMs, waits } = prev
  const { missed, maxLatenessSeconds } = def
  const slot = dueSlots({ schedules, lastWatermarkUtcMs, nowMs, missed, maxLatenessSeconds })
  if (waits === undefined || missed === "skip") return slot
  return slot.shouldFire
    ? { ...slot, coalescedCount: slot.coalescedCount + 1 }
    : { ...slot, shouldFire: true, dueSlotUtcMs: waits }
}

/** The stored entry once this tick's slot is dealt with, or `waits` for a change to be closed. */
function entryAfter({ prev, slot, now }: Tick, waits?: number): StoredAutomationEntry {
  return {
    ...prev,
    waits,
    lastWatermarkUtcMs: slot?.clockRollback ? prev.lastWatermarkUtcMs : now,
    lastTickAt: now,
    // A time that waits is not missed; it counts once, when it starts.
    missedTicksCoalesced:
      prev.missedTicksCoalesced + (waits === undefined ? (slot?.coalescedCount ?? 0) : 0),
    expiredSlotsSkipped: prev.expiredSlotsSkipped + (slot?.expiredSkipped ?? 0),
  }
}

async function finish(
  tick: Tick,
  { outcome, dispatched = 0, heads = tick.prev.prHeads, lastError }: Ending,
  waits?: number,
): Promise<TickResult> {
  const { ctx, input, prev, slot } = tick
  await writeSchedulerEntry(ctx, input.ref, input.automation.id, {
    ...entryAfter(tick, waits),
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
async function finishNotDue(tick: Tick, left: StoredAutomationEntry): Promise<TickResult> {
  const { ctx, input, prev, slot } = tick
  const refused =
    prev.lastOutcome === "blocked-consent" || prev.lastOutcome === "suppressed-overlap"
  await writeSchedulerEntry(ctx, input.ref, input.automation.id, {
    ...left,
    ...(refused ? { lastOutcome: "no-op" as const } : {}),
  })
  return { outcome: "no-op", dispatched: 0, coalescedCount: slot?.coalescedCount ?? 0 }
}

/** Only one works for a trigger at a time, so a report still marked now lost its process. */
const closeReport = (ctx: Ctx, { ref, automation }: TickInput): Promise<void> =>
  changeSchedulerEntry(ctx, ref, automation.id, ({ report: _ended, ...kept }) => ({
    ...kept,
    lastOutcome: "failed",
    lastError: "Its process ended before the report was written.",
  }))

/** What the automation remembers, and whether its round is still at work; a dead one is closed first. */
export async function standing(ctx: Ctx, input: TickInput, now: number, enabledAt: number) {
  const { ref, automation, checkoutRoot } = input
  const remembered = async () => {
    const entry =
      (await readSchedulerEntry(ctx, ref, automation.id)) ?? neverTicked(enabledAt || now)
    const { waits } = entry
    return {
      ...entry,
      // What came before it was switched on starts nothing.
      lastWatermarkUtcMs: Math.max(entry.lastWatermarkUtcMs, enabledAt),
      waits: waits !== undefined && waits > enabledAt ? waits : undefined,
    }
  }
  let prev = await remembered()
  if (prev.report) {
    await closeReport(ctx, input)
    prev = await remembered()
  }
  if (!prev.round) return { prev, atWork: false }
  const { roundGoesOn } = await import("./round-end.ts")
  const atWork = await roundGoesOn(
    ctx,
    { ref, automationId: automation.id, checkoutRoot },
    prev.round,
  )
  return { prev: await remembered(), atWork }
}

const endingOf = (start: Promise<Ending | null>): Promise<Ending | null> =>
  start.catch(
    (error): Ending => ({
      outcome: error instanceof HeldBack ? "paused" : "failed",
      lastError: error instanceof Error ? error.message : String(error),
    }),
  )

const startedBy = (ending: Ending | null): number => ending?.dispatched ?? 0

/** The events' ending and the schedule's as one: what started counts before what did not. */
function together(heard: Ending | null, own: Ending | null): Ending | null {
  if (!heard || !own) return own ?? heard
  const quiet = own.outcome === "no-op" && startedBy(own) === 0
  const leading = startedBy(heard) > 0 || quiet ? { ...own, outcome: heard.outcome } : own
  const errors = [heard.lastError, own.lastError].filter(Boolean)
  return {
    ...leading,
    dispatched: startedBy(heard) + startedBy(own),
    lastError: errors.length > 0 ? errors.join("\n") : undefined,
  }
}

/** What is new on GitHub, then what is due; null when neither had anything to look at. */
async function work(tick: Tick, due: boolean): Promise<Ending | null> {
  const { input } = tick
  const heard = listensToGithub(input) ? await endingOf(startForEvents(tick)) : null
  // One round at a time: the one for the events covers the slot that came with them.
  if (!due || (startsRound(input) && startedBy(heard) > 0)) return heard
  return together(heard, await endingOf(startDue(tick)))
}

const waitsForTurn = ({ overlap }: FactoryAutomationDef, slot: DueSlots | null): boolean =>
  overlap === "queue-one" && slot?.shouldFire !== false

/** Whether its schedule's time waits for the change it opened last; the host is asked only when a time comes. */
async function isHeld({ ctx, input, prev, slot }: Tick): Promise<boolean> {
  if (!slot?.shouldFire) return false
  const comes = slot.dueSlotUtcMs !== prev.waits
  return (await openChange(ctx, input.checkoutRoot, prev, comes)) !== undefined
}

async function tickAlone(ctx: Ctx, input: TickInput): Promise<TickResult> {
  const { ref, automation } = input
  const now = ctx.clock.now()
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  if (!automation.enabledInDefinition || !local?.enabledLocally)
    return { outcome: "paused", dispatched: 0, coalescedCount: 0 }
  const { enabledAt = 0 } = local
  const { prev, atWork } = await standing(ctx, input, now, enabledAt)
  const refusal = await refusalOf(ctx, input, local, prev.events?.login)
  if (refusal !== null) {
    await writeSchedulerEntry(ctx, ref, automation.id, {
      ...prev,
      lastTickAt: now,
      lastOutcome: refusal,
    })
    return { outcome: refusal, dispatched: 0, coalescedCount: 0 }
  }

  const slot = slotOf(input, prev, now)
  const tick: Tick = { ctx, input, now, prev, slot, frozen: local.frozen }
  // One round at a time: a slot that comes meanwhile is left out, or waits for its end.
  if (atWork) return finishNotDue(tick, waitsForTurn(automation, slot) ? prev : entryAfter(tick))
  const due = slot?.shouldFire ?? forgeOf(input) !== undefined
  const held = await isHeld(tick)
  const ending = await work(tick, due && !held)
  const waits = held && automation.missed !== "skip" ? (slot?.dueSlotUtcMs ?? undefined) : undefined
  // Outside the catch: a state file that cannot be written is the caller's failure, not this tick's.
  return ending ? finish(tick, ending, waits) : finishNotDue(tick, entryAfter(tick, waits))
}
