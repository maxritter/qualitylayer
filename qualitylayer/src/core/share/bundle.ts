// What the data block of a shared page holds: the page's own source, what belongs to it and where
// this version stands. `write` packs it; `readBundle` takes nothing on trust.

import { VERSION } from "../version.ts"
import { packBlock } from "./block.ts"
import { sha256 } from "./digest.ts"
import type { Lineage, SharedComment, ShareKind, ShareShape } from "./types.ts"

/** The format this QualityLayer writes and the newest it reads. New fields need no new number. */
export const BUNDLE_VERSION = 1

/** What the text of a plan or of a result is called in a bundle. */
export const PLAN_TEXT = "plan.md"
export const RESULT_TEXT = "result.md"

export type SharedFile = { path: string; bytes: Uint8Array }

export type Bundle = {
  kind: ShareKind
  shape: ShareShape
  title: string
  purpose: string
  /** The page a folder opens with. */
  entry: string
  /** What a plan is for. */
  type?: "feature" | "bugfix"
  sharedAt: number
  lineage: Lineage
  files: SharedFile[]
  /** The variations and notes of a page, by the page's name. */
  canvases: SharedFile[]
  /** A plan's text, `plan.md`. */
  documents: SharedFile[]
  /** The designs a plan names, one page each. */
  designs: SharedFile[]
  comments: SharedComment[]
  omitted: string[]
}

/** The groups of files a bundle has, in the order they are written. */
export const FILE_GROUPS = ["files", "canvases", "documents", "designs"] as const

export { sha256 }

export const textFile = (path: string, text: string): SharedFile => ({
  path,
  bytes: new TextEncoder().encode(text),
})

export const textOf = (file: SharedFile): string => new TextDecoder().decode(file.bytes)

const isUtf8 = (bytes: Uint8Array): boolean =>
  Buffer.from(bytes).equals(Buffer.from(Buffer.from(bytes).toString("utf8")))

/** Text as text, so it packs well; anything else as base64. */
function wireFile({ path, bytes }: SharedFile) {
  const buffer = Buffer.from(bytes)
  const content = isUtf8(bytes)
    ? { text: buffer.toString("utf8") }
    : { base64: buffer.toString("base64") }
  return { path, bytes: bytes.length, sha256: sha256(bytes), ...content }
}

/**
 * The block for a page; null when its source is larger than a page may carry. Every field is named
 * here, so nothing a caller has beside a bundle can leave with it.
 */
export function writeBundle(bundle: Bundle): string | null {
  const { kind, shape, title, purpose, entry, type, sharedAt, lineage, comments, omitted } = bundle
  const files = Object.fromEntries(FILE_GROUPS.map((group) => [group, bundle[group].map(wireFile)]))
  return packBlock({
    v: BUNDLE_VERSION,
    app: VERSION,
    ...{ kind, shape, title, purpose, entry, type, sharedAt, lineage, comments, omitted },
    ...files,
  })
}

/**
 * What a version is known by: everything it holds and says about itself, its open comments with it,
 * never when it was shared or by whom.
 */
export function contentDigest(bundle: Omit<Bundle, "sharedAt" | "lineage" | "omitted">): string {
  const files = FILE_GROUPS.flatMap((group) =>
    bundle[group].map(({ path, bytes }) => [group, path, sha256(bytes)]),
  )
  files.sort((a, b) => a.join("\0").localeCompare(b.join("\0")))
  const { kind, shape, title, purpose, entry, type = "", comments } = bundle
  return sha256(JSON.stringify([kind, shape, title, purpose, entry, type, files, comments]))
}
