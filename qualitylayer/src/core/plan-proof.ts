// Whether anything of a Plan is there yet: its page and `next` say so to the person and the agent.

import type { Ctx } from "../ctx.ts"
import { doneMeansOf } from "./docs/done-means.ts"
import { planIsUnwritten } from "./plan-written.ts"
import { readStopPage } from "./stop/page.ts"
import { planStop } from "./stop/stops.ts"
import { type Task, taskDocPath } from "./task/store.ts"

/** Whether the Plan names nothing somebody can check. */
export const planHasNoStep = async (ctx: Ctx, task: Pick<Task, "dir">): Promise<boolean> =>
  (await doneMeansOf(ctx, task)).length === 0

/** Whether nothing of the Plan is there yet: the file holds only its template and no page is drawn. */
export async function planUnwritten(ctx: Ctx, task: Task): Promise<boolean> {
  const markdown = await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => null)
  if (markdown === null || !planIsUnwritten(markdown)) return false
  const stop = await planStop(ctx, task)
  return stop === null || (await readStopPage(ctx, task, stop.id)) === null
}
