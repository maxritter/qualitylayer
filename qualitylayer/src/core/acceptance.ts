// The task's approved Plan's Acceptance test (docs/acceptance.ts reads it from the text).

import type { Ctx } from "../ctx.ts"
import { type ProofList, proofList } from "./docs/acceptance.ts"
import { parseDoc } from "./docs/frontmatter.ts"
import { type Task, taskDocPath } from "./task/store.ts"

/** The task's proof list: the Done means points, the steps `A1`… and how the test runs; empty before the Plan is written. */
export async function proofOf(ctx: Ctx, task: Pick<Task, "dir">): Promise<ProofList> {
  const path = taskDocPath(task, "plan")
  return proofList((await ctx.fs.exists(path)) ? parseDoc(await ctx.fs.readFile(path)).body : "")
}
