// Where a task's factory run stands, and the reducer input a workflow event gives it there. Reads only:
// machine.ts moves the task.

import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { ReducerEvent, ReducerInput } from "../factory-runtime/reducer.ts"
import { changesEdge, standardDecides } from "../factory-runtime/stage-hold.ts"
import type { Stage, TaskEvent } from "./stages.ts"
import type { Task } from "./store.ts"

type Attempt = ResolvedFactoryRun["attempts"][number]
type AttemptGate = Attempt["gates"][number]

/** The run's executing attempt, the stage it runs and the gate it waits at. */
export function standingOf(run: ResolvedFactoryRun | null) {
  const attempt = run?.attempts.find((a) => a.attemptId === run.executingAttemptId)
  return {
    attempt,
    stage: attempt ? run?.pinnedSpec.blueprint.stages[attempt.stageId] : undefined,
    gate: attempt?.gates.find((g) => g.state === "pending"),
  }
}

export const gateKeyOf = (run: ResolvedFactoryRun, attempt: Attempt, gate: AttemptGate) => ({
  runId: run.runId,
  attemptId: attempt.attemptId,
  gateId: gate.gateId,
  revisionDigest: gate.revisionDigest,
  candidateDigest: attempt.candidate?.combinedDigest ?? null,
})

/** The step a task shows for where its run stands. */
export function projection(run: ResolvedFactoryRun, fallback: Stage): Stage {
  if (run.status === "completed") return "shipped"
  if (run.status === "cancelled") return "abandoned"
  // Nobody takes a background run up again: one whose last stage failed is over too.
  if (run.status === "failed" && run.pinnedSpec.background && run.executingStageId === null)
    return "abandoned"
  return run.executingStageId
    ? (run.pinnedSpec.blueprint.stages[run.executingStageId]?.stepProjection ?? fallback)
    : fallback
}

/** What ends the stage the task stands on: its gate decided, or its work done; null when neither may. */
function stageEvent(
  task: Task,
  run: ResolvedFactoryRun,
  event: TaskEvent,
  decidedBy: "app" | "cli",
): ReducerEvent | null {
  const { attempt, stage, gate } = standingOf(run)
  if (!attempt || !stage) return null
  if (stage.stepProjection && stage.stepProjection !== task.stage) return null
  // The Plan's and Verify's gates settle here; a stage's own gate only on its own page.
  if (event === "gate_approved" && gate?.kind === "approve" && standardDecides(stage, gate))
    return {
      type: "gate.decided",
      localOnly: true,
      decision: "approved",
      decidedBy,
      gateKey: gateKeyOf(run, attempt, gate),
    }
  // The build ends at a gate of its own: the run waits there, and its page takes the decision.
  const elsewhere = gate !== undefined && stage.surface !== "build"
  if (elsewhere || attempt.surface === "checks" || attempt.surface === "reviews") return null
  return { type: "stage.completed", attemptId: attempt.attemptId }
}

function reducerEvent(
  task: Task,
  run: ResolvedFactoryRun,
  event: TaskEvent,
  decidedBy: "app" | "cli",
): ReducerEvent | null {
  if (event === "follow_up") return { type: "follow_up" }
  if (event !== "user_abandoned" && event !== "handed_back")
    return stageEvent(task, run, event, decidedBy)
  const { attempt } = standingOf(run)
  // One that still waits for the way into its first stage has no attempt yet.
  return attempt || run.status === "starting"
    ? { type: "recovery.resolve", action: "cancel", attemptId: attempt?.attemptId ?? "" }
    : null
}

/** The input a workflow event gives the task's own run; null when the run cannot take it now. */
export function transitionInput(
  task: Task,
  run: ResolvedFactoryRun | null,
  event: TaskEvent,
  decidedBy: "app" | "cli" = (task.approvals ?? task.answers) === "app" ? "app" : "cli",
): ReducerInput | null {
  if (!run || run.runId !== task.factory?.runId) return null
  const action = reducerEvent(task, run, event, decidedBy)
  return (
    action && {
      expectedRevision: run.revision,
      inputId: `${run.runId}:${run.revision}:${event}`,
      event: action,
    }
  )
}

/** The gate of `surface` the task's run waits at, where changes asked there have a way back. */
export function gateTakingChanges(
  task: Task,
  run: ResolvedFactoryRun | null,
  surface: "plan" | "verify",
): { run: ResolvedFactoryRun; attempt: Attempt; gate: AttemptGate } | null {
  const { attempt, stage, gate } = standingOf(run)
  if (!run || run.runId !== task.factory?.runId || !attempt || !stage) return null
  if (stage.surface !== surface || gate?.kind !== "approve") return null
  const wayBack = standardDecides(stage, gate) && changesEdge(stage, gate.gateId) !== null
  return wayBack ? { run, attempt, gate } : null
}
