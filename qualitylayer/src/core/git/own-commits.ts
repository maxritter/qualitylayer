// The commits that are a task's own by record: what QualityLayer committed at the approval and, until
// version 17, the slices 16.0 committed. On a branch other work commits to as well, only these count.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"

const ownCommitsPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "slice-commits.json")

export async function ownCommits(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<string[]> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(ownCommitsPath(task))) as unknown
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : []
  } catch {
    return []
  }
}

export async function recordOwnCommit(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  sha: string,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(join(task.runtimeDir, "slice-commits.lock"), async () => {
    const kept = await ownCommits(ctx, task)
    if (!kept.includes(sha))
      await ctx.fs.atomicWrite(ownCommitsPath(task), `${JSON.stringify([...kept, sha])}\n`)
  })
}
