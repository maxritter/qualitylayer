// One round now, because the person asked for it: on a trigger that is on, or once on one that is off.

import type { Ctx } from "../../ctx.ts"
import type { FactoryRef, RunNowResult } from "../../factory-contracts.ts"
import { notAllowed } from "./automation-allowed.ts"
import { type Dispatched, dispatchInboundAutomationTask, HeldBack } from "./automation-dispatch.ts"
import { onlyListens, startMatching } from "./automation-heard.ts"
import {
  type Ending,
  startDue,
  startsRound,
  type Tick,
  type TickInput,
} from "./automation-start.ts"
import { aloneWith, standing } from "./automation-tick.ts"
import { currentDefinition } from "./enabled-automations.ts"
import { readLocalAutomationRecord, setLocalAutomationRecord } from "./local-state.ts"
import { dropLeftCopies, holdingCopies } from "./round-copies.ts"
import { freeze } from "./round-frozen.ts"
import { type StoredAutomationEntry, writeSchedulerEntry } from "./scheduler-state.ts"

/** A look of the App's server takes seconds; a slow `work` command of it may take longer. */
const WAIT_MS = 30_000
/** Why one cannot even be asked for. */
export const NOT_RUNNABLE =
  "This trigger cannot start: its file has enabled: false, or the factory is not valid."
const AT_WORK: RunNowResult = {
  started: false,
  run: null,
  state: "at-work",
  why: "A round of this trigger is still at work. Ask again once it is over.",
}

/** What lets it start: its switch, or the person's yes to this one, which `use` marks as used up. */
type Leave = { isOn: boolean; use?: () => Promise<void> }

/** The copy this one round runs in: the trigger's own, or one made for it alone. */
async function copyFor(ctx: Ctx, input: TickInput, isOn: boolean) {
  const { ref, automation, checkoutRoot } = input
  if (!startsRound(input)) return undefined
  if (isOn) return (await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id))?.frozen
  const trigger = { ref, checkoutRoot, automationId: automation.id }
  return holdingCopies(ctx, ref.projectId, async () => {
    const once = await freeze(ctx, trigger)
    await setLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id, { once })
    return once
  })
}

const WHY_NOT = {
  "no-op": ["nothing-open", "There is nothing for it to work on now."],
  paused: ["held-back", "It is held back for now."],
  "blocked-consent": ["failed", "The factory changed meanwhile. Ask again."],
} as const

/** One whose agent ran has started, whatever became of it: how it ended stands under Runs. */
function answerOf(ending: Ending, run: string | null, hasBegun: boolean): RunNowResult {
  if (hasBegun) return { started: true, run, state: "started" }
  const { outcome, lastError } = ending
  const [state, words] = Object.hasOwn(WHY_NOT, outcome)
    ? WHY_NOT[outcome as keyof typeof WHY_NOT]
    : (["failed", "It could not start."] as const)
  return { started: false, run, state, why: lastError ?? words }
}

/** What the trigger remembers of it: its schedules stand as they were. */
const after = (
  prev: StoredAutomationEntry,
  ending: Ending,
  lastTickAt: number,
): StoredAutomationEntry => ({
  ...prev,
  lastTickAt,
  ...(ending.outcome === "no-op" ? {} : { lastOutcome: ending.outcome }),
  lastError: ending.lastError,
  prHeads: ending.heads ?? prev.prHeads,
})

async function startNow(ctx: Ctx, input: TickInput, leave: Leave): Promise<RunNowResult> {
  const now = ctx.clock.now()
  const { prev, atWork } = await standing(ctx, input, now, 0)
  if (atWork) return AT_WORK
  let made: Dispatched | undefined
  let hasBegun = false
  const onDispatch: TickInput["onDispatch"] = async (event) => {
    made = await dispatchInboundAutomationTask(ctx, event)
  }
  const begun = async () => {
    hasBegun = true
    await leave.use?.()
  }
  const ending = await copyFor(ctx, input, leave.isOn)
    .then((frozen) => {
      const tick: Tick = {
        ctx,
        input: { ...input, onDispatch },
        now,
        prev,
        slot: null,
        frozen,
        login: leave.isOn ? prev.events?.login : undefined,
        asked: true,
        begun,
      }
      return onlyListens(input) ? startMatching(tick) : startDue(tick)
    })
    .catch(
      (error): Ending => ({
        outcome: error instanceof HeldBack ? "paused" : "failed",
        lastError: error instanceof Error ? error.message : String(error),
      }),
    )
  await writeSchedulerEntry(ctx, input.ref, input.automation.id, after(prev, ending, now))
  await dropLeftCopies(ctx, input.ref.projectId)
  return answerOf(ending, made?.run ?? ending.run ?? null, hasBegun)
}

/** The person's yes to one round of a trigger that is off. */
export type OnceYes = {
  /** The factory as they saw it. */
  digest: string
  /** When words last started a round as these were checked; undefined for a press in the App. */
  since?: number | null
}

const notStarted = (why: string): RunNowResult => ({
  started: false,
  run: null,
  state: "failed",
  why,
})

type Named = { ref: FactoryRef; checkoutRoot: string; automationId: string }

/** Nobody else starts or looks meanwhile, so what allows it is read again here. */
async function startAllowed(ctx: Ctx, named: Named, yes: OnceYes | null): Promise<RunNowResult> {
  const { ref, checkoutRoot, automationId } = named
  const definition = await currentDefinition(ctx, { ref, automationId })
  if (!definition) return notStarted(NOT_RUNNABLE)
  const input = { ref, checkoutRoot, ...definition }
  const barred = await notAllowed(ctx, input)
  if (barred && yes?.digest !== input.definitionDigest)
    return notStarted(barred.outcome === "failed" ? barred.why : `${barred.why} Ask for a new yes.`)
  const isOn = barred === null
  if (yes?.since === undefined) return startNow(ctx, input, { isOn })
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automationId)
  if ((local?.askedAt ?? null) !== yes.since)
    return notStarted("That yes already started a round. Ask for a new one.")
  const used = { askedAt: ctx.clock.now(), shownOnce: undefined }
  const use = () => setLocalAutomationRecord(ctx, ref, ref.factoryId, automationId, used)
  return startNow(ctx, input, { isOn, use })
}

/** Starts one round now: of a trigger that is on, or with the person's yes to this one. */
export const runAutomationNow = async (
  ctx: Ctx,
  named: Named,
  yes: OnceYes | null,
): Promise<RunNowResult> => {
  const place = { ref: named.ref, automation: { id: named.automationId } }
  return (await aloneWith(ctx, place, WAIT_MS, () => startAllowed(ctx, named, yes))) ?? AT_WORK
}
