// Writes the change a reviewer reads to a file.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { codeDiff } from "../git/code-specs.ts"
import { taskChange } from "../git/task-change.ts"
import { type TaskCommitDiff, taskCommitDiff, taskDiffArgs } from "../git/task-diff.ts"
import { verifyPatchArgs, verifyTrackedPaths, verifyUntrackedPaths } from "../git/verify-range.ts"
import type { Task } from "../task/store.ts"

/** Paths handed to one git call, so a huge change stays under the command line's limit. */
const PATHS_PER_CALL = 200

type Patch = { paths: string[]; text: string }

/** Read exactly the inventoried paths, using Git's text filters for tracked files. */
async function diffOf(
  ctx: Ctx,
  repo: string,
  range: string,
  files: { tracked: string[]; untracked?: Iterable<string>; owned?: TaskCommitDiff | null },
): Promise<Patch | null> {
  const { tracked, untracked = [], owned } = files
  const paths = [...tracked]
  let text = ""
  for (let i = 0; i < tracked.length; i += PATHS_PER_CALL) {
    const batch = tracked.slice(i, i + PATHS_PER_CALL)
    const args = owned ? taskDiffArgs(owned.commits, batch) : verifyPatchArgs(range, batch)
    const result = await ctx.git.run(repo, args, { fresh: true })
    if (result.code !== 0) return null
    text += result.stdout
  }
  for (const path of untracked) {
    const result = await ctx.git.run(
      repo,
      ["diff", "--no-index", "--no-color", "--no-ext-diff", "--", "/dev/null", path],
      { fresh: true },
    )
    if (result.code !== 0 && result.code !== 1) return null
    paths.push(path)
    text += result.stdout
  }
  return { paths, text }
}

/** A path may have both a committed patch and a local delta. Count it once, but keep both. */
async function verifyPatch(
  ctx: Ctx,
  task: Task,
  range: string,
  owned: TaskCommitDiff | null,
): Promise<Patch | null> {
  const repo = task.repoRoot
  const others = new Set((await taskChange(ctx, task, range.split("...")[0] ?? null)).others)
  const tracked = owned?.files ?? (await verifyTrackedPaths(ctx, repo, range))
  if (!tracked) return null
  const paths = tracked.filter((path) => !others.has(path))
  const committed = await diffOf(ctx, repo, range, { tracked: paths, owned })
  if (!committed) return committed

  const working = await verifyTrackedPaths(ctx, repo, "HEAD")
  const untracked = await verifyUntrackedPaths(ctx, repo)
  if (!working || !untracked) return null
  const local = await diffOf(ctx, repo, "HEAD", {
    tracked: working.filter((path) => !others.has(path)),
    untracked: untracked.filter((path) => !others.has(path)),
  })
  if (!local) return null
  return {
    paths: [...new Set([...committed.paths, ...local.paths])],
    text: committed.text + local.text,
  }
}

export async function changeSection(ctx: Ctx, task: Task, range: string): Promise<string> {
  const owned = await taskCommitDiff(ctx, task)
  const patch = await verifyPatch(ctx, task, range, owned)
  if (!patch) {
    const command = owned?.command ?? codeDiff(range)
    return (
      `## The change\n\nRun \`${command}\` in \`${task.repoRoot}\` to see it.` +
      ` Also check \`${codeDiff("HEAD")}\` and untracked files with \`git ls-files --others --exclude-standard -- . ':(exclude)docs/plans/**'\`.`
    )
  }
  const { paths, text } = patch
  const folder = join(task.dir, REVIEWS_DIR)
  await ctx.fs.mkdir(folder)
  const file = join(folder, "verify-change.diff")
  await ctx.fs.writeFile(file, text)
  return `## The change\n\nThe change is written to \`${file}\` (${paths.length} file${paths.length === 1 ? "" : "s"}).`
}
