// What is known of the checks and reviews of the stage at work before any of them ran: which have nothing to
// do on this change, so no row comes and goes again, and which passed on this very code in an earlier stage.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryStageDef,
  FactorySuiteStep,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { scanTargets } from "../code-quality/scanners/scan.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import { SCAN_OF } from "../factory-runtime/builtin-checks.ts"
import { taskCandidate } from "../factory-runtime/candidate-digest.ts"
import { skipReason } from "../factory-runtime/conditions.ts"
import { reviewIdle, stageChange } from "../factory-runtime/stage-reviews.ts"
import { suiteInputs, suiteOnRun } from "../factory-runtime/stage-suite.ts"
import { stepOff } from "../factory-runtime/switched-off.ts"
import { besideDigest } from "../git/beside.ts"
import type { Task } from "../task/store.ts"

/** Whether one of QualityLayer's own checks finds nothing to read in this change. */
async function readsNothing(
  ctx: Ctx,
  task: Task,
  step: FactorySuiteStep,
  files: readonly string[],
): Promise<boolean> {
  if (step.kind !== "builtin") return false
  if (step.use === "tla-ts") return !files.some((path) => path.endsWith(".tla"))
  if (step.use === "sonar")
    return !(await ctx.fs.exists(join(task.repoRoot, "sonar-project.properties")))
  const scan = SCAN_OF[step.use]
  return scan !== undefined && scanTargets(files)[scan].length === 0
}

/** The checks of this stage that passed earlier in the run and are not run again now. */
async function passedBefore(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
): Promise<string[]> {
  const { stages } = run.pinnedSpec.blueprint
  const attempts = run.attempts.filter(
    ({ attemptId, stageId, checkRecords = [] }) =>
      attemptId !== run.executingAttemptId &&
      stages[stageId]?.suite === stage.suite &&
      checkRecords.some(({ point }) => point === "suite"),
  )
  if (stage.suite === undefined || attempts.length === 0) return []
  const on = {
    digest: (await taskCandidate(ctx, task)).digest.combinedDigest,
    inputs: await suiteInputs(ctx, task, run, stage),
    beside: await besideDigest(ctx, task),
  }
  const { suite } = await suiteOnRun(ctx, task, { run: { ...run, attempts }, stage }, on)
  if (suite?.fact !== "suite.passed") return []
  return suite.records.flatMap(({ stepId, outcome }) => (outcome === "passed" ? [stepId] : []))
}

type Ahead = { notDue: string[]; passedBefore: string[] }

/** Both by their ids; none while no stage with checks or reviews is at work. */
export async function knownAhead(ctx: Ctx, task: Task, run: ResolvedFactoryRun): Promise<Ahead> {
  const { pinnedSpec, executingStageId } = run
  const stage = pinnedSpec.blueprint.stages[executingStageId ?? ""]
  const steps = pinnedSpec.suites[stage?.suite ?? ""]?.steps ?? []
  const reviews = (stage?.parallel ?? []).flatMap((id) => pinnedSpec.reviews[id] ?? [])
  if (steps.length + reviews.length === 0) return { notDue: [], passedBefore: [] }
  const { files } = await stageChange(ctx, task)
  const params = chosenParameters(run)
  const about = { params, type: run.taskType }
  const idle: string[] = []
  for (const step of steps) {
    const unmet = skipReason(step.when ?? { changed: step.whenChanged }, files, about)
    const off = stepOff(run, params, step)
    if (unmet !== null || off !== null || (await readsNothing(ctx, task, step, files)))
      idle.push(step.id)
  }
  const unread = reviews.filter((each) => reviewIdle(run, each, files)).map(({ id }) => id)
  return {
    notDue: [...idle, ...unread],
    passedBefore: stage ? await passedBefore(ctx, task, run, stage) : [],
  }
}
