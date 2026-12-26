// Reading a data block somebody else wrote. Every field is taken by name into a new value, every
// file is checked against its digest and every path against the one rule for shared files.

import { ok, type Result } from "../../ctx.ts"
import { ARTIFACT_PAGE_NAME, DESIGN_ENTRY } from "../artifact/format.ts"
import { readBlock, splitBlocks } from "./block.ts"
import { BUNDLE_VERSION, type Bundle, PLAN_TEXT, RESULT_TEXT, type SharedFile } from "./bundle.ts"
import { type Groups, isWire, list, readGroups, type Wire } from "./bundle-files.ts"
import { readComments } from "./comments.ts"
import { SHARE_ANCESTORS_MAX, SHARE_PURPOSE_MAX, SHARE_TITLE_MAX } from "./limits.ts"
import { DESIGN_FILE } from "./paths.ts"
import { damaged, shareRefused } from "./refusal.ts"
import type { Lineage, ShareKind, ShareShape } from "./types.ts"
import { oneLine } from "./words.ts"

const KINDS: readonly string[] = [
  "artifact",
  "plan",
  "verify",
  "stage",
  "review",
] satisfies ShareKind[]
const SHAPES: readonly string[] = ["page", "folder", "design", "text"] satisfies ShareShape[]
const DIGEST = /^[0-9a-f]{64}$/
const APP = /^\d{1,4}(?:\.\d{1,4}){1,3}(?:-(?:beta|rc)\.\d{1,4})?$/
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const words = (value: unknown, max: number): string =>
  typeof value === "string" ? oneLine(value.slice(0, max * 4), max) : ""

function readLineage(value: unknown): Lineage | null {
  if (!isWire(value)) return null
  const { id, revision, round } = value
  if (typeof id !== "string" || !ID.test(id)) return null
  if (typeof revision !== "string" || !DIGEST.test(revision)) return null
  if (typeof round !== "number" || !Number.isSafeInteger(round) || round < 1) return null
  const ancestors = list(value.ancestors)
    .filter((each): each is string => typeof each === "string" && DIGEST.test(each))
    .slice(0, SHARE_ANCESTORS_MAX)
  return { id, revision, ancestors, round }
}

const has = (files: readonly SharedFile[], path: string) => files.some((file) => file.path === path)

/** Whether the files are the ones this layout needs. */
function complete(
  { kind, shape, entry }: Pick<Bundle, "kind" | "shape" | "entry">,
  { files, documents }: Groups,
): boolean {
  if (shape === "text") return has(documents, kind === "plan" ? PLAN_TEXT : RESULT_TEXT)
  if (shape === "design")
    return has(files, DESIGN_ENTRY) && files.every(({ path }) => DESIGN_FILE.test(path))
  if (shape === "page" && files.length !== 1) return false
  return ARTIFACT_PAGE_NAME.test(entry) && has(files, entry)
}

function tooNew(wire: Wire): Result<never> | null {
  if (!Number.isSafeInteger(wire.v) || (wire.v as number) < 1) return damaged("it has no version")
  if ((wire.v as number) <= BUNDLE_VERSION) return null
  // Only a version number is repeated: the rest of the page is still unread.
  const app = typeof wire.app === "string" && APP.test(wire.app) ? wire.app : ""
  return shareRefused(
    "newer",
    `This page was made with a newer QualityLayer${app ? ` (${app})` : ""}. Update QualityLayer, then open it again.`,
  )
}

const titled = (
  wire: Wire,
): Pick<Bundle, "title" | "purpose" | "type" | "sharedAt" | "comments" | "omitted"> => ({
  title: words(wire.title, SHARE_TITLE_MAX) || "Shared page",
  purpose: words(wire.purpose, SHARE_PURPOSE_MAX),
  ...(wire.type === "feature" || wire.type === "bugfix" ? { type: wire.type } : {}),
  sharedAt: typeof wire.sharedAt === "number" && wire.sharedAt > 0 ? wire.sharedAt : 0,
  comments: readComments(wire.comments),
  omitted: list(wire.omitted)
    .slice(0, 20)
    .map((each) => words(each, 200))
    .filter(Boolean),
})

/** What the page is and which version, or what is wrong with it. */
function readIdentity(wire: Wire): Pick<Bundle, "kind" | "shape" | "entry" | "lineage"> | string {
  const { kind, shape, entry } = wire
  const lineage = readLineage(wire.lineage)
  if (typeof kind !== "string" || !KINDS.includes(kind)) return "its kind is unknown"
  if (typeof shape !== "string" || !SHAPES.includes(shape)) return "its layout is unknown"
  if (lineage === null) return "its version cannot be read"
  return {
    kind: kind as ShareKind,
    shape: shape as ShareShape,
    entry: typeof entry === "string" ? entry : "",
    lineage,
  }
}

/** The checked content of a block. */
export function checkBundle(value: unknown): Result<Bundle> {
  if (!isWire(value)) return damaged("it is empty")
  const newer = tooNew(value)
  if (newer) return newer
  const identity = readIdentity(value)
  if (typeof identity === "string") return damaged(identity)
  const groups = readGroups(value)
  if (!groups.ok) return groups
  return complete(identity, groups.data)
    ? ok({ ...titled(value), ...identity, ...groups.data })
    : damaged("its page is missing")
}

/** A page as it arrived: itself without the block, and what the block holds; null without one. */
export async function readBundle(
  html: string,
): Promise<Result<{ page: string; bundle: Bundle | null }>> {
  const { page, blocks } = splitBlocks(html)
  const [block] = blocks
  if (block === undefined) return ok({ page, bundle: null })
  if (blocks.length > 1) return damaged("it is there more than once")
  const read = await readBlock(block)
  if (!read.ok) return read
  const bundle = checkBundle(read.data)
  return bundle.ok ? ok({ page, bundle: bundle.data }) : bundle
}
