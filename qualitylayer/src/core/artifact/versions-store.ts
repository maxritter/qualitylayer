// An artifact's history belongs to its id, not to its file name: one index says which id a name has, and a
// folder per id holds its history. Every text is written under a name of its own and never changed; the
// history names them and is replaced as a whole, last.

import { randomUUID } from "node:crypto"
import { link } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  ARTIFACT_SOURCE_MAX_BYTES,
  ARTIFACT_VERSION_INDEX_MAX_BYTES,
  ARTIFACT_VERSIONS_KEPT,
} from "../home-caps.ts"
import { lastingDocOf } from "./format.ts"
import { withoutDetails } from "./format-head.ts"
import type { ArtifactAttribution } from "./revision-attribution.ts"
import { type ArtifactHome, artifactPath, commentsHolder } from "./store.ts"
import { boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"

export type ArtifactVersion = {
  /** Its place in the history: a join puts others before it. `id` is what stays. */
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
export type Row = Omit<ArtifactVersion, "version"> & {
  /** What the page shows, and what it shows with its folder's files: the same again is no new version. */
  look: string
  whole?: string
  /** The files that hold its text, and the page with what it loads. */
  text: string
  page?: string
  /** The time of editing that made it: what follows in it is still the same version. */
  edit?: string
  /** The version "Use this version" wrote over, for its Undo. */
  over?: string
  /** The artifact it was copied from, and the join that did it. */
  from?: { join: string; of: string }
}
/** An older artifact in front of this one; `via`: it had been joined to that one before. */
export type Joined = { join: string; of: string; file: string; via?: true }
export type History = {
  /** How many of the oldest went past the cap: the numbers of the others stay. */
  dropped: number
  rows: Row[]
  joins: Joined[]
  /** The template it began as, and the artifact it follows from its first show on. */
  start?: string
  after?: string
}
type Names = Record<string, string>
/** What is being done to a file, written first: whoever comes next finishes it, or takes it back. */
export type Pending =
  | { do: "aside"; receipt: string }
  | { do: "move"; from: string; fromPath: string; revision: string; to?: string; toPath?: string }
  | { do: "use"; of: string; row: string; path: string; present: string; absent: string }
export type Index = {
  /** What earlier releases kept is in it. */
  ready?: true
  names: Names
  /** Single pages that were deleted for good: their names still find their versions. */
  gone: Names
  /** By receipt in Recently deleted: where the files wait, and the names they had. */
  deleted: Record<string, { payload: string; names: Names; gone: Names }>
  pending?: Pending
}

const ID = /^[0-9a-f]{32}$/
export const newId = () => randomUUID().replaceAll("-", "")
export const look = (html: string) => sourceRevision(withoutDetails(html))
export const emptyHistory = (): History => ({ dropped: 0, rows: [], joins: [] })

const versionsRoot = (ctx: Ctx, home: ArtifactHome) =>
  join(commentsHolder(ctx, home).runtimeDir, "versions")
const isMap = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isFile = async (ctx: Ctx, path: string) => (await ctx.fs.lstat?.(path))?.kind === "file"

/** A record as it was written, or an error that says where to look: nothing is guessed. */
async function readRecord<T>(ctx: Ctx, path: string, whole: (value: T) => boolean): Promise<T> {
  try {
    await safeArtifactPath(ctx, ctx.home, path)
    const value = JSON.parse(await boundedRead(ctx, path, ARTIFACT_VERSION_INDEX_MAX_BYTES)) as T
    if (!isMap(value) || !whole(value)) throw new Error("It is not what was written there.")
    return value
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : cause
    throw new Error(
      `The versions cannot be read, so nothing was changed. Check ${path}: ${why}`,
      cause instanceof Error ? { cause } : {},
    )
  }
}

/* ── Names ──────────────────────────────────────────────────── */

/**
 * The name a file has in the index. A project's drafts are each checkout's own: the one of a worktree
 * begins with the name Git knows that worktree by, which stays when its folder moves.
 */
export async function nameOf(ctx: Ctx, home: ArtifactHome, file: string): Promise<string> {
  if (home.scope === "task" || lastingDocOf(file)) return file
  const git = join(home.root, ".git")
  if (!(await isFile(ctx, git))) return file
  const [worktree, kind] = (await ctx.fs.readFile(git)).trim().split(/[/\\]/).reverse()
  return kind === "worktrees" ? `${worktree}:${file}` : file
}

export async function readIndex(ctx: Ctx, home: ArtifactHome): Promise<Index> {
  const root = versionsRoot(ctx, home)
  const path = join(root, "index.json")
  await safeArtifactPath(ctx, ctx.home, root)
  const there = (await ctx.fs.lstat?.(root)) ? await ctx.fs.readdir(root) : []
  if (!there.includes("index.json") && !there.some((name) => ID.test(name)))
    return { names: {}, gone: {}, deleted: {} }
  return readRecord<Index>(ctx, path, (index) =>
    [index.names, index.gone, index.deleted].every(isMap),
  )
}

export async function writeIndex(ctx: Ctx, home: ArtifactHome, index: Index) {
  const root = versionsRoot(ctx, home)
  await ctx.fs.mkdir(root)
  await ctx.fs.atomicWrite(join(root, "index.json"), `${JSON.stringify(index)}\n`)
}

/** The id behind a file. A page that is there and was never kept does not take over a deleted one's. */
export async function idOf(ctx: Ctx, home: ArtifactHome, index: Index, file: string) {
  const name = await nameOf(ctx, home, file)
  const old = index.gone[name]
  if (index.names[name] || !old) return index.names[name]
  const path = artifactPath(home, file)
  return path && !(await ctx.fs.exists(path)) ? old : undefined
}

/* ── One history ────────────────────────────────────────────── */

const isRow = (row: Row) =>
  isMap(row) && [row.id, row.revision, row.look, row.text].every((each) => typeof each === "string")

export const readHistory = (ctx: Ctx, home: ArtifactHome, id: string): Promise<History> =>
  readRecord<History>(
    ctx,
    join(versionsRoot(ctx, home), id, "history.json"),
    ({ rows, joins, dropped }) =>
      Array.isArray(rows) && rows.every(isRow) && Array.isArray(joins) && dropped >= 0,
  )

/** Texts no version names any more go; one that stays behind is swept by the next write. */
async function sweep(ctx: Ctx, dir: string, { rows }: History) {
  const used = new Set(["history.json", ...rows.flatMap(({ text, page }) => [text, page])])
  for (const name of await ctx.fs.readdir(dir))
    if (!used.has(name)) await ctx.fs.remove(join(dir, name))
}

export async function writeHistory(ctx: Ctx, home: ArtifactHome, id: string, history: History) {
  const dir = join(versionsRoot(ctx, home), id)
  await safeArtifactPath(ctx, ctx.home, join(dir, "history.json"))
  await ctx.fs.mkdir(dir)
  await ctx.fs.atomicWrite(join(dir, "history.json"), `${JSON.stringify(history)}\n`)
  await sweep(ctx, dir, history).catch(() => undefined)
}

/** Past the cap the oldest go. */
export function trim(history: History) {
  const over = Math.max(0, history.rows.length - ARTIFACT_VERSIONS_KEPT)
  history.rows.splice(0, over)
  history.dropped += over
}

/** Writes a version's texts under names nothing has yet. */
export async function keepTexts(
  ctx: Ctx,
  home: ArtifactHome,
  id: string,
  html: string,
  page?: string,
): Promise<Pick<Row, "text" | "page">> {
  const dir = join(versionsRoot(ctx, home), id)
  await safeArtifactPath(ctx, ctx.home, dir)
  await ctx.fs.mkdir(dir)
  const put = async (words: string) => {
    const name = `${newId()}.html`
    await ctx.fs.atomicWrite(join(dir, name), words)
    return name
  }
  return { text: await put(html), ...(page === undefined ? {} : { page: await put(page) }) }
}

/** A version's text, or the page with what it loads: exactly what was kept, or an error. */
export async function textOf(
  ctx: Ctx,
  home: ArtifactHome,
  id: string,
  row: Row,
  kind: "text" | "page" = "text",
) {
  const path = join(versionsRoot(ctx, home), id, row[kind] ?? "")
  await safeArtifactPath(ctx, ctx.home, path)
  const text = await boundedRead(ctx, path, ARTIFACT_SOURCE_MAX_BYTES * 2)
  const same = kind === "text" ? sourceRevision(text) === row.revision : look(text) === row.whole
  if (!same) throw new Error(`A version is not what was kept: ${path} changed.`)
  return text
}

/** Both texts of a version are there, as they were kept. */
export async function requireIntact(ctx: Ctx, home: ArtifactHome, id: string, row: Row) {
  await textOf(ctx, home, id, row)
  if (row.page) await textOf(ctx, home, id, row, "page")
}

/** A version's texts in another history. They never change, so both may be the same file on disk. */
export async function copyTexts(
  ctx: Ctx,
  home: ArtifactHome,
  [from, to]: [string, string],
  row: Row,
): Promise<Pick<Row, "text" | "page">> {
  const dir = join(versionsRoot(ctx, home), to)
  await ctx.fs.mkdir(dir)
  const put = async (kind: "text" | "page") => {
    const words = await textOf(ctx, home, from, row, kind)
    const name = `${newId()}.html`
    const own = join(versionsRoot(ctx, home), from, row[kind] ?? "")
    await link(own, join(dir, name)).catch(() => ctx.fs.atomicWrite(join(dir, name), words))
    return name
  }
  return { text: await put("text"), ...(row.page ? { page: await put("page") } : {}) }
}

/** The file a version's picture is drawn from: the page with what it loads, where it has that. */
export async function versionPicture(ctx: Ctx, home: ArtifactHome, id: string, row: Row) {
  const path = join(versionsRoot(ctx, home), id, row.page ?? row.text)
  const size = (await isFile(ctx, path)) ? (await ctx.fs.stat?.(path))?.size : undefined
  return size === undefined ? null : { path, size }
}
