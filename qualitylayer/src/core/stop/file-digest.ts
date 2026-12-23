// The digest of a file's bytes, read again only when its time or size changed: a page and the task's
// changed files are looked at on every read of the task.

import type { Ctx } from "../../ctx.ts"
import { fileRevision } from "../gate/build-paths.ts"

const KEPT = 4000
const known = new WeakMap<Ctx["fs"], Map<string, { stamp: string; digest: string }>>()

type SeenFile = { digest: string; mtimeMs: number; size: number }

/** The file as it is; null when it is missing. */
export async function seenFile(ctx: Ctx, path: string): Promise<SeenFile | null> {
  const stat = await ctx.fs.stat?.(path)
  if (stat === null) return null
  if (stat === undefined) {
    const digest = await fileRevision(ctx, path)
    return digest === "missing" ? null : { digest, mtimeMs: 0, size: 0 }
  }
  const cache = known.get(ctx.fs) ?? new Map<string, { stamp: string; digest: string }>()
  known.set(ctx.fs, cache)
  const stamp = `${stat.mtimeMs}:${stat.size}`
  const hit = cache.get(path)
  const digest = hit?.stamp === stamp ? hit.digest : await fileRevision(ctx, path)
  cache.delete(path)
  cache.set(path, { stamp, digest })
  if (cache.size > KEPT) cache.delete(cache.keys().next().value as string)
  return { digest, mtimeMs: stat.mtimeMs, size: stat.size }
}
