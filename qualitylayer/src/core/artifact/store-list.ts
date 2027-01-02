import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Comment, isArtifactDoc } from "../gate/comments.ts"
import { reservedPages } from "../stop/stops.ts"
import {
  type Artifact,
  type ArtifactPageInfo,
  folderArtifactOf,
  parseDraftOn,
  titleOfName,
} from "./format.ts"
import { type ArtifactFile, type ArtifactHome, artifactsInPlan, shownIn } from "./store.ts"
import { artifactFiles, folderStats } from "./store-files.ts"
import { folderSays, keptAs, type ReadArtifactResult, readArtifact } from "./store-read.ts"
import { versionReader } from "./versions.ts"

export type ListOptions = {
  /** Every comment of the home (the task's store, or the project's artifacts folder). */
  comments: Comment[]
  /** Also the pages of the task's steps, which the App shows as the step and not as an artifact. */
  stepPages?: boolean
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
    if (c.artifactResponse && !c.artifactResponse.reopened) continue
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
    versionOf: Awaited<ReturnType<typeof versionReader>>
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
  const { draftOn, kept } =
    entry.folder === undefined
      ? { draftOn: fromMeta, kept: null }
      : await folderSays(ctx, entry.folder.dir)
  return {
    file: entry.file,
    name: entry.name,
    scope: home.scope,
    ...read.meta,
    ...(kept === null ? {} : { title: keptAs(entry, read.meta, kept) }),
    ...(draftOn !== null ? { draftOn } : {}),
    updated,
    ...(revision === undefined ? {} : { revision }),
    ...(entry.showMe ? { showMe: true as const } : {}),
    thumb:
      pages !== undefined
        ? (pages[0]?.thumb ?? null)
        : (options.thumb?.(entry, updated, size) ?? null),
    comments,
    ...(await context.versionOf(entry.file)),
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
  const context = { shownInPlan, open, openIn, versionOf: await versionReader(ctx, home) }
  const artifacts: Artifact[] = []
  const reserved =
    home.scope === "task" && !options.stepPages ? await reservedPages(ctx, home) : new Set<string>()
  for (const entry of await artifactFiles(ctx, home)) {
    if (reserved.has(entry.name)) continue
    const item = await buildArtifactItem(ctx, home, entry, options, context)
    if (item !== null) artifacts.push(item)
  }
  return artifacts.sort((a, b) => b.updated - a.updated || a.name.localeCompare(b.name))
}
