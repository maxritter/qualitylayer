// Where a part of the environment runs: its folder, the code that lies there, and the files Git ignores
// that a new worktree lacks.

import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { copyFile, mkdir, stat } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryEnvironmentPart } from "../../factory-contracts.ts"
import { computeCandidateProofDigest } from "../factory-runtime/candidate-digest.ts"
import { linkInside, resolveContainedPath } from "../factory-runtime/paths.ts"
import type { PartState } from "./state.ts"

const NOTHING = createHash("sha256").digest("hex")

/** The checkout a worktree belongs to; the folder itself where it is no worktree. */
export async function projectCheckout(ctx: Ctx, root: string): Promise<string> {
  const common = await ctx.git.commonDir(root)
  return common !== null && basename(common) === ".git" ? dirname(common) : root
}

/** A part's own folder: in the task's checkout, or from the project's for a shared part and `../`. */
export function ownFolder(part: FactoryEnvironmentPart, repoRoot: string, project: string): string {
  if (part.shared || part.folder.startsWith("..")) return resolve(project, part.folder)
  return [".", "./"].includes(part.folder) ? repoRoot : resolveContainedPath(repoRoot, part.folder)
}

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
 * `needed`: one the project's checkout lacks too is an error; another repository may do without.
 */
export async function copyInto(
  ctx: Ctx,
  paths: readonly string[],
  folder: string,
  needed: boolean,
): Promise<void> {
  const root = await ctx.git.topLevel(folder)
  if (root === null || paths.length === 0) return
  const from = await projectCheckout(ctx, root)
  if (resolve(from) === resolve(root)) return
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
  }
}

const SECRET_MIN = 8

/** What a line of a file with secrets may hide: its value, the password in an address, or all of it. */
function secretsOf(line: string): string[] {
  const value = /^[^=:]*[=:]\s*(.*)$/.exec(line)?.[1] ?? ""
  const quoted = /^(["'])(.*?)\1/.exec(value)?.[2] ?? value.replace(/\s+#.*$|,$/, "")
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
    ctx.git.commonDir(own),
    there?.isDirectory() ? ctx.git.commonDir(folder) : null,
  ])
  return wanted !== null && wanted === given
    ? null
    : `${folder} is no worktree of the repository ${part.id} runs in (${own}).`
}
