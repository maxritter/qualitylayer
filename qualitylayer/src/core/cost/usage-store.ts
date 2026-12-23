// The usage count's index kept in the QualityLayer home, so a restarted server does not read
// gigabytes of transcripts again. One file per transcript in `usage/`, named by a hash of its path
// and holding what usage.ts keeps of it. An entry counts only while the transcript still has the
// size and change time it was made for. An entry file carries its transcript's change time as its
// own, so pruning needs no reading: what is older than the longest range goes, and so does the
// oldest beyond the caps (core/home-caps.ts).

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import {
  capFolder,
  USAGE_INDEX_FILE_MAX_BYTES,
  USAGE_INDEX_FILES_KEPT,
  USAGE_INDEX_MAX_BYTES,
} from "../home-caps.ts"
import { type Indexed, STRIDE } from "./usage-count.ts"
import type { Candidate } from "./usage-files.ts"

const folder = (ctx: Ctx) => join(ctx.home, "usage")
const entry = (ctx: Ctx, path: string) =>
  join(folder(ctx), `${createHash("sha256").update(path).digest("hex").slice(0, 32)}.json`)

type Stored = Indexed & { path: string; schema?: number; grokPricing?: number }
const GROK_PRICING_REVISION = 1
/** Raised when the reading or the price table changes, so a kept transcript is priced again. */
const USAGE_SCHEMA = 5

const USAGE_INDEX_CAPS = { files: USAGE_INDEX_FILES_KEPT, bytes: USAGE_INDEX_MAX_BYTES }

/** Whether an entry was made for this transcript as it is now. */
const madeFor = (stored: Partial<Stored>, file: Candidate): boolean =>
  [stored.path === file.path, stored.size === file.size, stored.mtimeMs === file.mtimeMs].every(
    Boolean,
  )

/** What was kept of a transcript, when it has not changed since; null otherwise. */
export async function loadStored(
  ctx: Ctx,
  file: Candidate,
  agent?: NativeAgent,
): Promise<Indexed | null> {
  try {
    const stored = JSON.parse(await ctx.fs.readFile(entry(ctx, file.path))) as Partial<Stored>
    if (!madeFor(stored, file) || !Array.isArray(stored.calls) || !Array.isArray(stored.models))
      return null
    // Re-read older rows whose Copilot calls without native ids collapsed to one packed identity.
    if (stored.stride !== STRIDE || stored.schema !== USAGE_SCHEMA) return null
    if (agent === "grok" && stored.grokPricing !== GROK_PRICING_REVISION) return null
    return {
      mtimeMs: file.mtimeMs,
      size: file.size,
      models: stored.models,
      calls: stored.calls,
      ...(typeof stored.stride === "number" ? { stride: stored.stride } : {}),
    }
  } catch {
    return null
  }
}

/** Keep what was read of a transcript; whether it was kept (an index past the per-file cap is not). */
export async function saveStored(
  ctx: Ctx,
  file: Candidate,
  indexed: Indexed,
  fileMaxBytes: number = USAGE_INDEX_FILE_MAX_BYTES,
  agent?: NativeAgent,
): Promise<boolean> {
  const text = JSON.stringify({
    schema: USAGE_SCHEMA,
    path: file.path,
    ...indexed,
    ...(agent === "grok" ? { grokPricing: GROK_PRICING_REVISION } : {}),
  })
  if (Buffer.byteLength(text) > fileMaxBytes) return false
  try {
    await ctx.fs.mkdir(folder(ctx), { mode: 0o700 })
    await ctx.fs.atomicWrite(entry(ctx, file.path), text)
    await ctx.fs.touch?.(entry(ctx, file.path), file.mtimeMs)
    return true
  } catch {
    return false
  }
}

/** Let go of entries of transcripts older than `oldest`, then of the oldest beyond the file and byte caps. */
export async function pruneStored(
  ctx: Ctx,
  oldest: number,
  caps: { files: number; bytes: number } = USAGE_INDEX_CAPS,
): Promise<void> {
  const dir = folder(ctx)
  const stat = ctx.fs.stat
  if (stat === undefined) return
  const kept: { name: string; mtimeMs: number; size: number }[] = []
  for (const name of await ctx.fs.readdir(dir).catch(() => [] as string[])) {
    const found = await stat(join(dir, name)).catch(() => null)
    if (found === null) continue
    if (found.mtimeMs < oldest) await ctx.fs.remove(join(dir, name)).catch(() => {})
    else kept.push({ name, mtimeMs: found.mtimeMs, size: found.size })
  }
  kept.sort((a, b) => b.mtimeMs - a.mtimeMs)
  let bytes = 0
  for (const file of kept) {
    bytes += file.size
    if (bytes > caps.bytes) await ctx.fs.remove(join(dir, file.name)).catch(() => {})
  }
  await capFolder(ctx, dir, caps.files)
}
