// advance() is the only writer of `stage`. The table itself lives in
// stages.ts, import-free, so the Cockpit renders from the same data.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import {
  advanceFactoryRun,
  type ReducerInput,
  type ReducerResult,
} from "../factory-runtime/reducer.ts"
import { recordCards } from "../gate/baseline.ts"
import type { GateFile } from "../gate/gate-types.ts"
import { reopenWorkingRecords } from "../git/working-records.ts"
import { originalIntact } from "./adoption.ts"
import { clearTaskBindings } from "./binding.ts"
import { gateKeyOf, gateTakingChanges, projection, transitionInput } from "./factory-transition.ts"
import { stageAfter } from "./stage-after.ts"
import type { Stage, TaskEvent } from "./stages.ts"
import {
  appendEvent,
  classifyTaskLayout,
  EARLIER_LAYOUT_REASON,
  isTerminal,
  saveStage,
  type Task,
  type TaskType,
} from "./store.ts"

export {
  STAGE_ORDER,
  type Stage,
  type TaskEvent,
} from "./stages.ts"

async function validateAdvance(
  ctx: Ctx,
  task: Task,
  event: TaskEvent,
  type: Exclude<TaskType, "chat"> | undefined,
): Promise<Result<Stage>> {
  const layoutKind = classifyTaskLayout(task)
  if (layoutKind === "earlier")
    return err({ code: "earlier_layout", message: EARLIER_LAYOUT_REASON })
  // A Chat changes kind when it starts the workflow at the Plan, from the talk or its saved plan.
  const choosesType =
    event === "workflow_started" || (event === "plan_adopted" && task.stage === "chat")
  const badType =
    (choosesType && type !== "feature" && type !== "bugfix") || (!choosesType && type !== undefined)
  if (badType)
    return err({
      code: "bad_args",
      message: "Only a Chat starting the workflow may choose a Feature or Bugfix type",
    })
  const to = stageAfter(task, event)
  if (!to.ok) return to
  // Entering the Plan from a plan the person handed over needs that original, intact, and its record.
  if (
    event === "plan_adopted" &&
    !(task.origin === "existing-plan" && (await originalIntact(ctx, task)))
  )
    return err({
      code: "bad_args",
      message:
        "Only a task started from an existing plan, with its original and record intact, enters the Plan this way.",
    })
  return to
}

async function applyAdvanceEffect(
  ctx: Ctx,
  task: Task,
  updated: Task,
  options: {
    type?: Exclude<TaskType, "chat">
    effect?: (updated: Task) => Promise<Result<unknown>>
  },
): Promise<Result<void>> {
  if (!options.effect) return ok(undefined)
  const rollback = () =>
    saveStage(ctx, updated, task.stage, options.type === undefined ? undefined : task.type)
  try {
    const applied = await options.effect(updated)
    if (!applied.ok) {
      await rollback()
      return applied
    }
    return ok(undefined)
  } catch (cause) {
    await rollback()
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

type AdvanceOptions = {
  type?: Exclude<TaskType, "chat">
  effect?: (updated: Task) => Promise<Result<unknown>>
  /** Where the person decided a gate; without it, where this task takes its approvals. */
  decidedBy?: "app" | "cli"
}

/**
 * A closing that still needs to publish its local record reads as Verify. Retry that effect against
 * the saved approval without reducing it twice.
 */
async function retriesClosing(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun | null,
  event: TaskEvent,
  options: AdvanceOptions,
): Promise<boolean> {
  if (run?.status !== "completed" || run.runId !== task.factory?.runId) return false
  if (task.stage !== "verify" || event !== "gate_approved" || !options.effect) return false
  return ctx.fs.exists(join(task.runtimeDir, "closing-pending"))
}

/** The reducer moved the run: the task's step follows it. */
function advanceByInput(ctx: Ctx, task: Task, input: ReducerInput): Promise<ReducerResult> {
  return advanceFactoryRun(ctx, task.runtimeDir, input, async (run) => {
    if (run.runId !== task.factory?.runId) return false
    const to = projection(run, task.stage)
    if (to !== task.stage) {
      const updated = await saveStage(ctx, task, to)
      await recordTransition(ctx, task, updated, input.event.type)
    }
    return true
  })
}

/** Advance a task through the transition table or its locked factory. The sole stage writer. */
export function advance(ctx: Ctx, task: Task, event: ReducerInput): Promise<ReducerResult>
export function advance(
  ctx: Ctx,
  task: Task,
  event: TaskEvent,
  options?: AdvanceOptions,
): Promise<Result<Task>>
export async function advance(
  ctx: Ctx,
  task: Task,
  event: TaskEvent | ReducerInput,
  options: AdvanceOptions = {},
): Promise<Result<Task> | ReducerResult> {
  if (typeof event !== "string") return advanceByInput(ctx, task, event)
  const checked = await validateAdvance(ctx, task, event, options.type)
  if (!checked.ok) return checked
  const commit = async (to: Stage) => {
    const updated = await saveStage(ctx, task, to, options.type)
    const applied = await applyAdvanceEffect(ctx, task, updated, options)
    return applied.ok ? ok(updated) : applied
  }
  const run = task.layout === "factory-v1" ? await readTaskFactoryRun(ctx, task.runtimeDir) : null
  if (await retriesClosing(ctx, task, run, event, options)) return commit("shipped")
  const result =
    task.layout === "factory-v1"
      ? await projectFactoryTransition(ctx, task, {
          event,
          input: transitionInput(task, run, event, options.decidedBy),
          commit,
        })
      : await commit(checked.data)
  if (result.ok) await recordTransition(ctx, task, result.data, event)
  return result
}

async function recordTransition(ctx: Ctx, task: Task, updated: Task, event: string) {
  const to = updated.stage
  if (isTerminal(to)) await clearTaskBindings(ctx, updated)
  // The build is declared ready: its cards are fixed in the baseline (a box open again is reopened).
  if (to === "verify") await recordCards(ctx, updated)
  if (event === "follow_up") await reopenWorkingRecords(ctx, updated).catch(() => {})
  await appendEvent(ctx, task, { event, from: task.stage, to })
}

/** How often a request reads the run again when a result was saved on it meanwhile. */
const REQUEST_TRIES = 5

/**
 * The person asked for changes at the Plan's or the final gate: the run takes the way back its pinned
 * factory names. Standard's final review stays in Verify; Bugfix's goes back to its fix, and the stages
 * between run again. Without a run at that gate, or without such a way, the task stays where it is.
 * Repeating it moves nothing.
 */
export async function returnForChanges(
  ctx: Ctx,
  task: Task,
  { id, opened, target, by, requestChanges }: GateFile,
): Promise<void> {
  if (task.layout !== "factory-v1") return
  const surface = target === "final" ? "verify" : "plan"
  const remark = requestChanges?.text
  for (let tries = 1; ; tries++) {
    const at = gateTakingChanges(task, await readTaskFactoryRun(ctx, task.runtimeDir), surface)
    if (at === null) return
    const moved = await advance(ctx, task, {
      expectedRevision: at.run.revision,
      inputId: `changes:${id ?? opened}`,
      event: {
        type: "gate.decided",
        decision: "changes-requested",
        decidedBy: by === "cockpit" ? "app" : "cli",
        ...(remark ? { remark } : {}),
        gateKey: gateKeyOf(at.run, at.attempt, at.gate),
      },
    })
    if (moved.ok) return
    if (moved.code !== "conflict" || tries >= REQUEST_TRIES) throw new Error(moved.message)
  }
}

// The reducer owns attempts. Persist the task projection only after it accepts the input,
// and leave the pin untouched if the task's closing effect rolls back.
async function projectFactoryTransition(
  ctx: Ctx,
  task: Task,
  params: {
    event: TaskEvent
    input: ReducerInput | null
    commit: (stage: Stage) => Promise<Result<Task>>
  },
): Promise<Result<Task>> {
  const { event, input, commit } = params
  if (!input)
    return err({
      code: "illegal_transition",
      from: task.stage,
      event,
      message: "Reload this task and complete its active factory attempt before continuing.",
    })
  let saved: Result<Task> | undefined
  const reduced = await advanceFactoryRun(ctx, task.runtimeDir, input, async (run) => {
    saved = await commit(projection(run, task.stage))
    return saved.ok
  })
  if (saved) return saved
  return reduced.ok ? ok(task) : err({ code: "bad_args", message: reduced.message })
}
