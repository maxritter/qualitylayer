// Reading the sides of a part shown from its checkout (`workflow-live.ts`): the live file re-hashed
// against its stamp, Git blobs and saved edits, and the patch Git makes of the two.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { WORKING_FILE_MAX_BYTES } from "../home-caps.ts"
import type { Task } from "../task/store.ts"
import { blobId, keep } from "./workflow-live-git.ts"
import { committedSource, type OwnedPart, type PartSource, patchCounts } from "./workflow-parts.ts"
import { renamePatch } from "./workflow-unattributed.ts"
import { digest, workingSource } from "./working-records.ts"

export type Budget = { left: number }

const patches = new Map<string, { patch: string; additions: number; deletions: number }>()
const beforeDigests = new Map<string, string>()

/** The working file as UTF-8 text, refusing links, non-files, binaries and oversized files. */
export async function checkoutText(
  ctx: Ctx,
  root: string,
  path: string,
  maxBytes: number,
): Promise<string | null> {
  if (!ctx.fs.forPublication) throw new Error("Safe working source reads unavailable")
  const safe = ctx.fs.forPublication(root, root)
  const file = join(root, path)
  if (!(await safe.exists(file))) return null
  const entry = await safe.lstat?.(file)
  if (entry === null) return null
  if (entry?.kind !== "file" || !safe.readRegularFile)
    throw new Error("Working source is not a regular file")
  const bytes = await safe.readRegularFile(file, Math.min(maxBytes, WORKING_FILE_MAX_BYTES))
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
  if (text.includes("\0")) throw new Error("Binary working source")
  return text
}

/** Any recorded side's text: a Git blob, a saved edit, or the live file re-hashed against its stamp. */
export async function partSourceText(
  ctx: Ctx,
  task: Task,
  source: PartSource,
  maxBytes = 2 * 1024 * 1024,
): Promise<string> {
  if (source.kind === "git") return committedSource(ctx, task, source, maxBytes)
  if (source.kind === "working") return workingSource(ctx, source.hash, maxBytes)
  const text = await checkoutText(ctx, source.root, source.path, maxBytes)
  if (text === null || digest(text) !== source.hash) throw new Error("The working file changed")
  return text
}

export async function committedDigest(ctx: Ctx, task: Task, source: PartSource, budget: Budget) {
  if (source.kind !== "git") return source.hash
  const key = `${source.root ?? task.repoRoot}\0${source.hash}\0${source.path}`
  const known = beforeDigests.get(key)
  if (known !== undefined) return known
  const text = await committedSource(ctx, task, source, Math.max(0, budget.left))
  budget.left -= Buffer.byteLength(text)
  const hash = digest(text)
  keep(beforeDigests, key, hash, 4096)
  return hash
}

/** The working file's text, charged to `budget`. */
export async function readCurrent(ctx: Ctx, root: string, path: string, budget: Budget) {
  if (budget.left <= 0) throw new Error("Reading limit reached")
  const text = await checkoutText(ctx, root, path, budget.left)
  budget.left -= Buffer.byteLength(text ?? "")
  if (budget.left < 0) throw new Error("Reading limit reached")
  return text
}

/** Whether the working file still holds exactly what its before side holds. */
export async function unchanged(
  ctx: Ctx,
  task: Task,
  before: PartSource | null,
  text: string | null,
  budget: Budget,
): Promise<boolean> {
  if (text === null || before === null) return text === null && before === null
  if (blobId(text, before.hash) === before.hash) return true
  return (await committedDigest(ctx, task, before, budget)) === digest(text)
}

async function sideTexts(ctx: Ctx, task: Task, part: OwnedPart, budget: Budget) {
  const texts: (string | null)[] = []
  for (const side of [part.before, part.after]) {
    if (side === null) {
      texts.push(null)
      continue
    }
    if (budget.left <= 0) throw new Error("Reading limit reached")
    const text = await partSourceText(
      ctx,
      task,
      side,
      Math.min(budget.left, WORKING_FILE_MAX_BYTES),
    )
    budget.left -= Buffer.byteLength(text)
    texts.push(text)
  }
  return texts
}

/** Git's patch between the texts on both sides of a part, each read again against its hash. */
export async function readSides(
  ctx: Ctx,
  task: Task,
  part: OwnedPart,
  budget: Budget,
): Promise<string> {
  const texts = await sideTexts(ctx, task, part, budget)
  return gitPatch(ctx, task, part.live?.root ?? task.repoRoot, texts)
}

async function gitPatch(ctx: Ctx, task: Task, root: string, texts: (string | null)[]) {
  const scratch = join(task.runtimeDir, "live-diff", randomUUID())
  try {
    await ctx.fs.mkdir(scratch, { mode: 0o700 })
    const files: string[] = []
    for (const [index, name] of ["before", "after"].entries()) {
      const text = texts[index]
      if (text === null || text === undefined) {
        files.push("/dev/null")
        continue
      }
      const file = join(scratch, name)
      await ctx.fs.writeFile(file, text, { mode: 0o600 })
      files.push(file)
    }
    const raw = await ctx.git.run(
      root,
      ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--", ...files],
      { maxOutputBytes: 4 * 1024 * 1024 },
    )
    if (![0, 1].includes(raw.code)) throw new Error("Working patch is unavailable")
    return raw.stdout
  } finally {
    await ctx.fs.remove(scratch).catch(() => {})
  }
}

/** The part with its patch: both sides read again against their hashes, then compared by Git. */
export async function readLivePart(
  ctx: Ctx,
  task: Task,
  part: OwnedPart,
  budget: Budget,
): Promise<OwnedPart> {
  if (!part.live) throw new Error("This file version is not read from its checkout")
  const cached = patches.get(part.view.stamp)
  if (cached) return { ...part, patch: cached.patch, view: { ...part.view, ...cached } }
  const patch = renamePatch(await readSides(ctx, task, part, budget), {
    path: part.view.path,
    before: part.before?.hash ?? null,
    after: part.after?.hash ?? null,
  })
  const counts = patchCounts(patch)
  if (Buffer.byteLength(patch) <= 512 * 1024)
    keep(patches, part.view.stamp, { patch, ...counts }, 64)
  return { ...part, patch, view: { ...part.view, ...counts } }
}
