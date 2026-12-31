// Where a part of the environment runs: its folder, the code that lies there, and the files Git ignores
// that a new worktree lacks.

import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { copyFile, mkdir, readFile, realpath, stat, unlink } from "node:fs/promises"
import { basename, dirname, join, relative, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryEnvironmentPart } from "../../factory-contracts.ts"
import { computeCandidateProofDigest } from "../factory-runtime/candidate-digest.ts"
import { linkInside, resolveContainedPath } from "../factory-runtime/paths.ts"
import { readPlaces } from "../git/repository-places.ts"
import { mainCheckout } from "../paths.ts"
import type { Task } from "../task/store.ts"
import type { PartState } from "./state.ts"

const NOTHING = createHash("sha256").digest("hex")

/** The checkout a worktree belongs to; the folder itself where it is no worktree. */
export const projectCheckout = async (ctx: Ctx, root: string): Promise<string> =>
  mainCheckout(await ctx.git.commonDir(root)) ?? root

/** The repository a folder lies in and where in it, behind any link; also for a folder that is not there yet. */
async function inRepository(
  ctx: Ctx,
  folder: string,
): Promise<{ root: string; commonDir: string; within: string } | null> {
  const real = await realpath(folder).catch(() => null)
  if (real === null) {
    const above = dirname(folder) === folder ? null : await inRepository(ctx, dirname(folder))
    return above && { ...above, within: join(above.within, basename(folder)) }
  }
  const [root, commonDir] = await Promise.all([ctx.git.topLevel(real), ctx.git.commonDir(real)])
  if (root === null || commonDir === null) return null
  return { root, commonDir, within: relative(root, real) }
}

const inside = (root: string, folder: string): string =>
  ["", ".", "./"].includes(folder)
    ? root
    : resolveContainedPath(root, folder, { allowMissingLeaf: true })

/**
 * A part's own folder. `../` names a repository, seen from the project's own checkout: the code is the
 * one in the checkout this task works in, its own or the one its work in another repository stands in.
 */
export async function ownFolder(
  ctx: Ctx,
  part: FactoryEnvironmentPart,
  task: Pick<Task, "repoRoot" | "runtimeDir">,
  project: string,
): Promise<string> {
  const named = resolve(project, part.folder)
  if (part.shared) return named
  if (!part.folder.startsWith("..")) return inside(task.repoRoot, part.folder)
  const at = await inRepository(ctx, named)
  if (at === null) return named
  for (const checkout of [task.repoRoot, ...Object.values(await readPlaces(ctx, task))])
    if ((await inRepository(ctx, checkout))?.commonDir === at.commonDir)
      return inside(checkout, at.within)
  return inside(at.root, at.within)
}

const hashOf = async (path: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex")

/** The code a folder holds; undefined outside Git. */
export async function treeOf(ctx: Ctx, folder: string): Promise<PartState["tree"]> {
  const root = await ctx.git.topLevel(folder)
  if (root === null) return undefined
  const { headSha, indexDigest, workingTreeDigest, untrackedDigest, combinedDigest } =
    await computeCandidateProofDigest(ctx, root)
  const clean = [indexDigest, workingTreeDigest, untrackedDigest].every((each) => each === NOTHING)
  return {
    digest: combinedDigest,
    words: `${headSha.slice(0, 7)}${clean ? "" : ` with the changes ${combinedDigest.slice(0, 7)}`}`,
  }
}

/**
 * Copies the files Git ignores into a worktree that lacks them, never as a link and never over a file.
 * One the project's checkout lacks too is an error; another repository than `own` may do without.
 * `copied` takes down what was copied.
 */
export async function copyInto(
  ctx: Ctx,
  paths: readonly string[],
  folder: string,
  own: string,
  copied: Record<string, string>,
): Promise<void> {
  const root = await ctx.git.topLevel(folder)
  if (root === null || paths.length === 0) return
  const from = await projectCheckout(ctx, root)
  if (resolve(from) === resolve(root)) return
  const needed = resolve(from) === resolve(own)
  for (const path of paths) {
    if (await ctx.fs.exists(join(root, path))) continue
    const link = linkInside(from, path)
    if (link !== null)
      throw new Error(
        `${join(from, link)} is a link, and only a real file is copied: put the file itself there, or take ${path} out of \`environment.copy\`.`,
      )
    const target = resolveContainedPath(root, path, { allowMissingLeaf: true })
    const source = resolveContainedPath(from, path, { allowMissingLeaf: true })
    if (!(await ctx.fs.exists(source))) {
      if (needed) throw new Error(`${source} is not there to copy.`)
      continue
    }
    if ((await ctx.git.run(root, ["check-ignore", "-q", "--", path])).code !== 0)
      throw new Error(`Git does not ignore ${path}, so a copy of it would end in the change.`)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(source, target, constants.COPYFILE_EXCL)
    copied[target] = await hashOf(target)
  }
}

/** Takes the copies away again. One that was changed since is somebody's work and stays. */
export async function removeCopies(copied: Readonly<Record<string, string>> = {}): Promise<void> {
  for (const [path, hash] of Object.entries(copied))
    if ((await hashOf(path).catch(() => null)) === hash) await unlink(path)
}

const SECRET_MIN = 8

/** A value without its quotation marks, or without the comment or comma behind it. */
function bareValue(value: string): string {
  const mark = value.charAt(0)
  const end = mark === '"' || mark === "'" ? value.indexOf(mark, 1) : -1
  if (end > 0) return value.slice(1, end)
  const comment = value.search(/\s#/)
  if (comment >= 0) return value.slice(0, comment).trimEnd()
  return value.endsWith(",") ? value.slice(0, -1) : value
}

/** What a line of a file with secrets may hide: its value, the password in an address, or all of it. */
function secretsOf(line: string): string[] {
  const at = line.search(/[=:]/)
  const value = at < 0 ? "" : line.slice(at + 1).trimStart()
  const quoted = bareValue(value)
  const password = /:\/\/[^\s/:@]*:([^\s@]+)@/.exec(line)?.[1] ?? ""
  return [line, value, quoted, password]
}

/** The values in the copied files a part runs with, the longest first, to keep them out of what is shown. */
export async function copiedSecrets(
  ctx: Ctx,
  paths: readonly string[],
  folder: string,
): Promise<string[]> {
  const root = await ctx.git.topLevel(folder)
  if (root === null) return []
  const files = await Promise.all(
    paths.map((path) => ctx.fs.readFile(join(root, path)).catch(() => "")),
  )
  return files
    .flatMap((text) => text.split(/\r?\n/).flatMap((line) => secretsOf(line.trim())))
    .filter((secret) => secret.length >= SECRET_MIN)
    .sort((a, b) => b.length - a.length)
}

/** Why a folder cannot stand in for a part's own, or null: only a worktree of the same repository may. */
export async function notItsWorktree(
  ctx: Ctx,
  repoRoot: string,
  part: FactoryEnvironmentPart,
  folder: string,
): Promise<string | null> {
  const own = resolve(await projectCheckout(ctx, repoRoot), part.folder)
  const there = await stat(folder).catch(() => null)
  const [wanted, given] = await Promise.all([
    inRepository(ctx, own),
    there?.isDirectory() ? inRepository(ctx, folder) : null,
  ])
  return wanted !== null && wanted.commonDir === given?.commonDir
    ? null
    : `${folder} is no worktree of the repository ${part.id} runs in (${own}).`
}
