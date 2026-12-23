// The code before the turn, per session and file, so turn end counts only what the turn added. A
// file's text is kept before its first edit since the last check; the check then keeps the file as
// checked, for an edit no hook announced. A file with no base here is compared with HEAD.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { capFolder, QUALITY_HOOK_PENDING_MAX } from "../home-caps.ts"
import { digest } from "./hook-queue.ts"

/** What a file held before: its text, or nothing (it did not exist). */
export type BaseEntry = { text: string } | { none: true }

/** A larger file is compared with HEAD instead of being copied. */
const MAX_BASE_BYTES = 512 * 1024

export const baseFolder = (hooks: string, key: string) => join(hooks, `base-${key}`)
const baseFile = (folder: string, path: string) => join(folder, `${digest(path).slice(0, 32)}.json`)

export async function readBase(ctx: Ctx, folder: string, path: string): Promise<BaseEntry | null> {
  try {
    const row = JSON.parse(await ctx.fs.readFile(baseFile(folder, path))) as Record<string, unknown>
    if (row.path !== path) return null
    if (row.none === true) return { none: true }
    return typeof row.text === "string" ? { text: row.text } : null
  } catch {
    return null
  }
}

/** Keeps `text` (null: the file does not exist) as the base of each path. */
export async function writeBases(
  ctx: Ctx,
  folder: string,
  texts: Iterable<readonly [string, string | null]>,
): Promise<void> {
  await ctx.fs.mkdir(folder, { mode: 0o700 })
  for (const [path, text] of texts) {
    const file = baseFile(folder, path)
    if (text !== null && Buffer.byteLength(text) > MAX_BASE_BYTES) await ctx.fs.remove(file)
    else
      await ctx.fs.atomicWrite(
        file,
        `${JSON.stringify({ path, ...(text === null ? { none: true } : { text }) })}\n`,
        { mode: 0o600 },
      )
  }
  await capFolder(ctx, folder, QUALITY_HOOK_PENDING_MAX)
}

/** A file's text, or null when it does not exist (or cannot be read). */
export const textOf = (ctx: Ctx, root: string, path: string): Promise<string | null> =>
  ctx.fs.readFile(join(root, path)).catch(() => null)
