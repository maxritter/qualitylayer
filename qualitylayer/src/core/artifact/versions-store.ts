// An artifact's history belongs to its id, not to its file name. One index says which id a file has; the
// versions lie in a folder of that id and are only added to. A rename, a deletion or a join writes the
// index and moves no version.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  ARTIFACT_SOURCE_MAX_BYTES,
  ARTIFACT_VERSION_INDEX_MAX_BYTES,
  ARTIFACT_VERSIONS_KEPT,
} from "../home-caps.ts"
import { withoutDetails } from "./format-head.ts"
import type { ArtifactAttribution } from "./revision-attribution.ts"
import { type ArtifactHome, artifactPath, commentsHolder } from "./store.ts"
import { boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"

export type ArtifactVersion = {
  version: number
  id: string
  revision: string
  at: number
  title: string
  /** What the agent said it changed, in one line. */
  note?: string
  recordedBy?: ArtifactAttribution
  /** The person made it in the App. */
  byYou?: true
  /** A page of a folder that was kept without the files beside it: it is drawn with today's. */
  bare?: true
}
export type Kept = ArtifactVersion & {
  /** What the page shows, and what it shows with its folder's files: the same again is no new version. */
  look: string
  whole?: string
  /** The time of editing that made it: what follows in it is still the same version. */
  edit?: string
  /** The text "Use this version" wrote over, for its Undo. */
  over?: string
}
/** A version where it lies; `version` counts the joined histories before its own. */
export type Row = Kept & { of: string; own: number }

/** A history in front of another one, as long as it was when they were joined. */
export type Link = {
  id: string
  file: string
  upTo: number
  last: number
  /** Which join it came with: Undo takes back the newest. */
  joined: number
  /** It was joined to the older artifact before, and stays with that one. */
  inner?: true
}
type Names = Record<string, string>
export type Index = {
  /** What earlier releases kept is in it. */
  ready?: true
  files: Names
  /** Single pages that were deleted for good: their names still find their versions. */
  gone: Names
  /** By receipt in Recently deleted: where the files wait, and the names they had. */
  deleted: Record<string, { payload: string; files: Names; gone: Names }>
  facts: Record<string, { start?: string; after?: string; links?: Link[] }>
}

const ID = /^[0-9a-f]{32}$/
export const newId = () => randomUUID().replaceAll("-", "")
export const look = (html: string) => sourceRevision(withoutDetails(html))
/** The same page, with the same styles and pictures. */
export const sameLook = (a: Kept, b: Kept) =>
  a.whole && b.whole ? a.whole === b.whole : a.look === b.look

const versionsRoot = (ctx: Ctx, home: ArtifactHome) =>
  join(commentsHolder(ctx, home).runtimeDir, "versions")
const indexPath = (ctx: Ctx, home: ArtifactHome) => join(versionsRoot(ctx, home), "index.json")

const unread = (path: string, cause: unknown) =>
  new Error(
    `The versions of this artifact cannot be read, so nothing was changed. Check ${path}: ${cause instanceof Error ? cause.message : cause}`,
    { cause },
  )

const isFile = async (ctx: Ctx, path: string) => (await ctx.fs.lstat?.(path))?.kind === "file"

/** A folder's names; none where it is not there yet. */
async function namesIn(ctx: Ctx, dir: string): Promise<string[]> {
  await safeArtifactPath(ctx, ctx.home, dir)
  return (await ctx.fs.lstat?.(dir)) ? ctx.fs.readdir(dir) : []
}

const isMap = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export async function readIndex(ctx: Ctx, home: ArtifactHome): Promise<Index> {
  const path = indexPath(ctx, home)
  try {
    await safeArtifactPath(ctx, ctx.home, path)
    if (await ctx.fs.lstat?.(path)) {
      const text = await boundedRead(ctx, path, ARTIFACT_VERSION_INDEX_MAX_BYTES)
      const index = JSON.parse(text) as Index
      if (![index.files, index.gone, index.deleted, index.facts].every(isMap))
        throw new Error("It is not an index of versions.")
      return index
    }
    if ((await namesIn(ctx, versionsRoot(ctx, home))).some((name) => ID.test(name)))
      throw new Error("It is missing.")
  } catch (cause) {
    throw unread(path, cause)
  }
  return { files: {}, gone: {}, deleted: {}, facts: {} }
}

export async function writeIndex(ctx: Ctx, home: ArtifactHome, index: Index) {
  await ctx.fs.mkdir(versionsRoot(ctx, home))
  await ctx.fs.atomicWrite(indexPath(ctx, home), `${JSON.stringify(index)}\n`)
}

/** The id behind a name. A page that is there and was never kept does not take over a deleted one's. */
export async function idOf(ctx: Ctx, home: ArtifactHome, index: Index, file: string) {
  const old = index.gone[file]
  if (index.files[file] || !old) return index.files[file]
  const path = artifactPath(home, file)
  return path && !(await ctx.fs.exists(path)) ? old : undefined
}

/* ── The versions of one id ─────────────────────────────────── */

type Kind = "json" | "html" | "page.html"
const META = /^(\d{4,})\.json$/
const entry = (version: number, kind: Kind) => `${String(version).padStart(4, "0")}.${kind}`
const numbersIn = (names: readonly string[]) =>
  names.flatMap((name) => META.exec(name)?.[1] ?? []).map(Number)
const at = (ctx: Ctx, home: ArtifactHome, { of, own }: { of: string; own: number }, kind: Kind) =>
  join(versionsRoot(ctx, home), of, entry(own, kind))

async function readRow(ctx: Ctx, home: ArtifactHome, of: string, own: number): Promise<Row> {
  const path = at(ctx, home, { of, own }, "json")
  if (!(await isFile(ctx, path))) throw new Error("It is not a file.")
  const row = JSON.parse(await boundedRead(ctx, path, 64 * 1024)) as Kept
  if (row.version !== own || ![row.revision, row.look].every((each) => typeof each === "string"))
    throw new Error("It is not a version.")
  for (const kind of ["html", ...(row.whole ? ["page.html"] : [])] as Kind[])
    if (!(await isFile(ctx, at(ctx, home, { of, own }, kind))))
      throw new Error(`${entry(own, kind)} is missing or not a file.`)
  return { ...row, of, own }
}

/**
 * One id's versions, the oldest first. A change reads them all or stops (`strict`); a list shows what it
 * can. Numbers run without a gap; a text without its facts is a write that never finished.
 */
export async function ownRows(ctx: Ctx, home: ArtifactHome, of: string, strict = true) {
  const dir = join(versionsRoot(ctx, home), of)
  const rows: Row[] = []
  for (const own of numbersIn(await namesIn(ctx, dir)).sort((a, b) => a - b))
    try {
      const before = rows.at(-1)?.own
      if (strict && before !== undefined && own !== before + 1)
        throw new Error("The version before it is missing.")
      rows.push(await readRow(ctx, home, of, own))
    } catch (cause) {
      if (strict) throw unread(join(dir, entry(own, "json")), cause)
    }
  return rows
}

/** The joined histories and then its own, numbered from 1. */
export async function allRows(
  ctx: Ctx,
  home: ArtifactHome,
  index: Index,
  id: string | undefined,
  strict = true,
) {
  if (!id) return []
  const rows: Row[] = []
  let before = 0
  for (const { id: of, upTo } of [...(index.facts[id]?.links ?? []), { id, upTo: Infinity }]) {
    for (const row of await ownRows(ctx, home, of, strict))
      if (row.own <= upTo) rows.push({ ...row, version: before + row.own })
    before += upTo
  }
  return rows
}

/** The newest number, read from names alone. */
export async function newestOf(ctx: Ctx, home: ArtifactHome, { facts }: Index, id: string) {
  const own = numbersIn(await namesIn(ctx, join(versionsRoot(ctx, home), id)))
  const before = (facts[id]?.links ?? []).map(({ upTo }) => upTo)
  return Math.max(0, ...own) + before.reduce((sum, each) => sum + each, 0)
}

/** A version's text, or the page with what it loads: exactly what was kept, or an error. */
export async function textOf(ctx: Ctx, home: ArtifactHome, row: Row, kind: "html" | "page.html") {
  const path = at(ctx, home, row, kind)
  await safeArtifactPath(ctx, ctx.home, path)
  const text = await boundedRead(ctx, path, ARTIFACT_SOURCE_MAX_BYTES * 2)
  const same = kind === "html" ? sourceRevision(text) === row.revision : look(text) === row.whole
  if (!same) throw new Error(`Version ${row.version} is not what was kept: ${path} changed.`)
  return text
}

/** The facts are written last: until then there is no such version. */
export async function writeRow(ctx: Ctx, home: ArtifactHome, row: Row, html: string, page = "") {
  const { of, own, ...facts } = row
  await safeArtifactPath(ctx, ctx.home, at(ctx, home, row, "json"))
  await ctx.fs.mkdir(join(versionsRoot(ctx, home), of))
  await ctx.fs.atomicWrite(at(ctx, home, row, "html"), html)
  if (page) await ctx.fs.atomicWrite(at(ctx, home, row, "page.html"), page)
  const text = `${JSON.stringify({ ...facts, version: own })}\n`
  await ctx.fs.atomicWrite(at(ctx, home, row, "json"), text)
}

export async function dropRow(ctx: Ctx, home: ArtifactHome, row: Row) {
  for (const kind of ["json", "html", "page.html"] as const)
    await ctx.fs.remove(at(ctx, home, row, kind))
}

/** Past the cap the oldest go, one by one from the front. */
export async function trimRows(ctx: Ctx, home: ArtifactHome, rows: readonly Row[]) {
  for (const row of rows.slice(0, -ARTIFACT_VERSIONS_KEPT)) await dropRow(ctx, home, row)
}

/** The file a version's picture is drawn from: the page with what it loads, where it has that. */
export async function versionPicture(ctx: Ctx, home: ArtifactHome, row: Row) {
  const path = at(ctx, home, row, row.whole ? "page.html" : "html")
  return { path, size: (await ctx.fs.stat?.(path))?.size ?? 0 }
}
