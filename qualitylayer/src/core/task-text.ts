// The one text an agent gets for a task (workflow/phases/task.md): served with `task start`, and again
// when another session takes the task.

import { phaseText } from "#workflow"
import type { Ctx } from "../ctx.ts"
import { fillNames } from "./docs/names.ts"
import { stopPageName } from "./stop/names.ts"
import { finalStop, planStop } from "./stop/stops.ts"
import type { Task } from "./task/store.ts"

export async function taskText(ctx: Ctx, task: Task): Promise<string> {
  const [plan, result] = await Promise.all([planStop(ctx, task), finalStop(ctx, task)])
  return fillNames(phaseText("task") ?? "")
    .replaceAll("{plan_page_name}", stopPageName(plan?.id ?? "plan"))
    .replaceAll("{result_page_name}", stopPageName(result?.id ?? "verify"))
}
