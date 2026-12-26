// The patch between two commits for the landing card's "see the changes" dialog (core/ship/landing.ts
// owns the landing itself). Whoever made the commits, from git alone: no `gh`, no network.

import type { Ctx } from "../../ctx.ts"
import { newFileDiff } from "../git/repo.ts"
import { contentsNow, objectOf, sameContent } from "./file-contents.ts"

export type LandingDiffFile = { path: string; added: number; removed: number }
export type LandingDiff = { files: LandingDiffFile[]; patch: string; truncated: boolean }

/** More than this from one `git diff` is read file by file instead (a huge change). */
const DIFF_READ_LIMIT = 16 * 1024 * 1024

function capPatch(text: string, capBytes: number): { patch: string; truncated: boolean } {
  const bytes = Buffer.from(text)
  if (bytes.length <= capBytes) return { patch: text, truncated: false }
  // A cut inside a character leaves a replacement mark after the last newline, which is dropped.
  const cut = bytes.subarray(0, capBytes).toString("utf8")
  return { patch: cut.slice(0, cut.lastIndexOf("\n") + 1), truncated: true }
}

/** The lines that say a file's mode is another one than was approved; empty when it is the same. */
function modeChange(approved: string, now: string): string {
  const [was = "", is = ""] = [approved, now].map((held) => held.match(/^(\d+) /)?.[1])
  if (was === "" || is === "" || was === is) return ""
  return `old mode ${was}\nnew mode ${is}\n`
}

/** Git compares a stored object with a file by content alone: the mode's lines go under its first line. */
function withMode(patch: string, path: string, mode: string): string {
  if (mode === "") return patch
  if (patch === "") return `diff --git a/${path} b/${path}\n${mode}`
  const end = patch.indexOf("\n") + 1
  return `${patch.slice(0, end)}${mode}${patch.slice(end)}`
}

const DIFF = ["diff", "--no-color", "--no-ext-diff"]
const isLink = (content: string) => content.startsWith("120000 ")

/** Where a link points, or pointed: git follows none here, so both sides are compared as they are stored. */
async function linkPatch(ctx: Ctx, cwd: string, path: string, approved: string, now: string) {
  await contentsNow(ctx, cwd, [path], true)
  const objects = [objectOf(approved), objectOf(now)]
  const run = await ctx.git.run(cwd, [...DIFF, ...objects], { fresh: true })
  const at = run.stdout.indexOf("\n@@")
  if (run.code !== 0 || at < 0) return null
  const head = `diff --git a/${path} b/${path}\n${modeChange(approved, now)}`
  return `${head}--- a/${path}\n+++ b/${path}${run.stdout.slice(at)}`
}

/** What changed in a file since the version git's object store keeps of it. */
async function patchFromStored(ctx: Ctx, cwd: string, path: string, approved: string, now: string) {
  const run = await ctx.git.run(cwd, [...DIFF, objectOf(approved), "--", path], { fresh: true })
  if (run.code === 0) return withMode(run.stdout, path, modeChange(approved, now))
  // The approved bytes are not in the object store: what no commit holds yet is shown instead.
  const open = await ctx.git.run(cwd, [...DIFF, "HEAD", "--", path], { fresh: true })
  return open.stdout || (await newFileDiff(ctx, cwd, path)).stdout
}

/** One approved file against the checkout: what each holds, null for no file. */
async function patchOf(
  ctx: Ctx,
  cwd: string,
  path: string,
  approved: string | null,
  now: string | null,
): Promise<string> {
  if (sameContent(approved, now)) return ""
  if (now === null)
    return `diff --git a/${path} b/${path}\ndeleted file mode ${approved?.match(/^(\d+) /)?.[1] ?? "100644"}\n`
  if (!approved) return (await newFileDiff(ctx, cwd, path)).stdout
  if (isLink(approved) || isLink(now)) {
    const patch = await linkPatch(ctx, cwd, path, approved, now)
    // An approval of an earlier version did not keep where the link pointed: it is shown as it is now.
    return patch ?? (await newFileDiff(ctx, cwd, path)).stdout
  }
  return patchFromStored(ctx, cwd, path, approved, now)
}

/** What changed in approved files no commit holds, between what was approved and the checkout now. */
export async function diffFromApproved(
  ctx: Ctx,
  cwd: string,
  approved: Record<string, string | null>,
  capBytes: number,
): Promise<LandingDiff> {
  const files: LandingDiffFile[] = []
  let patch = ""
  const now = await contentsNow(ctx, cwd, Object.keys(approved))
  for (const [path, content] of Object.entries(approved)) {
    const text = await patchOf(ctx, cwd, path, content, now[path] ?? null)
    const lines = text.split("\n")
    const count = (mark: string) =>
      lines.filter((line) => line.startsWith(mark) && !line.startsWith(mark.repeat(3))).length
    files.push({ path, added: count("+"), removed: count("-") })
    patch += text
  }
  return { files, ...capPatch(patch, capBytes) }
}

/** The patch of `path` alone, whole files only, until the cap is used up. */
async function patchByFile(
  ctx: Ctx,
  cwd: string,
  range: string[],
  files: LandingDiffFile[],
  capBytes: number,
): Promise<{ patch: string; truncated: boolean }> {
  let patch = ""
  let used = 0
  for (const file of files) {
    const one = await ctx.git.run(
      cwd,
      ["diff", "--no-color", "--no-renames", ...range, "--", file.path],
      {
        maxOutputBytes: capBytes,
      },
    )
    const size = Buffer.byteLength(one.stdout)
    if (one.code !== 0 || used + size > capBytes) return { patch, truncated: true }
    patch += one.stdout
    used += size
  }
  return { patch, truncated: false }
}

/**
 * Everything between two commits as git sees it, whoever made them: the files with their +/- and the
 * unified patch, cut on a line boundary at `capBytes` (`truncated`; the file list stays complete).
 * Null when git cannot read the range (a commit it does not know).
 */
export async function diffBetween(
  ctx: Ctx,
  cwd: string,
  from: string,
  to: string,
  limits: { capBytes: number; readLimit?: number },
): Promise<LandingDiff | null> {
  const { capBytes, readLimit = DIFF_READ_LIMIT } = limits
  const range = [from, to]
  const stat = await ctx.git.run(cwd, [
    "-c",
    "core.quotepath=false",
    "diff",
    "--numstat",
    "--no-renames",
    ...range,
  ])
  if (stat.code !== 0) return null
  const files: LandingDiffFile[] = []
  for (const line of stat.stdout.split("\n")) {
    const [added, removed, ...path] = line.split("\t")
    if (added === undefined || removed === undefined || path.length === 0) continue
    // A binary file shows "-" for both counts.
    files.push({ path: path.join("\t"), added: Number(added) || 0, removed: Number(removed) || 0 })
  }
  const whole = await ctx.git.run(cwd, ["diff", "--no-color", "--no-renames", ...range], {
    maxOutputBytes: readLimit,
  })
  if (whole.code === 0) return { files, ...capPatch(whole.stdout, capBytes) }
  // Over the read limit (code 125): whole files in order, as many as fit.
  return { files, ...(await patchByFile(ctx, cwd, range, files, capBytes)) }
}
