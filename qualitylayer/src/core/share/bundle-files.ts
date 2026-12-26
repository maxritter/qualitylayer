// The files of a data block somebody else wrote: each one checked against its digest, each name
// against the one rule for shared files, and no two of them landing on the same place.

import { ok, type Result } from "../../ctx.ts"
import { ARTIFACT_FILE_MAX_BYTES } from "../artifact/format.ts"
import { type Bundle, FILE_GROUPS, type SharedFile, sha256 } from "./bundle.ts"
import { SHARE_FILES_MAX } from "./limits.ts"
import { pathKey, sharedPath } from "./paths.ts"
import { damaged, shareRefused } from "./refusal.ts"

export type Wire = Record<string, unknown>

export const isWire = (value: unknown): value is Wire =>
  typeof value === "object" && value !== null && !Array.isArray(value)
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** One file, or what is wrong with it. */
function readFile(value: unknown): SharedFile | string {
  if (!isWire(value) || typeof value.path !== "string") return "a file has no name"
  if (!sharedPath(value.path)) return "a file has a name that is not allowed"
  const bytes =
    typeof value.text === "string"
      ? Buffer.from(value.text, "utf8")
      : typeof value.base64 === "string"
        ? Buffer.from(value.base64, "base64")
        : null
  if (bytes === null || bytes.length !== value.bytes || sha256(bytes) !== value.sha256)
    return "a file is not the one that was shared"
  return bytes.length > ARTIFACT_FILE_MAX_BYTES
    ? "a file is too large"
    : { path: value.path, bytes: new Uint8Array(bytes) }
}

/** Two files may not land on one name, nor one inside the other. */
function clashes(files: readonly SharedFile[]): boolean {
  const keys = files.map(({ path }) => pathKey(path))
  const taken = new Set(keys)
  if (taken.size !== keys.length) return true
  return keys.some((key) => {
    const parts = key.split("/")
    return parts.slice(1).some((_, at) => taken.has(parts.slice(0, at + 1).join("/")))
  })
}

function readGroup(value: unknown): Result<SharedFile[]> {
  const files: SharedFile[] = []
  for (const each of list(value)) {
    const file = readFile(each)
    if (typeof file === "string") return damaged(file)
    files.push(file)
  }
  return clashes(files) ? damaged("two files have the same name") : ok(files)
}

export type Groups = Pick<Bundle, (typeof FILE_GROUPS)[number]>

/** Every file of a bundle, checked against its digest and the rule for names. */
export function readGroups(wire: Wire): Result<Groups> {
  const count = FILE_GROUPS.reduce((sum, group) => sum + list(wire[group]).length, 0)
  if (count > SHARE_FILES_MAX)
    return shareRefused("too_large", `This page holds more than ${SHARE_FILES_MAX} files.`)
  const groups: Groups = { files: [], canvases: [], documents: [], designs: [] }
  for (const group of FILE_GROUPS) {
    const read = readGroup(wire[group])
    if (!read.ok) return read
    groups[group] = read.data
  }
  return ok(groups)
}
