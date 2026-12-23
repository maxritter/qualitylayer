// A copy of a page kept in the task's runtime folder, held against the digest taken of its text when it
// was written: one that was damaged since is a missing one, never another version of the page. A copy
// kept before copies carried a digest has none to hold it against and is read as it is.

import type { Ctx } from "../../ctx.ts"
import { sha256Text } from "../factory/components/digest.ts"
import { seenFile } from "./file-digest.ts"

export const digestOfCopy = (html: string): string => sha256Text(html)

/** Whether the copy is there and whole, without reading it again while the file is unchanged. */
export async function copyIsWhole(
  ctx: Ctx,
  path: string,
  digest: string | undefined,
): Promise<boolean> {
  const file = await seenFile(ctx, path).catch(() => null)
  return file !== null && (digest === undefined || file.digest === digest)
}

/** The copy's text; null when it is missing or damaged. */
export async function readCopy(
  ctx: Ctx,
  path: string,
  digest: string | undefined,
): Promise<string | null> {
  const html = await ctx.fs.readFile(path).catch(() => null)
  return html === null || digest === undefined || digestOfCopy(html) === digest ? html : null
}
