import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Comment, isArtifactDoc } from "../gate/comments.ts"
import { reservedPages } from "../stop/stops.ts"
import {
  type Artifact,
  type ArtifactMeta,
  type ArtifactPageInfo,
  artifactMeta,
  type DraftOn,
  draftOnFrom,
  folderArtifactOf,
  LASTING_CONFIG,
  LASTING_CONFIG_MAX_BYTES,
  metaContent,
  parseDraftOn,
  STORED_LASTING_CONFIG,
  titleOfName,
} from "./format.ts"
import { type ArtifactFile, type ArtifactHome, artifactsInPlan, shownIn } from "./store.ts"
import { artifactFiles, folderStats } from "./store-files.ts"

/** What an artifact's file says, read again only when the file changed. */
const known = new Map<
  string,
  { mtime: number; size: number; meta: ArtifactMeta; draftMeta: string | null }
>()
const KNOWN_KEPT = 400

type ReadArtifactResult = {
  meta: ArtifactMeta
  updated: number
  size: number
  draftMeta: string | null
}

/** A show-me page without a title of its own is titled by its question. */
function showMeMeta(entry: ArtifactFile, meta: ArtifactMeta): ArtifactMeta {
  if (!entry.showMe) return meta
  const untitled =
    meta.title === "" || meta.title === titleOfName(entry.name) || meta.title === entry.name
  return untitled
    ? { ...meta, title: `Show me: ${entry.name.slice("show-me-".length).replaceAll("-", " ")}` }
    : meta
}

async function readArtifact(ctx: Ctx, entry: ArtifactFile): Promise<ReadArtifactResult | null> {
  const stat = ctx.fs.stat !== undefined ? await ctx.fs.stat(entry.path) : null
  if (stat === null && ctx.fs.stat !== undefined) return null
  const hit = known.get(entry.path)
  if (stat !== null && hit !== undefined && hit.mtime === stat.mtimeMs && hit.size === stat.size)
    return {
      meta: hit.meta,
      updated: stat.mtimeMs,
      size: stat.size,
      draftMeta: hit.draftMeta,
    }
  let html: string
  try {
    html = await ctx.fs.readFile(entry.path)
  } catch {
    return null
  }
  const meta = showMeMeta(entry, artifactMeta(html, entry.name))
  const draftMeta = metaContent(html, "ql:draft-on")
  if (stat !== null) {
    if (known.size >= KNOWN_KEPT) known.delete(known.keys().next().value as string)
    known.set(entry.path, { mtime: stat.mtimeMs, size: stat.size, meta, draftMeta })
  }
  return { meta, updated: stat?.mtimeMs ?? 0, size: stat?.size ?? html.length, draftMeta }
}

/** What a folder draft's `artifact.json` says it was copied from; null for a folder that says nothing. */
async function folderDraftOn(ctx: Ctx, dir: string): Promise<DraftOn | null> {
  const path = join(
    dir,
    (await ctx.fs.exists(join(dir, LASTING_CONFIG))) ? LASTING_CONFIG : STORED_LASTING_CONFIG,
  )
  try {
    const seen = await ctx.fs.stat?.(path)
    if (seen === null || (seen !== undefined && seen.size > LASTING_CONFIG_MAX_BYTES)) return null
    const raw = JSON.parse(await ctx.fs.readFile(path)) as { draftOn?: unknown }
    return draftOnFrom(raw.draftOn)
  } catch {
    return null
  }
}

export type ListOptions = {
  /** Every comment of the home (the task's store, or the project's artifacts folder). */
  comments: Comment[]
  /** The Plan's text, for "Shown in the Plan". */
  plan?: string
  /**
   * The thumbnail's key for an artifact's file as it is now, or null while there is none. A folder
   * artifact asks once per page (`page` is its file name), with the folder's newest change and size:
   * a page is drawn from everything it packs.
   */
  thumb?: (entry: ArtifactFile, updated: number, size: number, page?: string) => string | null
}

function countOpenComments(comments: Comment[]): {
  open: Map<string, number>
  openIn: Map<string, number>
} {
  const open = new Map<string, number>()
  // A comment on any page of a folder artifact counts for the artifact.
  const openIn = new Map<string, number>()
  for (const c of comments) {
    if (!isArtifactDoc(c.doc) || c.resolved !== undefined) continue
    open.set(c.doc, (open.get(c.doc) ?? 0) + 1)
    const named = folderArtifactOf(c.doc)
    if (named !== null) {
      const key = `${named.root}/${named.name}`
      openIn.set(key, (openIn.get(key) ?? 0) + 1)
    }
  }
  return { open, openIn }
}

async function readFolderPages(
  ctx: Ctx,
  entry: ArtifactFile & { folder: NonNullable<ArtifactFile["folder"]> },
  read: ReadArtifactResult,
  stats: { updated: number; size: number },
  thumb: ListOptions["thumb"],
): Promise<ArtifactPageInfo[]> {
  const parent = entry.file.slice(0, entry.file.lastIndexOf("/"))
  const pages: ArtifactPageInfo[] = []
  for (const name of entry.folder.pages) {
    const file = `${parent}/${name}`
    const page =
      file === entry.file
        ? read
        : await readArtifact(ctx, { ...entry, file, path: join(entry.folder.dir, name) })
    pages.push({
      file,
      page: name,
      title: page?.meta.title ?? titleOfName(name),
      thumb: thumb?.(entry, stats.updated, stats.size, name) ?? null,
      ...(page?.meta.group ? { group: page.meta.group } : {}),
      ...(page?.meta.group && page.meta.groupFolded ? { groupFolded: true as const } : {}),
    })
  }
  return pages
}

async function buildArtifactItem(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  options: ListOptions,
  context: {
    shownInPlan: Set<string>
    open: Map<string, number>
    openIn: Map<string, number>
  },
): Promise<Artifact | null> {
  const read = await readArtifact(ctx, entry)
  if (read === null) return null
  let { updated, size } = read
  let pages: ArtifactPageInfo[] | undefined
  let revision: string | undefined
  let comments = context.open.get(entry.file) ?? 0
  if (entry.folder !== undefined) {
    const together = await folderStats(ctx, entry.folder.dir)
    if (together !== null) {
      updated = Math.max(updated, together.mtimeMs)
      size = together.size
      revision = together.revision
    }
    const parent = entry.file.slice(0, entry.file.lastIndexOf("/"))
    comments = context.openIn.get(parent) ?? 0
    pages = await readFolderPages(
      ctx,
      { ...entry, folder: entry.folder },
      read,
      { updated, size },
      options.thumb,
    )
  }
  // What a draft was copied from: its folder's artifact.json, or a single page's meta tag.
  const fromMeta = read.draftMeta === null ? null : parseDraftOn(read.draftMeta)
  const draftOn = entry.folder !== undefined ? await folderDraftOn(ctx, entry.folder.dir) : fromMeta
  return {
    file: entry.file,
    name: entry.name,
    scope: home.scope,
    ...read.meta,
    ...(draftOn !== null ? { draftOn } : {}),
    updated,
    ...(revision === undefined ? {} : { revision }),
    ...(entry.showMe ? { showMe: true as const } : {}),
    thumb:
      pages !== undefined
        ? (pages[0]?.thumb ?? null)
        : (options.thumb?.(entry, updated, size) ?? null),
    comments,
    ...(pages !== undefined ? { pages } : {}),
    ...(shownIn(context.shownInPlan, entry) ? { inPlan: true as const } : {}),
  }
}

/** A home's artifacts, newest first, with what the App shows of each. */
export async function listArtifacts(
  ctx: Ctx,
  home: ArtifactHome,
  options: ListOptions,
): Promise<Artifact[]> {
  const shownInPlan = artifactsInPlan(options.plan ?? "")
  const { open, openIn } = countOpenComments(options.comments)
  const artifacts: Artifact[] = []
  const reserved = home.scope === "task" ? await reservedPages(ctx, home) : new Set<string>()
  for (const entry of await artifactFiles(ctx, home)) {
    if (reserved.has(entry.name)) continue
    const item = await buildArtifactItem(ctx, home, entry, options, { shownInPlan, open, openIn })
    if (item !== null) artifacts.push(item)
  }
  return artifacts.sort((a, b) => b.updated - a.updated || a.name.localeCompare(b.name))
}
