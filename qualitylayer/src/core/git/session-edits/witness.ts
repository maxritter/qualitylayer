// What a session left in a file, as its edit record keeps it: a digest of the bytes, and whether the
// file may run.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../../ctx.ts"

export const CONTENT_LIMIT = 1024 * 1024

export const executable = ({ mode = 0 }: { mode?: number }): boolean => (mode & 0o100) !== 0

/** A bounded exact-content witness; missing, linked or large inputs remain unattributed. */
export async function editContent(
  ctx: Ctx,
  path: string,
  remaining: number,
): Promise<{ digest: string | null; charged: number }> {
  const cap = Math.min(remaining, CONTENT_LIMIT)
  if (!ctx.fs.readRegularFile || cap <= 0) return { digest: null, charged: 0 }
  try {
    const bytes = await ctx.fs.readRegularFile(path, cap)
    return { digest: createHash("sha256").update(bytes).digest("hex"), charged: bytes.length }
  } catch {
    // A failed read may already have consumed its allowance; never reuse those bytes for another file.
    return { digest: null, charged: cap }
  }
}

/** A large tool call keeps its path history without making the hook hash an unbounded batch. */
export async function witnessed(
  ctx: Ctx,
  root: string,
  paths: readonly string[],
): Promise<{ contents: Record<string, string>; runs: string[] }> {
  const contents: Record<string, string> = Object.create(null)
  const runs: string[] = []
  let budget = 4 * CONTENT_LIMIT
  for (const path of paths.slice(0, 64)) {
    if (budget <= 0) break
    const size = await ctx.fs.stat?.(join(root, path))
    if (!size || size.size > Math.min(budget, CONTENT_LIMIT)) continue
    const content = await editContent(ctx, join(root, path), budget)
    budget -= content.charged
    if (content.digest === null) continue
    contents[path] = content.digest
    if (executable(size)) runs.push(path)
  }
  return { contents, runs }
}
