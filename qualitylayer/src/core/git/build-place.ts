// Where a task's change stands. What is written for a helper names it (the checkout, the diff, the other
// worktrees), so a brief or a reviewer from before it changed reads other code than the task's.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { buildBase } from "./base.ts"
import { approvedCheckouts } from "./implement-repository.ts"

export type BuildPlace = {
  /** The task's checkout, then those of the Plan's other repositories. */
  roots: string[]
  /** What the change is measured from. */
  base: string | null
}

export async function buildPlace(ctx: Ctx, task: Task): Promise<BuildPlace> {
  const second = await approvedCheckouts(ctx, task)
  const base = await buildBase(ctx, task).catch(() => null)
  return { roots: [task.repoRoot, ...second.map(({ root }) => root)], base }
}

/** Whether something written for `then` still names the change; one from before places were kept does. */
export const stillPlaced = (then: BuildPlace | undefined, now: BuildPlace): boolean =>
  then === undefined || JSON.stringify(then) === JSON.stringify(now)
