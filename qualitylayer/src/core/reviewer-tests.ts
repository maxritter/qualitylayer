// The tests the independent reviewer adds are part of its verdict. When QualityLayer reads a passing
// round it commits them, so the commit the reviewer judged is the commit the person reviews and no
// later commit of them asks for another review. A refused commit stops nothing: the reply names the
// files and the session commits them with `qualitylayer commit fix`.

import { join, relative } from "node:path"
import type { Ctx } from "../ctx.ts"
import { fileRevision } from "./gate/revision.ts"
import { foreignEdits } from "./git/session-edits.ts"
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
export async function reviewerAdditions(
  ctx: Ctx,
  task: Task,
  assignment: string,
): Promise<string[]> {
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
  return changed.filter((path) => theirs[path] === undefined).sort()
}

export type ReviewerTests = { files: string[]; commit: string | null; refused?: string }

/** What the reply says of the reviewer's tests: QualityLayer never auto-commits them. */
export function reviewerTestsWord(tests: ReviewerTests | null): string | null {
  if (tests === null || tests.files.length === 0) return null
  return `The independent reviewer added tests in the working tree: ${tests.files.join(", ")}.`
}

/**
 * Inspect the reviewer's added tests and docs after its pass without auto-committing.
 * Null when there were none.
 */
export async function commitReviewerTests(
  ctx: Ctx,
  task: Task,
  assignment: string,
): Promise<ReviewerTests | null> {
  const files = await reviewerAdditions(ctx, task, assignment)
  if (files.length === 0) return null
  return { files, commit: null }
}
