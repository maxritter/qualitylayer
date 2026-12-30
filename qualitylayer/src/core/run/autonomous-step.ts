// The step a bound session can still finish on its own, or none where the task waits for the person,
// a helper or another session. The stop guard continues a session only inside such a step.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Config } from "../config.ts"
import { folderDoc } from "../docs/names.ts"
import { buildStarted } from "../done/build.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { standardSurface } from "../factory-runtime/stage-hold.ts"
import { skipsPlanGate } from "../flow.ts"
import { readGate } from "../gate/gate.ts"
import { requestUnsaid } from "../gate/unsaid-request.ts"
import { personNeeds, readNeeds } from "../need/need.ts"
import { approvedHandover } from "../next/implement.ts"
import { readRun as readCrossRun } from "../review/cross-runs.ts"
import { keyOf } from "../task/binding.ts"
import { openQuestion } from "../task/question.ts"
import type { VerifyMode } from "../task/stages.ts"
import { isTerminal, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { managed } from "./bind.ts"
import { picksUpBuild } from "./build-pickup.ts"
import { helperRunning } from "./helper-wait.ts"
import { isPlanningRunRecord } from "./promote-build.ts"
import { listRuns } from "./registry.ts"

type GateRecord = Awaited<ReturnType<typeof readGate>>
type AutonomousStepHint = { stepLabel: string; finishLabel: string }

const FINISH = "`qualitylayer done` opens the person's review"

/** The cadence approved the Plan and hands its build to the session that planned it. */
function buildsOnAfterApproval(gate: GateRecord, config: Config): boolean {
  if (gate?.decision !== "approved" || gate.target !== folderDoc("plan")) return false
  // Auto-approval hands the build over as an App approval does: a fresh session builds then.
  return approvedHandover(gate, config) === "continue"
}

async function planAutoApproveStep(
  ctx: Ctx,
  task: Task,
  gate: GateRecord,
  config: Config,
): Promise<AutonomousStepHint | null> {
  if (!skipsPlanGate(task.gateMode ?? config.gateMode)) return null
  if ((await readCrossRun(ctx, task, "plan"))?.state === "running") return null
  if (!buildsOnAfterApproval(gate, config)) return null
  if (await buildStarted(ctx, task)) return null
  return { stepLabel: "Plan (auto-approved)", finishLabel: FINISH }
}

/**
 * A question asked in the agent's own chat is answered there, so ending the turn is how the person
 * answers it. One open in the App waits while the build goes on with independent work.
 */
const waitsInChat = async (ctx: Ctx, task: Task): Promise<boolean> =>
  task.answers === "terminal" && (await openQuestion(ctx, task)) !== null

function isAwaitingFreshRun(run: ReturnType<typeof managed>): boolean {
  if (!run) return false
  if (run.handedOff !== undefined) return true
  return run.pendingHandover?.mode === "fresh" && !run.pendingHandover.error
}

function runBelongsToTask(run: NonNullable<ReturnType<typeof managed>>, key: string): boolean {
  if (run.task === key) return true
  return run.purpose.kind === "task" && run.purpose.task === key
}

/** For a session the App does not name as its run: an App run of this session awaits a fresh build. */
function listedRunAwaitsFreshHandover(ctx: Ctx, task: Task, session: string): boolean {
  const key = `${task.repoId}~${task.slug}`
  return listRuns(ctx.home).some(
    (run) =>
      run.nativeSession === session &&
      run.status === "running" &&
      runBelongsToTask(run, key) &&
      isAwaitingFreshRun(run),
  )
}

/** The App's build run for this task in this session, as opposed to the run that planned it. */
export function isBuildRun(ctx: Ctx, task: Task, session: string): boolean {
  const run = managed(ctx)
  if (!run || run.nativeSession !== session || isAwaitingFreshRun(run)) return false
  return runBelongsToTask(run, `${task.repoId}~${task.slug}`) && !isPlanningRunRecord(run)
}

async function implementAutonomousStep(
  ctx: Ctx,
  task: Task,
  session: string,
  config: Config,
  gate: GateRecord,
): Promise<AutonomousStepHint | null> {
  if (await waitsInChat(ctx, task)) return null
  if (await buildStarted(ctx, task)) return { stepLabel: "Implement", finishLabel: FINISH }
  // The planner stops where its reply sent the build elsewhere: the approval's handover (Approve ▾,
  // else Settings, also when the cadence auto-approved the Plan) is a fresh session or the person's
  // own pick in the App, or the App queued this run's fresh handover. Under `continue` it builds.
  // The App's build run is where it was sent, and so is another session outside the App.
  const current = managed(ctx)
  const handsOver =
    approvedHandover(gate, config) !== "continue" ||
    (current ? isAwaitingFreshRun(current) : listedRunAwaitsFreshHandover(ctx, task, session))
  const sentHere = isBuildRun(ctx, task, session) || (await picksUpBuild(ctx, task, session))
  if (handsOver && !sentHere) return null
  return { stepLabel: "Implement", finishLabel: FINISH }
}

async function verifyAutonomousStep(
  ctx: Ctx,
  task: Task,
  verifyMode: VerifyMode,
): Promise<AutonomousStepHint | null> {
  // A review belongs to the person, and so does a question or a need only they can settle.
  if (verifyMode === "yours" || (await openQuestion(ctx, task)) !== null) return null
  if (personNeeds(await readNeeds(ctx, task)).length > 0) return null
  if ((await readCrossRun(ctx, task, "verify"))?.state === "running") return null
  return { stepLabel: `Verify (${verifyMode})`, finishLabel: FINISH }
}

async function factoryAutonomousStep(ctx: Ctx, task: Task): Promise<AutonomousStepHint | null> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  if (!run || (await waitsInChat(ctx, task))) return null
  if (run.status !== "running" && run.status !== "starting") return null
  const activeAttempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  if (activeAttempt?.status !== "running") return null
  const hasPendingGate = activeAttempt.gates.some((g) => g.state === "pending")
  // Autonomous stages keep moving until their work finishes or they hit a human boundary.
  if (activeAttempt.surface === "plan" && hasPendingGate) return null
  return {
    stepLabel: `${run.factoryName} · ${activeAttempt.stageLabel}`,
    finishLabel: `stage "${activeAttempt.stageId}" finishes or reaches a human boundary`,
  }
}

async function projectsTaskStep(ctx: Ctx, task: Task): Promise<boolean> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const stageId = run?.executingStageId
  const stage = stageId ? run?.pinnedSpec.blueprint.stages[stageId] : undefined
  // A factory's own stage only stands on a step's place in the track; it never is that step.
  return (
    stage !== undefined &&
    standardSurface(stage) &&
    stage.stepProjection != null &&
    stage.stepProjection === task.stage
  )
}

export async function activeAutonomousStep(
  ctx: Ctx,
  task: Task,
  session: string,
): Promise<AutonomousStepHint | null> {
  const inactive =
    isTerminal(task.stage) ||
    task.stage === "chat" ||
    (await ctx.fs.exists(join(task.dir, "handback.md"))) ||
    (await helperRunning(ctx, task, keyOf(session), 0))
  if (inactive) return null
  // They asked for changes and have yet to say which: the agent asks them and ends its turn.
  if (await requestUnsaid(ctx, task)) return null

  // A stage that projects onto Plan, Implement or Verify (Standard's, a copy's) keeps those steps'
  // boundaries; only a factory's own stages use the generic rule.
  if (task.layout === "factory-v1" && !(await projectsTaskStep(ctx, task))) {
    return factoryAutonomousStep(ctx, task)
  }

  const [gate, config, verifyMode] = await Promise.all([
    readGate(ctx, task),
    taskConfig(ctx, task),
    readVerifyMode(ctx, task),
  ])

  const stageStep =
    task.stage === "plan"
      ? planAutoApproveStep(ctx, task, gate, config)
      : task.stage === "implement"
        ? implementAutonomousStep(ctx, task, session, config, gate)
        : task.stage === "verify"
          ? verifyAutonomousStep(ctx, task, verifyMode ?? "checking")
          : null
  return stageStep
}
