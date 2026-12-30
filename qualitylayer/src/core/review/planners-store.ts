// Reading and writing a task's extra planners in its runtime folder.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { DEFAULTS_EFFORTS, type DefaultsEffort } from "../config-values.ts"
import type { Task } from "../task/store.ts"
import { EXTRA_PLANNERS, type ExtraPlanner, plannerEfforts } from "./planners.ts"

const FILE = "extra-planners.json"

const isEffort = (value: unknown): value is DefaultsEffort =>
  typeof value === "string" && (DEFAULTS_EFFORTS as readonly string[]).includes(value)

/** The extra planners a task carries; none when it was started without them. */
export async function readPlanners(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<ExtraPlanner[]> {
  const path = join(task.runtimeDir, FILE)
  if (!(await ctx.fs.exists(path))) return []
  try {
    const held: unknown = JSON.parse(await ctx.fs.readFile(path))
    if (!Array.isArray(held)) return []
    const planners: ExtraPlanner[] = []
    for (const entry of held) {
      const p = (typeof entry === "object" && entry !== null ? entry : {}) as Partial<ExtraPlanner>
      if (!isNativeAgent(p.agent) || typeof p.model !== "string" || p.model === "") continue
      // An effort the agent does not take is dropped: the planner reads at the review's own.
      const effort =
        isEffort(p.effort) && plannerEfforts(p.agent).includes(p.effort) ? p.effort : undefined
      planners.push({ agent: p.agent, model: p.model, ...(effort !== undefined ? { effort } : {}) })
    }
    return planners.slice(0, EXTRA_PLANNERS)
  } catch {
    return []
  }
}

/** Whether this task was told who reads its Plan, and be it nobody besides Settings' own reviewer. */
export const plannersSet = (ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<boolean> =>
  ctx.fs.exists(join(task.runtimeDir, FILE))

/** Keep a task's extra planners. */
export async function writePlanners(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  planners: readonly ExtraPlanner[],
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(join(task.runtimeDir, FILE), `${JSON.stringify(planners, null, 2)}\n`)
}
