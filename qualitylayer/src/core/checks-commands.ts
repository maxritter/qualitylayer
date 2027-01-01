// The project checks the Plan names, and the ones its approval covers.

import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { projectChecks } from "./docs/commands.ts"
import { readBaseline } from "./gate/baseline.ts"
import { BUILD_STAGES, buildsOnPlan } from "./task/reconcile.ts"
import { planDetailsText, type Task } from "./task/store.ts"

export async function commandsFor(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ now: string[]; approved: string[] | null }>> {
  const details = await planDetailsText(ctx, task)
  if (details === null) return err({ code: "no_task", message: "the task has no Plan yet" })
  const now = projectChecks(details)
  const approved = (await readBaseline(ctx, task))?.commands?.all
  if (approved !== undefined) return ok({ now, approved })
  // On a way past the Plan nobody approves a command beforehand: those named there run, as in a
  // background factory, and the person reads on the final review which ones did.
  const past = BUILD_STAGES.includes(task.stage) && !(await buildsOnPlan(ctx, task))
  return ok({ now, approved: past ? now : null })
}
