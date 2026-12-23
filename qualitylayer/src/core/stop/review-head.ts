// Whether the change a review-only task read moved since. A local branch is asked in git; a pull
// request's head would need the network, so the App's own read of it stays the answer there.

import type { Ctx } from "../../ctx.ts"
import { readReviewStart } from "../review/review-only-store.ts"
import type { Task } from "../task/store.ts"
import { zPaths } from "../verification-types.ts"

/** The files that changed on the reviewed branch after the review read it; null while none did. */
export async function reviewOlderThan(ctx: Ctx, task: Task): Promise<string[] | null> {
  const start = await readReviewStart(ctx, task)
  if (start === null || start.source.kind !== "branch") return null
  const head = await ctx.git.run(task.repoRoot, [
    ...["rev-parse", "--verify", "--quiet", `refs/heads/${start.source.branch}^{commit}`],
  ])
  const now = head.stdout.trim()
  if (head.code !== 0 || now === "" || now === start.head) return null
  const moved = await ctx.git.run(task.repoRoot, [
    ...["diff", "--name-only", "-z", start.head, now, "--"],
  ])
  const files = moved.code === 0 ? zPaths(moved.stdout) : []
  return files.length > 0 ? files : null
}
