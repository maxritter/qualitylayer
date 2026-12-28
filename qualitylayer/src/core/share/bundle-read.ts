// Reading a data block somebody else wrote. Every field is taken by name into a new value, every
// file is checked against its digest and every path against the one rule for shared files.

import { ok, type Result } from "../../ctx.ts"
import { ARTIFACT_PAGE_NAME, DESIGN_ENTRY } from "../artifact/format.ts"
import { readBlock, splitBlocks } from "./block.ts"
import {
  BUNDLE_VERSION,
  type Bundle,
  PLAN_TEXT,
  RESULT_TEXT,
  type SharedFile,
  textOf,
} from "./bundle.ts"
import { type Groups, isWire, type LeftOut, list, readGroups, type Wire } from "./bundle-files.ts"
import { readComments } from "./comments.ts"
import { SHARE_ANCESTORS_MAX, SHARE_PURPOSE_MAX, SHARE_TITLE_MAX } from "./limits.ts"
import { computedWords } from "./loaded-files.ts"
import { underNewNames } from "./named-files.ts"
import { DESIGN_FILE, isToolFile } from "./paths.ts"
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

/** Whether a page's variations can be counted and read at all. */
function readableCanvas(file: SharedFile): boolean {
  try {
    const canvas = JSON.parse(textOf(file)) as unknown
    if (!isWire(canvas) || !isWire(canvas.layout)) return false
    const { frames } = canvas.layout
    return Array.isArray(canvas.variations) && Array.isArray(frames) && frames.every(isWire)
  } catch {
    return false
  }
}

/** The files of a block, with variations that can be read. */
function readableGroups(wire: Wire, shape: ShareShape): ReturnType<typeof readGroups> {
  const read = readGroups(wire, shape)
  return read.ok && !read.data.groups.canvases.every(readableCanvas)
    ? damaged("its variations cannot be read")
    : read
}

/** What a tool looks for in a `project.json` or `package.json`. No part of a design says any of it. */
const TOOL_WORDS = ["targets", "scripts", "workspaces", "compilerOptions", "extends", "tasks"]

/** A screen may be called `project`; a file for a tool is none, wherever it lies. */
function isDesignData(file: SharedFile): boolean {
  if (!DESIGN_FILE.test(file.path)) return false
  if (!isToolFile(file.path)) return true
  try {
    const data = JSON.parse(textOf(file)) as unknown
    return isWire(data) && !TOOL_WORDS.some((word) => word in data)
  } catch {
    return false
  }
}

/** Whether the files are the ones this layout needs. */
function complete(
  { kind, shape, entry }: Pick<Bundle, "kind" | "shape" | "entry">,
  { files, documents }: Groups,
): boolean {
  if (shape === "text") return has(documents, kind === "plan" ? PLAN_TEXT : RESULT_TEXT)
  if (shape === "design") return has(files, DESIGN_ENTRY) && files.every(isDesignData)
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

const NAMED_MAX = 50

/** What stays out, by name. Ours first: what the sender says was left out can be anything, at any length. */
function omittedOf({ names, computed }: LeftOut, said: readonly string[]): string[] {
  const more = names.length - NAMED_MAX
  return [
    ...names.slice(0, NAMED_MAX).map((path) => oneLine(path, 200)),
    ...(more > 0 ? [`${more} more files`] : []),
    ...computedWords(computed.slice(0, NAMED_MAX)),
    ...said,
  ]
}

function readContent(wire: Wire): Result<Bundle> {
  const came = readIdentity(wire)
  if (typeof came === "string") return damaged(came)
  const read = readableGroups(wire, came.shape)
  if (!read.ok) return read
  const { leftOut } = read.data
  const identity = underNewNames(came, leftOut.pages)
  const groups = underNewNames(read.data.groups, leftOut.pages)
  if (!complete(identity, groups)) return damaged("its page is missing")
  const said = underNewNames(titled(wire), leftOut.pages)
  return ok({ ...said, ...identity, ...groups, omitted: omittedOf(leftOut, said.omitted) })
}

/** The checked content of a block. */
export const checkBundle = (value: unknown): Result<Bundle> =>
  isWire(value) ? (tooNew(value) ?? readContent(value)) : damaged("it is empty")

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
