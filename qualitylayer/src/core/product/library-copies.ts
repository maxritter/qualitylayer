import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { managedPath } from "./import-files.ts"
import {
  COPY_READ_LIMIT,
  managedDesign,
  PRODUCT_FILE,
  PRODUCT_PATH,
  uuid,
  type WorkspaceFiles,
} from "./library-files.ts"
import { libraryDir, readPrivate } from "./library-source.ts"
import type { ProductCopy } from "./library-types.ts"
import { MAX_STORE_FILE_BYTES } from "./safe-fs.ts"
import { parseProductJson } from "./schema.ts"

export function nameOf(files: WorkspaceFiles) {
  const raw = files.get(PRODUCT_FILE)
  if (raw === undefined) return null
  const parsed = parseProductJson(JSON.parse(raw))
  if (!parsed.ok) throw new Error(parsed.message)
  return parsed.data.name
}

type SavedCopy = { copy: ProductCopy; files: [string, string][] }

function validCopyEntry(entry: unknown) {
  if (!Array.isArray(entry) || entry.length !== 2) return false
  const [path, text] = entry
  if (typeof path !== "string" || !managedPath(path)) return false
  return typeof text === "string" && Buffer.byteLength(text) <= MAX_STORE_FILE_BYTES
}

const validCopyFiles = (files: unknown) =>
  Array.isArray(files) && files.length <= 5000 && files.every(validCopyEntry)

export async function checkpoint(ctx: Ctx, repo: RepoRef, files: WorkspaceFiles, reason: string) {
  const name = nameOf(files)
  if (name === null) return
  const dir = await libraryDir(ctx, repo, true)
  const copy = { id: randomUUID(), at: new Date(ctx.clock.now()).toISOString(), name, reason }
  const contents = JSON.stringify({ copy, files: [...files] } satisfies SavedCopy)
  if (Buffer.byteLength(contents) > COPY_READ_LIMIT)
    throw new Error("The managed Product exceeds the private copy limit.")
  // Publish a small index after saving the payload. A crash can leave an unused
  // payload, but a visible saved copy always points to a complete version.
  await ctx.fs.atomicWrite(join(dir, `data-${copy.id}`), contents, { mode: 0o600 })
  await ctx.fs.atomicWrite(join(dir, `copy-${copy.id}`), JSON.stringify(copy), { mode: 0o600 })
}

function parseCopy(raw: string, id: string): ProductCopy {
  const copy = JSON.parse(raw) as ProductCopy
  if (
    !copy ||
    copy.id !== id ||
    [copy.name, copy.at, copy.reason].some((value) => typeof value !== "string")
  )
    throw new Error("The saved Product copy information is invalid.")
  return copy
}

export async function listCopies(ctx: Ctx, dir: string) {
  const names = await ctx.fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return []
    throw error
  })
  const copies: ProductCopy[] = []
  for (const name of names) {
    if (!name.startsWith("copy-") || !uuid.test(name.slice(5))) continue
    const raw = await readPrivate(ctx, join(dir, name), 8192)
    if (raw) copies.push(parseCopy(raw, name.slice(5)))
  }
  return copies.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
}

export async function copyFiles(ctx: Ctx, dir: string, id: string): Promise<WorkspaceFiles> {
  const raw = await readPrivate(ctx, join(dir, `data-${id}`), COPY_READ_LIMIT)
  if (!raw) throw new Error("The saved Product copy is unavailable.")
  const saved = JSON.parse(raw) as SavedCopy
  if (saved.copy?.id !== id || !validCopyFiles(saved.files))
    throw new Error("The saved Product copy is invalid.")
  const files = new Map(saved.files)
  const artifact = managedDesign(files)
  if (
    nameOf(files) === null ||
    files.size !== saved.files.length ||
    [...files.keys()].some(
      (path) =>
        !path.startsWith(`${PRODUCT_PATH}/`) &&
        (!artifact || !path.startsWith(`.qualitylayer/artifacts/${artifact}/`)),
    )
  )
    throw new Error("The saved Product copy contains unexpected files.")
  return files
}
