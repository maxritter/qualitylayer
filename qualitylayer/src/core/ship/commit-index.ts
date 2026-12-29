// The index a click's commit is built in (commit-approved.ts), and the person's own index: what theirs
// holds of the approved files, and how it is brought to the new commit.

import { copyFile, rm, stat, utimes } from "node:fs/promises"
import { join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Contents, diskOf, sameContent } from "./file-contents.ts"
import { personGit } from "./person-git.ts"

/** Where git keeps a file of this checkout (a linked worktree has a folder of its own). */
export async function gitPath(ctx: Ctx, cwd: string, name: string): Promise<string> {
  const run = await ctx.git.run(cwd, ["rev-parse", "--git-path", name])
  return resolve(cwd, run.stdout.trim() || join(".git", name))
}

/**
 * A copy of the person's index that is as old as theirs. Git compares a file's content only when the
 * index is not newer than the file: in a copy made now, an edit of the same size in the same second as
 * the last index write would pass as no change.
 */
export async function copyIndex(from: string, to: string): Promise<void> {
  const { mtimeMs } = await stat(from)
  await copyFile(from, to)
  const second = Math.floor(mtimeMs / 1000)
  await utimes(to, second, second)
}

/**
 * The approved files as they are now, laid over HEAD in an index of their own. It starts from a copy
 * of the person's, which spares git reading every file of a large repository again.
 */
export async function ownIndex(ctx: Ctx, cwd: string, file: string, open: Contents) {
  const env = { GIT_INDEX_FILE: file }
  await copyIndex(await gitPath(ctx, cwd, "index"), file).catch(() => undefined)
  let read = await personGit(ctx, cwd, ["read-tree", "--reset", "HEAD"], { env })
  if (read.code !== 0) {
    await rm(file, { force: true })
    read = await personGit(ctx, cwd, ["read-tree", "HEAD"], { env })
  }
  if (read.code !== 0) return read
  const paths = Object.keys(open)
  const where = (test: (content: string) => boolean) => paths.filter((p) => test(open[p] ?? ""))
  // What is gone goes first and by its name: where case does not count, the disk still answers for it.
  const steps: [string[], string[]][] = [
    [["--force-remove"], paths.filter((path) => open[path] === null)],
    [["--add", "--remove", "--replace"], paths.filter((path) => open[path] !== null)],
  ]
  if (!(await diskOf(ctx, cwd)).modes)
    steps.push(
      [["--chmod=+x"], where((content) => content.startsWith("100755 "))],
      [["--chmod=-x"], where((content) => content.startsWith("100644 "))],
    )
  for (const [args, among] of steps) {
    if (among.length === 0) continue
    const input = among.map((path) => `${path}\0`).join("")
    const run = await personGit(ctx, cwd, ["update-index", ...args, "-z", "--stdin"], {
      env,
      input,
    })
    if (run.code !== 0) return run
  }
  return read
}

/** Two names in the commit that are one file on this disk, or null: a rename git was not told of. */
export async function twice(ctx: Ctx, cwd: string, file: string, open: Contents) {
  if ((await diskOf(ctx, cwd)).case) return null
  const paths = Object.keys(open).filter((path) => open[path] !== null)
  if (paths.length === 0) return null
  const among = paths.map((path) => `:(icase,literal)${path}`)
  const run = await personGit(ctx, cwd, ["ls-files", "-z", "--", ...among], {
    env: { GIT_INDEX_FILE: file },
  })
  const seen = new Map<string, string>()
  for (const path of run.out.split("\0").filter(Boolean)) {
    const other = seen.get(path.toLowerCase())
    if (other !== undefined) return [other, path]
    seen.set(path.toLowerCase(), path)
  }
  return null
}

/**
 * The approved files the person's own index holds another version of: neither what stood in the commit
 * before nor what they approved. It is nowhere else, so it stays staged. Null when git cannot say.
 */
async function stagedApart(
  ctx: Ctx,
  cwd: string,
  head: string,
  open: Contents,
): Promise<string[] | null> {
  const run = await personGit(ctx, cwd, [
    "diff",
    "--cached",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "-z",
    head,
    "--",
    ...Object.keys(open).map((path) => `:(literal)${path}`),
  ])
  if (run.code !== 0) return null
  const fields = run.out.split("\0").filter(Boolean)
  const apart = new Set<string>()
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [, mode = "", , object = "", state = ""] = (fields[at] ?? "").split(" ")
    const path = fields[at + 1] ?? ""
    const staged = state.startsWith("D") ? null : `${mode} ${object}`
    if (state.startsWith("U") || !sameContent(staged, open[path])) apart.add(path)
  }
  return [...apart]
}

/** Bring the person's own index to the commit for these files; everything else in it stays staged. */
async function refreshIndex(ctx: Ctx, cwd: string, commit: string, paths: string[]) {
  if (paths.length === 0) return true
  const run = await personGit(ctx, cwd, ["ls-tree", "-z", "--full-tree", commit, "--", ...paths])
  const held = new Map(
    run.out
      .split("\0")
      .filter(Boolean)
      .map((row) => {
        const [meta = "", path = ""] = row.split("\t")
        const [mode = "", , sha = ""] = meta.split(" ")
        return [path, `${mode} ${sha}`] as const
      }),
  )
  const input = paths
    .map((path) => `${held.get(path) ?? `0 ${"0".repeat(commit.length)}`}\t${path}\0`)
    .join("")
  for (let tries = 0; tries < 10; tries++) {
    const set = await personGit(ctx, cwd, ["update-index", "-z", "--index-info"], { input })
    if (set.code === 0) return true
    // Another git command (an editor's status, an agent) holds the index for a moment.
    await ctx.clock.sleep(200)
  }
  return false
}

/**
 * Bring the person's index to a commit that holds the approved files, made on `head`. `apart` are the
 * ones they had staged another version of, which stays staged; null when git cannot say.
 */
export async function settleIndex(
  ctx: Ctx,
  cwd: string,
  { head, made }: { head: string; made: string },
  open: Contents,
) {
  const apart = await stagedApart(ctx, cwd, head, open)
  const kept = new Set(apart ?? Object.keys(open))
  const paths = Object.keys(open).filter((path) => !kept.has(path))
  return { apart, indexed: (await refreshIndex(ctx, cwd, made, paths)) && apart !== null }
}
