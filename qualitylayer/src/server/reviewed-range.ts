// The change a review of someone else's work read: from where it left the main line to the commit its
// reviewers had. The task itself changed nothing, so this is what its Code side shows, with the
// drafted comments on their lines.

import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { mainLine } from "../core/git/base.ts"
import type { VerifyRange } from "../core/git/verify-range.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"

const COMMIT = /^[a-f0-9]{40,64}$/

/** The commit a factory's reviewers read; a later stage may already stand on the person's branch again. */
export async function reviewedCommit(ctx: Ctx, task: Task): Promise<string | null> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const read = run?.attempts.findLast((each) => each.surface === "reviews" && each.candidate)
  const head = read?.candidate?.headSha ?? ""
  return COMMIT.test(head) ? head : null
}

/** The reviewed commits, only for a factory that reviews; null when they are not in this checkout. */
export async function reviewedRange(ctx: Ctx, task: Task): Promise<VerifyRange | null> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  if (run?.pinnedSpec.kind !== "review") return null
  const head = await reviewedCommit(ctx, task)
  const main = await mainLine(ctx, task.repoRoot)
  if (head === null || main === null) return null
  for (const ref of [`refs/remotes/origin/${main}`, `refs/heads/${main}`]) {
    const met = await ctx.git.run(task.repoRoot, ["merge-base", ref, head])
    const base = met.stdout.trim()
    if (met.code === 0 && base !== head && COMMIT.test(base)) return { base, head, commits: [head] }
  }
  return null
}
