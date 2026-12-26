// The files of an open component folder, read as data: no link is followed, and an encrypted,
// binary or oversized file is refused.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const SUFFIXES = [
  ".yaml",
  ".yml",
  ".md",
  ".json",
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".py",
  ".sh",
  ".sql",
  ".txt",
]
const NAMES = new Set(["LICENSE", "NOTICE", "COMMIT"])
const MAX_FILE_BYTES = 1024 * 1024
const ENCRYPTED = Buffer.from([0, 71, 73, 84, 67, 82, 89, 80, 84, 0])

/** Every file under the root, by its path from there; a link is refused, never followed. */
export function listFiles(root: string, dir = ""): string[] {
  const found: string[] = []
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = dir === "" ? entry.name : `${dir}/${entry.name}`
    if (entry.name === ".DS_Store") continue
    if (entry.isSymbolicLink()) throw new Error(`Open component link refused: ${path}`)
    if (entry.isDirectory()) found.push(...listFiles(root, path))
    else if (entry.isFile()) found.push(path)
    else throw new Error(`Open component entry is not a file: ${path}`)
  }
  return found
}

/** One listed text file: bounded, plain UTF-8 with LF line ends, opened without following a link. */
export function readOpenText(root: string, path: string): string {
  const name = path.split("/").at(-1) as string
  if (!NAMES.has(name) && !SUFFIXES.some((suffix) => name.endsWith(suffix)))
    throw new Error(`Open component file type is not listed: ${path}`)
  const fd = openSync(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || info.size > MAX_FILE_BYTES)
      throw new Error(`Open component file is not a bounded regular file: ${path}`)
    const bytes = readFileSync(fd)
    if (bytes.subarray(0, 10).equals(ENCRYPTED))
      throw new Error(`Open component file is encrypted: ${path}`)
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    if (text.includes("\0") || text.includes("\r"))
      throw new Error(`Open component file is not LF text: ${path}`)
    return text
  } finally {
    closeSync(fd)
  }
}
