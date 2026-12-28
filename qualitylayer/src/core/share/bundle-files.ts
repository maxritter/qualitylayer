// The files of a data block somebody else wrote: each one checked against its digest, each name
// against the one rule for shared files, and no two of them landing on the same place.

import { ok, type Result } from "../../ctx.ts"
import { ARTIFACT_FILE_MAX_BYTES } from "../artifact/format.ts"
import {
  type Bundle,
  FILE_GROUPS,
  PLAN_TEXT,
  RESULT_TEXT,
  type SharedFile,
  sha256,
} from "./bundle.ts"
import { SHARE_FILES_MAX } from "./limits.ts"
import { loadedFiles } from "./loaded-files.ts"
import { DESIGN_FILE, isPage, pathKey, safeName, travelName } from "./paths.ts"
import { damaged, shareRefused } from "./refusal.ts"
import type { ShareShape } from "./types.ts"

export type Wire = Record<string, unknown>

export const isWire = (value: unknown): value is Wire =>
  typeof value === "object" && value !== null && !Array.isArray(value)
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

type Group = (typeof FILE_GROUPS)[number]

type Named = (path: string) => boolean
const mayGo: Named = (path) => travelName(path) !== null

/** What each group but the page's own files may hold. None of them keeps its name on this computer. */
const BELONGS: Record<Exclude<Group, "files">, Named> = {
  canvases: (path) => path.endsWith(".json") && mayGo(path.slice(0, -".json".length)),
  documents: (path) => path === PLAN_TEXT || path === RESULT_TEXT,
  designs: (path) => isPage(path) && mayGo(path),
}

/** One file, or what is wrong with it; null for one that stays out by its name. */
function readFile(value: unknown, belongs: Named): SharedFile | string | null {
  if (!isWire(value) || typeof value.path !== "string") return "a file has no name"
  if (!safeName(value.path)) return "a file has a name that is not allowed"
  if (!belongs(value.path)) return null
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

/**
 * Files that stay out, by name, and what else a reader is told is not included. `pages`: what pages are
 * called here, by the name they came with.
 */
export type LeftOut = { names: string[]; computed: string[]; pages: Record<string, string> }

function readGroup(value: unknown, belongs: Named, { names }: LeftOut): Result<SharedFile[]> {
  const files: SharedFile[] = []
  for (const each of list(value)) {
    const file = readFile(each, belongs)
    if (typeof file === "string") return damaged(file)
    if (file === null) names.push((each as { path: string }).path)
    else files.push(file)
  }
  return clashes(files) ? damaged("two files have the same name") : ok(files)
}

/** The page's own files: of a folder, its pages and what they load; nothing because it came along. */
function readOwn(value: unknown, shape: ShareShape, out: LeftOut): Result<SharedFile[]> {
  if (shape === "design") return readGroup(value, (path) => DESIGN_FILE.test(path), out)
  if (shape !== "folder") return readGroup(value, mayGo, out)
  const read = readGroup(value, mayGo, out)
  if (!read.ok) return read
  const { files, left, computed, pages } = loadedFiles(read.data)
  Object.assign(out.pages, pages)
  out.names.push(...left)
  out.computed.push(...computed)
  return clashes(files) ? damaged("two files have the same name") : ok(files)
}

export type Groups = Pick<Bundle, (typeof FILE_GROUPS)[number]>

/** Every file of a bundle, checked against its digest and the rule for what goes with a page. */
export function readGroups(
  wire: Wire,
  shape: ShareShape,
): Result<{ groups: Groups; leftOut: LeftOut }> {
  const count = FILE_GROUPS.reduce((sum, group) => sum + list(wire[group]).length, 0)
  if (count > SHARE_FILES_MAX)
    return shareRefused("too_large", `This page holds more than ${SHARE_FILES_MAX} files.`)
  const leftOut: LeftOut = { names: [], computed: [], pages: {} }
  const groups: Groups = { files: [], canvases: [], documents: [], designs: [] }
  for (const group of FILE_GROUPS) {
    const read =
      group === "files"
        ? readOwn(wire.files, shape, leftOut)
        : readGroup(wire[group], BELONGS[group], leftOut)
    if (!read.ok) return read
    groups[group] = read.data
  }
  return ok({ groups, leftOut })
}
