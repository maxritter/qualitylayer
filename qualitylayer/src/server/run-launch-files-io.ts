import { createHash, randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  type Attachment,
  type Incoming,
  saveAttachments,
} from "../core/interaction-docs/attachments.ts"
import type { Ctx } from "../ctx.ts"

export const fileDigest = (files: Incoming[]) => {
  const hash = createHash("sha256")
  for (const file of files)
    hash.update(JSON.stringify([file.name, file.bytes.length])).update(file.bytes)
  return hash.digest("hex")
}

export async function assertSafeLaunchDirs(folder: string, message: string): Promise<void> {
  for (const path of [folder, join(folder, "files")]) {
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(message)
  }
}

export async function boundedLaunchFile(path: string, max: number): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > max)
      throw new Error(
        "An original launch file exceeds its limit. The previous conversation is kept.",
      )
    const bytes = Buffer.alloc(info.size + 1)
    let count = 0
    while (count < bytes.length) {
      const result = await handle.read(bytes, count, bytes.length - count, count)
      if (!result.bytesRead) break
      count += result.bytesRead
    }
    if (count !== info.size)
      throw new Error("An original launch file changed. The previous conversation is kept.")
    return bytes.subarray(0, count)
  } finally {
    await handle.close()
  }
}

export function hasSafeFileName(name: string): boolean {
  if (!name || name === "." || name === "..") return false
  return !name.includes("/") && !name.includes("\\")
}

export async function verifyExistingLaunchFiles(
  folder: string,
  hash: string,
  files: Incoming[],
): Promise<Attachment[]> {
  await assertSafeLaunchDirs(folder, "Unsafe launch file folder")
  const receipt = join(folder, "receipt.json")
  const stat = await lstat(receipt)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096)
    throw new Error("Unsafe launch file receipt")
  const saved = JSON.parse(await readFile(receipt, "utf8")) as {
    hash: string
    files: Attachment[]
  }
  if (saved.hash !== hash || !Array.isArray(saved.files) || saved.files.length !== files.length)
    throw new Error(
      "This launch already has different attachments. Start again with a new request.",
    )
  for (const [index, file] of saved.files.entries()) {
    const source = files[index]
    if (!source) throw new Error("Missing launch attachment")
    if (!hasSafeFileName(file.name) || file.path !== join(folder, "files", file.name))
      throw new Error("Unsafe launch file path")
    const entryStat = await lstat(file.path)
    const sizeMatches =
      entryStat.isFile() && !entryStat.isSymbolicLink() && entryStat.size === source.bytes.length
    if (!sizeMatches || !(await readFile(file.path)).equals(source.bytes))
      throw new Error("An attached launch file changed. Start again with a new request.")
  }
  return saved.files
}

export async function writeTemporaryLaunchFiles(
  ctx: Ctx,
  directory: string,
  folder: string,
  hash: string,
  files: Incoming[],
): Promise<Attachment[]> {
  const temporary = join(directory, `.launch-files-${randomUUID()}`)
  await mkdir(temporary, { mode: 0o700 })
  try {
    const saved = await saveAttachments(ctx, { runtimeDir: temporary }, "files", files, {
      plan: true,
      design: true,
    })
    // saveAttachments nests under attachments; the final folder is intentionally self-contained.
    await rename(join(temporary, "attachments", "files"), join(temporary, "files"))
    await rm(join(temporary, "attachments"), { recursive: true })
    const described = saved.map((file) => ({ ...file, path: join(folder, "files", file.name) }))
    const contentHash = fileDigest(
      saved.map((file, index) => ({ name: file.name, bytes: (files[index] as Incoming).bytes })),
    )
    await writeFile(
      join(temporary, "receipt.json"),
      JSON.stringify({ hash, contentHash, files: described }),
      { flag: "wx", mode: 0o600 },
    )
    await rename(temporary, folder)
    return described
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
