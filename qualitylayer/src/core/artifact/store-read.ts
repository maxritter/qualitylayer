// What an artifact's own files say: a page's meta tags, and a folder draft's origin.
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  type ArtifactMeta,
  artifactMeta,
  type DraftOn,
  draftOnFrom,
  LASTING_CONFIG,
  LASTING_CONFIG_MAX_BYTES,
  metaContent,
  STORED_LASTING_CONFIG,
  titleOfName,
} from "./format.ts"
import type { ArtifactFile } from "./store.ts"

/** What an artifact's file says, read again only when the file changed. */
const known = new Map<
  string,
  { mtime: number; size: number; meta: ArtifactMeta; draftMeta: string | null }
>()
const KNOWN_KEPT = 400

export type ReadArtifactResult = {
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

export async function readArtifact(
  ctx: Ctx,
  entry: ArtifactFile,
): Promise<ReadArtifactResult | null> {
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

/** A folder kept beside its next version is told from it by when that was. */
export const keptTitle = (title: string, kept: string): string => `${title}, ${kept}`

/** The title of such a folder; a page without one is titled by its name, which holds the date too. */
export const keptAs = ({ name }: ArtifactFile, { title }: ArtifactMeta, kept: string): string =>
  keptTitle(
    title === titleOfName(name)
      ? titleOfName(name.replace(/-before-\d{4}-\d\d-\d\d(?:-\d+)?$/, ""))
      : title,
    kept,
  )

export type FolderSays = { draftOn: DraftOn | null; kept: string | null }

/** What a folder draft's `artifact.json` says: what it was copied from, and whether it is an earlier version. */
export async function folderSays(ctx: Ctx, dir: string): Promise<FolderSays> {
  const nothing = { draftOn: null, kept: null }
  const path = join(
    dir,
    (await ctx.fs.exists(join(dir, LASTING_CONFIG))) ? LASTING_CONFIG : STORED_LASTING_CONFIG,
  )
  try {
    const seen = await ctx.fs.stat?.(path)
    if (seen === null || (seen !== undefined && seen.size > LASTING_CONFIG_MAX_BYTES))
      return nothing
    const raw = JSON.parse(await ctx.fs.readFile(path)) as { draftOn?: unknown; kept?: unknown }
    const kept = typeof raw.kept === "string" ? raw.kept.slice(0, 60) : null
    return { draftOn: draftOnFrom(raw.draftOn), kept }
  } catch {
    return nothing
  }
}
