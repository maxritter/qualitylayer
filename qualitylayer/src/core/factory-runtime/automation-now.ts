// One round now, because the person asked for it: on a trigger that is on, or once on one that is off.

import type { Ctx } from "../../ctx.ts"
import type { FactoryRef, RunNowResult } from "../../factory-contracts.ts"
import { type Dispatched, dispatchInboundAutomationTask, HeldBack } from "./automation-dispatch.ts"
import {
  type Ending,
  startDue,
  startsRound,
  type Tick,
  type TickInput,
} from "./automation-start.ts"
import { aloneWith, standing } from "./automation-tick.ts"
import { currentDefinition } from "./enabled-automations.ts"
import {
  type LocalAutomationToggleRecord,
  readLocalAutomationRecord,
  setLocalAutomationRecord,
} from "./local-state.ts"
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

/** Whether the trigger is on for exactly this definition, so a round of it needs no further yes. */
export const isOnFor = (
  local: LocalAutomationToggleRecord | null,
  input: Pick<TickInput, "definitionDigest" | "spec">,
): boolean =>
  local?.enabledLocally === true &&
  local.consentedDefinitionDigest === input.definitionDigest &&
  (input.spec?.background !== true || local.frozen !== undefined)

/** The copy this one round runs in: the trigger's own, or one made for it alone. */
async function copyFor(ctx: Ctx, input: TickInput) {
  const { ref, automation, checkoutRoot } = input
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  if (!startsRound(input)) return undefined
  if (isOnFor(local, input)) return local?.frozen
  const trigger = { ref, checkoutRoot, automationId: automation.id }
  return holdingCopies(ctx, ref.projectId, async () => {
    const once = await freeze(ctx, trigger)
    await setLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id, { once })
    return once
  })
}

const WHY_NOT = {
  "no-op": ["nothing-open", "Nothing is open for it now."],
  paused: ["held-back", "It is held back for now."],
  "blocked-consent": ["failed", "The factory changed meanwhile. Ask again."],
} as const

function answerOf(ending: Ending, made: Dispatched | undefined): RunNowResult {
  const run = made?.run ?? ending.run ?? null
  if ((ending.dispatched ?? 0) > 0) return { started: true, run, state: "started" }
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

async function startNow(ctx: Ctx, input: TickInput): Promise<RunNowResult> {
  const now = ctx.clock.now()
  const { prev, atWork } = await standing(ctx, input, now, 0)
  if (atWork) return AT_WORK
  let made: Dispatched | undefined
  const onDispatch: TickInput["onDispatch"] = async (event) => {
    made = await dispatchInboundAutomationTask(ctx, event)
  }
  const ending = await copyFor(ctx, input)
    .then((frozen) => {
      const tick: Tick = {
        ctx,
        input: { ...input, onDispatch },
        now,
        prev,
        slot: null,
        frozen,
        asked: true,
      }
      return startDue(tick)
    })
    .catch(
      (error): Ending => ({
        outcome: error instanceof HeldBack ? "paused" : "failed",
        lastError: error instanceof Error ? error.message : String(error),
      }),
    )
  await writeSchedulerEntry(ctx, input.ref, input.automation.id, after(prev, ending, now))
  await dropLeftCopies(ctx, input.ref.projectId)
  return answerOf(ending, made)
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

/** Nobody else starts or looks meanwhile, so what allowed it is read again here, and a yes is used up once. */
async function startAllowed(ctx: Ctx, named: Named, yes: OnceYes | null): Promise<RunNowResult> {
  const { ref, checkoutRoot, automationId } = named
  const definition = await currentDefinition(ctx, { ref, automationId })
  if (!definition) return notStarted(NOT_RUNNABLE)
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automationId)
  const input = { ref, checkoutRoot, ...definition }
  if (!isOnFor(local, input) && yes?.digest !== input.definitionDigest)
    return notStarted("It was switched off or its factory changed meanwhile. Ask again.")
  if (yes?.since === undefined) return startNow(ctx, input)
  const { askedAt, shownOnce } = local ?? {}
  if ((askedAt ?? null) !== yes.since)
    return notStarted("That yes already started a round. Ask for a new one.")
  const keep = (used: Pick<LocalAutomationToggleRecord, "askedAt" | "shownOnce">) =>
    setLocalAutomationRecord(ctx, ref, ref.factoryId, automationId, used)
  await keep({ askedAt: ctx.clock.now(), shownOnce: undefined })
  const result = await startNow(ctx, input)
  if (!result.started) await keep({ askedAt, shownOnce })
  return result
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
