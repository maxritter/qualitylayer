// The tests the independent reviewer adds are part of the change: they stay in the working tree beside
// it, never committed for the agent.

import { join, relative } from "node:path"
import type { Ctx } from "../ctx.ts"
import { byCode } from "./code-order.ts"
import { fileRevision } from "./gate/revision.ts"
import { foreignEdits, recordEdits } from "./git/session-edits.ts"
import { readSnapshot } from "./moved.ts"
import type { Task } from "./task/store.ts"
import { REVIEWER_TEST_SPECS } from "./verification.ts"

const recordsFolder = (task: Pick<Task, "dir" | "repoRoot">): string =>
  relative(task.repoRoot, task.dir).replaceAll("\\", "/")

const zPaths = (out: string) => out.split("\0").filter((path) => path !== "")

/**
 * The tests and docs the reviewer of `assignment` left uncommitted: files its paths allow, outside
 * the task's own folder, that changed since it was handed out and that no other task's session edited.
 */
async function reviewerAdditions(ctx: Ctx, task: Task, assignment: string): Promise<string[]> {
  const specs = [
    ...REVIEWER_TEST_SPECS,
    ":(exclude)docs/plans/**",
    ...(recordsFolder(task) === "" ? [] : [`:(exclude,literal)${recordsFolder(task)}`]),
  ]
  const [tracked, fresh] = await Promise.all([
    ctx.git.run(task.repoRoot, ["diff", "--name-only", "-z", "HEAD", "--", ...specs]),
    ctx.git.run(task.repoRoot, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      ...specs,
    ]),
  ])
  if (tracked.code !== 0 || fresh.code !== 0) return []
  const loose = [...new Set([...zPaths(tracked.stdout), ...zPaths(fresh.stdout)])]
  if (loose.length === 0) return []
  // What the reviewer found already there when it started is not its own.
  const before = await readSnapshot(ctx, task, `verify-${assignment}`)
  const changed: string[] = []
  for (const path of loose)
    if (before[path] !== (await fileRevision(ctx, join(task.repoRoot, path)))) changed.push(path)
  if (changed.length === 0) return []
  const theirs = await foreignEdits(
    ctx,
    { id: task.repoId, root: task.repoRoot },
    task.slug,
    changed,
  )
  return changed.filter((path) => theirs[path] === undefined).sort(byCode)
}

/**
 * The reviewer's tests and docs, recorded as the task's own edits: the project checks then answer for
 * them too, also where the reviewer's agent ran no hook.
 */
export async function takeReviewerTests(
  ctx: Ctx,
  task: Task,
  assignment: string,
): Promise<string[]> {
  const files = await reviewerAdditions(ctx, task, assignment)
  await recordEdits(ctx, {
    repo: { id: task.repoId, root: task.repoRoot },
    key: `reviewer-${task.slug}`,
    task: task.slug,
    cwd: task.repoRoot,
    paths: files,
  })
  return files
}
