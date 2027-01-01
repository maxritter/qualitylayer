// The files `evidence add` brings into the task: regular ones within the limit, each refusal by its name.

import { resolve } from "node:path"
import { SCREEN_MAX_BYTES } from "../../core/home-caps.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { bad } from "./evidence-args.ts"

async function checkEvidencePath(
  ctx: Ctx,
  file: string,
  fullPath: string,
  limitMb: number,
): Promise<string | null> {
  const entry = await ctx.fs.lstat?.(fullPath)
  if (entry === null) return `${file} does not exist`
  if (entry !== undefined && entry.kind !== "file")
    return `${file} is not a regular file (links and folders are not accepted as evidence)`
  const meta = await ctx.fs.stat?.(fullPath)
  if (meta && meta.size > SCREEN_MAX_BYTES) {
    const actualMb = (meta.size / (1024 * 1024)).toFixed(1)
    return `${file} is ${actualMb} MB, over the ${limitMb} MB evidence limit. Crop or lower the screenshot scale, or save a shorter command-output excerpt, then run qualitylayer evidence add again.`
  }
  return null
}

/** Read a local regular evidence file within `SCREEN_MAX_BYTES`, naming the failure clearly. */
async function readEvidenceFile(ctx: Ctx, file: string): Promise<Result<Uint8Array>> {
  if (!ctx.fs.readRegularFile) return bad("Reading a file is not available here")
  const fullPath = resolve(ctx.env.cwd(), file)
  const limitMb = SCREEN_MAX_BYTES / 1024 / 1024
  const problem = await checkEvidencePath(ctx, file, fullPath, limitMb)
  if (problem !== null) return bad(problem)
  try {
    return ok(await ctx.fs.readRegularFile(fullPath, SCREEN_MAX_BYTES))
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : ""
    return bad(
      /too large|exceed|limit|size/i.test(detail)
        ? `${file} exceeds the ${limitMb} MB evidence limit. Crop or lower the screenshot scale, or save a shorter command-output excerpt, then run qualitylayer evidence add again.`
        : `${file} could not be read (check the file path and permissions)`,
    )
  }
}

export type GivenFile = { file: string; bytes: Uint8Array }

/** Every file, or why one of them cannot be taken: then none is. */
export async function readFiles(ctx: Ctx, files: readonly string[]): Promise<Result<GivenFile[]>> {
  const given: GivenFile[] = []
  for (const file of files) {
    const read = await readEvidenceFile(ctx, file)
    if (!read.ok) return read
    given.push({ file, bytes: read.data })
  }
  return ok(given)
}
