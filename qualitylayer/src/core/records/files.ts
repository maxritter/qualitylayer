import { lstat, realpath } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import type { Ctx, RecordIO } from "../../ctx.ts"
import { type RecordOwner, recordOwnerKey, recordRuntimeDirectory, token } from "./contract.ts"

const inside = (root: string, path: string) => {
  const rest = relative(root, path)
  return rest === "" || (!isAbsolute(rest) && rest !== ".." && !rest.startsWith(`..${sep}`))
}

/** Check every existing component below the trusted root; never follow a link. */
export async function recordPath(root: string, path: string): Promise<void> {
  if (!inside(root, path)) throw new Error("Record path is outside its owner")
  if ((await realpath(root)) !== root || !(await lstat(root)).isDirectory())
    throw new Error("Record root is not a canonical directory")
  let current = root
  const parts = relative(root, path).split(sep).filter(Boolean)
  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    const entry = await lstat(current)
    if (entry.isSymbolicLink() || (index < parts.length - 1 && !entry.isDirectory()))
      throw new Error("Linked or non-directory record path")
  }
}

export async function readRecordBytes(
  ctx: Ctx,
  owner: RecordOwner,
  file: string,
  maxBytes: number,
): Promise<Uint8Array> {
  return (await recordFileIO(ctx, owner)).read(file, maxBytes)
}

export async function readOptionalRecordBytes(
  ctx: Ctx,
  owner: RecordOwner,
  file: string,
  maxBytes: number,
) {
  try {
    return await readRecordBytes(ctx, owner, file, maxBytes)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null
    throw cause
  }
}

/** Mutations name fixed owner-relative files and refuse linked output ancestors. */
export async function writeRecordText(ctx: Ctx, owner: RecordOwner, file: string, text: string) {
  await (await recordFileIO(ctx, owner)).write(file, new TextEncoder().encode(text), true)
}

export async function recordFileIO(ctx: Ctx, owner: RecordOwner): Promise<RecordIO> {
  if (
    owner.home !== resolve(ctx.home) ||
    owner.runtimeDir !== recordRuntimeDirectory(ctx.home, owner.address) ||
    owner.key !== recordOwnerKey(owner.address)
  )
    throw new Error("Record owner is outside this QualityLayer home or identity")
  const port = ctx.fs.recordIO
  if (!port || port.home !== resolve(ctx.home))
    throw new Error("Owner-bound record I/O is unavailable in this context")
  const io = await port.owner(owner)
  await io.validate()
  return io
}

export async function readRecordProject(ctx: Ctx, projectId: string) {
  const port = ctx.fs.recordIO
  if (!port || port.home !== resolve(ctx.home))
    throw new Error("Owner-bound record I/O is unavailable in this context")
  if (!token(projectId)) throw new Error("Invalid registered project")
  const bytes = await port.project(projectId)
  if (bytes.length > 64 * 1024) throw new Error("Oversized project registration")
  return bytes
}
