// Which code a picture or an output shows: the build's, or, before a build has its base, today's commit.

import type { Ctx } from "../../ctx.ts"
import { buildRevision } from "../gate/revision.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { BEFORE } from "./screen-evidence.ts"

/**
 * What the evidence is recorded against. Before the Plan is approved the task has no build to measure: the
 * commit that stands says what was seen, in a form no build's revision ever has, so it proves nothing.
 */
export async function takenOn(ctx: Ctx, task: Task): Promise<string> {
  const { base } = await readmeFrontmatter(ctx, task)
  if (typeof base === "string" && base !== "") return buildRevision(ctx, task)
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"], { fresh: true })
  return `${BEFORE}${head.stdout.trim()}`
}
