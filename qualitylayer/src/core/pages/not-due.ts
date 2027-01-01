// Which checks and reviews of the stage at work have nothing to do on this change, known before any of them
// ran: the list of the stage names only what comes, and no row goes again.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactorySuiteStep, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { scanTargets } from "../code-quality/scanners/scan.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import { SCAN_OF } from "../factory-runtime/builtin-checks.ts"
import { skipReason } from "../factory-runtime/conditions.ts"
import { reviewIdle, stageChange } from "../factory-runtime/stage-reviews.ts"
import { stepOff } from "../factory-runtime/switched-off.ts"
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

/** The ids of those checks and reviews; none while no stage with checks or reviews is at work. */
export async function notDue(ctx: Ctx, task: Task, run: ResolvedFactoryRun): Promise<string[]> {
  const { pinnedSpec, executingStageId } = run
  const stage = pinnedSpec.blueprint.stages[executingStageId ?? ""]
  const steps = pinnedSpec.suites[stage?.suite ?? ""]?.steps ?? []
  const reviews = (stage?.parallel ?? []).flatMap((id) => pinnedSpec.reviews[id] ?? [])
  if (steps.length + reviews.length === 0) return []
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
  return [...idle, ...reviews.filter((each) => reviewIdle(run, each, files)).map(({ id }) => id)]
}
