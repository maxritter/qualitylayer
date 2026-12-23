// advance() is the only writer of `stage`. The table itself lives in
// stages.ts, import-free, so the Cockpit renders from the same data.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import {
  advanceFactoryRun,
  type ReducerEvent,
  type ReducerInput,
  type ReducerResult,
} from "../factory-runtime/reducer.ts"
import { changesEdge, standardDecides } from "../factory-runtime/stage-hold.ts"
import { recordCards } from "../gate/baseline.ts"
import type { GateFile } from "../gate/gate-types.ts"
import { reopenWorkingRecords } from "../git/working-records.ts"
import { originalIntact } from "./adoption.ts"
import { clearTaskBindings } from "./binding.ts"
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

function projection(run: ResolvedFactoryRun, fallback: Stage): Stage {
  if (run.status === "completed") return "shipped"
  if (run.status === "cancelled") return "abandoned"
  return run.executingStageId
    ? (run.pinnedSpec.blueprint.stages[run.executingStageId]?.stepProjection ?? fallback)
    : fallback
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
  if (typeof event !== "string") {
    return advanceFactoryRun(ctx, task.runtimeDir, event, async (run) => {
      if (run.runId !== task.factory?.runId) return false
      const to = projection(run, task.stage)
      if (to !== task.stage) {
        const updated = await saveStage(ctx, task, to)
        await recordTransition(ctx, task, updated, event.event.type)
      }
      return true
    })
  }
  const checked = await validateAdvance(ctx, task, event, options.type)
  if (!checked.ok) return checked
  const commit = async (to: Stage) => {
    const updated = await saveStage(ctx, task, to, options.type)
    const applied = await applyAdvanceEffect(ctx, task, updated, options)
    if (!applied.ok) return applied
    return ok(updated)
  }
  let result: Result<Task>
  if (task.layout === "factory-v1") {
    const run = await readTaskFactoryRun(ctx, task.runtimeDir)
    // A closing that still needs to publish its local record reads as Verify.
    // Retry that effect against the saved approval without reducing it twice.
    if (
      run?.status === "completed" &&
      run.runId === task.factory?.runId &&
      task.stage === "verify" &&
      event === "gate_approved" &&
      options.effect &&
      (await ctx.fs.exists(join(task.runtimeDir, "closing-pending")))
    )
      return commit("shipped")
    const input =
      run &&
      run.runId === task.factory?.runId &&
      transitionInput(task, run, event, options.decidedBy)
    if (!input)
      return err({
        code: "illegal_transition",
        from: task.stage,
        event,
        message: "Reload this task and complete its active factory attempt before continuing.",
      })
    result = await projectFactoryTransition(ctx, task, input, commit)
  } else result = await commit(checked.data)
  if (!result.ok) return result
  const updated = result.data
  await recordTransition(ctx, task, updated, event)
  return ok(updated)
}

async function recordTransition(ctx: Ctx, task: Task, updated: Task, event: string) {
  const to = updated.stage
  if (isTerminal(to)) await clearTaskBindings(ctx, updated)
  // The build is declared ready: its cards are fixed in the baseline (a box open again is reopened).
  if (to === "verify") await recordCards(ctx, updated)
  if (event === "follow_up") await reopenWorkingRecords(ctx, updated).catch(() => {})
  await appendEvent(ctx, task, { event, from: task.stage, to })
}

function transitionInput(
  task: Task,
  run: ResolvedFactoryRun,
  event: TaskEvent,
  decidedBy: "app" | "cli" = (task.approvals ?? task.answers) === "app" ? "app" : "cli",
): ReducerInput | null {
  const active = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  const input = (action: ReducerEvent) => ({
    expectedRevision: run.revision,
    inputId: `${run.runId}:${run.revision}:${event}`,
    event: action,
  })
  if (event === "follow_up") return input({ type: "follow_up" })
  if (!active) return null
  const attemptId = active.attemptId
  if (event === "user_abandoned" || event === "handed_back")
    return input({ type: "recovery.resolve", action: "cancel", attemptId })
  const stage = run.pinnedSpec.blueprint.stages[active.stageId]
  if (!stage || (stage.stepProjection && stage.stepProjection !== task.stage)) return null
  const gate = active.gates.find((g) => g.state === "pending")
  // The Plan's and Verify's gates settle here; a stage's own gate only on its own page.
  if (event === "gate_approved" && gate?.kind === "approve" && standardDecides(stage, gate)) {
    return input({
      type: "gate.decided",
      localOnly: true,
      decision: "approved",
      decidedBy,
      gateKey: {
        runId: run.runId,
        attemptId,
        gateId: gate.gateId,
        revisionDigest: gate.revisionDigest,
        candidateDigest: active.candidate?.combinedDigest ?? null,
      },
    })
  }
  if (gate || active.surface === "checks" || active.surface === "reviews") return null
  return input({ type: "stage.completed", attemptId })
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
    const run = await readTaskFactoryRun(ctx, task.runtimeDir)
    const attempt = run?.attempts.find((a) => a.attemptId === run.executingAttemptId)
    const stage = attempt ? run?.pinnedSpec.blueprint.stages[attempt.stageId] : undefined
    const gate = attempt?.gates.find((g) => g.state === "pending")
    if (!run || run.runId !== task.factory?.runId || !attempt || !stage) return
    if (stage.surface !== surface || gate?.kind !== "approve") return
    if (!standardDecides(stage, gate) || changesEdge(stage, gate.gateId) === null) return
    const moved = await advance(ctx, task, {
      expectedRevision: run.revision,
      inputId: `changes:${id ?? opened}`,
      event: {
        type: "gate.decided",
        decision: "changes-requested",
        decidedBy: by === "cockpit" ? "app" : "cli",
        ...(remark ? { remark } : {}),
        gateKey: {
          runId: run.runId,
          attemptId: attempt.attemptId,
          gateId: gate.gateId,
          revisionDigest: gate.revisionDigest,
          candidateDigest: attempt.candidate?.combinedDigest ?? null,
        },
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
  input: ReducerInput,
  commit: (stage: Stage) => Promise<Result<Task>>,
): Promise<Result<Task>> {
  let saved: Result<Task> | undefined
  const reduced = await advanceFactoryRun(ctx, task.runtimeDir, input, async (run) => {
    saved = await commit(projection(run, task.stage))
    return saved.ok
  })
  if (saved) return saved
  return reduced.ok ? ok(task) : err({ code: "bad_args", message: reduced.message })
}
