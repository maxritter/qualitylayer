// The project checks the Plan names, and the ones its approval covers.

import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { projectChecks } from "./docs/commands.ts"
import { readBaseline } from "./gate/baseline.ts"
import { planDetailsText, type Task } from "./task/store.ts"

export async function commandsFor(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ now: string[]; approved: string[] | null }>> {
  const details = await planDetailsText(ctx, task)
  if (details === null) return err({ code: "no_task", message: "the task has no Plan yet" })
  const approved = (await readBaseline(ctx, task))?.commands?.all ?? null
  return ok({ now: projectChecks(details), approved })
}
