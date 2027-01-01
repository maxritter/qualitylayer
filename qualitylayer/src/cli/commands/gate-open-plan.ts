// What `gate open plan` does before the approval: the Plan's file put in order and its pictures taken,
// before anything is bound to them.

import { parseDoc } from "../../core/docs/frontmatter.ts"
import { mendedPlan } from "../../core/docs/plan-file.ts"
import { capturePlanAssets } from "../../core/plan-assets.ts"
import { readmePath, type Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { renderPlanFences } from "../../server/render.ts"
import { chromeRenderer } from "./plan-export.ts"

/** The Plan as it goes to the person: QualityLayer's own sections back, its pictures beside it. */
export async function preparePlan(ctx: Ctx, task: Task): Promise<void> {
  if (task.stage !== "plan") return
  const path = readmePath(task)
  const text = await ctx.fs.readFile(path)
  const { body } = parseDoc(text)
  const mended = mendedPlan(body)
  if (mended !== body && text.endsWith(body))
    await ctx.fs.writeFile(path, `${text.slice(0, text.length - body.length)}${mended}`)
  await renderPlanFences(ctx, task)
  // A computer without a browser keeps the text alone.
  await capturePlanAssets(ctx, task, chromeRenderer(ctx)).catch(() => [])
}
