import { open, readFile, stat } from "node:fs/promises"
import { gitObjectId } from "../git/object-id.ts"
import { artifactMeta } from "./format.ts"

/**
 * The git blob id of these bytes, as `git hash-object` gives them for a repository without filters.
 * Drafts keep it to tell which files changed, so it is worked out here: a git process for each file
 * would hold up every look at the library.
 */
export const blobId = (bytes: Uint8Array): string => gitObjectId("blob", bytes, "sha1")

type Stamped<T> = { mtimeMs: number; size: number; value: T }
const KEPT = 400

function remember<T>(cache: Map<string, Stamped<T>>, key: string, entry: Stamped<T>): void {
  if (cache.size >= KEPT) cache.delete(cache.keys().next().value as string)
  cache.set(key, entry)
}

const blobs = new Map<string, Stamped<string>>()

/** The blob id of a file's bytes now; null for a file that is missing or no plain file. Kept by size and time. */
export async function fileBlobId(path: string): Promise<string | null> {
  const seen = await stat(path).catch(() => null)
  if (seen === null || !seen.isFile()) return null
  const hit = blobs.get(path)
  if (hit !== undefined && hit.mtimeMs === seen.mtimeMs && hit.size === seen.size) return hit.value
  const id = blobId(new Uint8Array(await readFile(path)))
  remember(blobs, path, { mtimeMs: seen.mtimeMs, size: seen.size, value: id })
  return id
}

const HEAD_BYTES = 64 * 1024
const titles = new Map<string, Stamped<string>>()

/** A page's title from its first 64 KB, kept by size and time. */
export async function pageTitle(path: string, page: string): Promise<string> {
  const seen = await stat(path).catch(() => null)
  if (seen === null) return artifactMeta("", page).title
  const hit = titles.get(path)
  if (hit !== undefined && hit.mtimeMs === seen.mtimeMs && hit.size === seen.size) return hit.value
  let head = ""
  const handle = await open(path, "r").catch(() => null)
  if (handle !== null) {
    try {
      const buffer = Buffer.alloc(Math.min(HEAD_BYTES, seen.size))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      head = buffer.subarray(0, bytesRead).toString("utf8")
    } finally {
      await handle.close()
    }
  }
  const title = artifactMeta(head, page).title
  remember(titles, path, { mtimeMs: seen.mtimeMs, size: seen.size, value: title })
  return title
}
