// Everything one page is made of, chosen piece by piece: nothing is copied because it lies in the
// same folder. What a reader sees and what QualityLayer opens again are gathered from the same files.

import { readFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { artifactMeta, DESIGN_ENTRY, LASTING_CONFIG } from "../artifact/format.ts"
import type { LastingRead } from "../artifact/lasting.ts"
import { gatherArtifactSource } from "../artifact/lasting-gather.ts"
import { type ArtifactFile, type ArtifactHome, commentsHolder } from "../artifact/store.ts"
import type { ExportPage } from "../export/types.ts"
import { readComments } from "../gate/comments.ts"
import { type Bundle, type SharedFile, textFile, textOf } from "./bundle.ts"
import { type Cleaner, cleanerFor } from "./clean.ts"
import { openComments } from "./comments.ts"
import { gatherCanvas, type SharedCanvas } from "./gather-canvas.ts"
import { isTextFile, sharedPath } from "./paths.ts"
import type { ShareContents } from "./types.ts"

/** One HTML file shows at most this many pages behind its tabs. */
const PAGES_SHOWN = 16

export type Gathered = Omit<Bundle, "lineage" | "sharedAt"> & {
  /** What a reader sees; none for a document, which is drawn when the page is made. */
  readable: ExportPage[]
  /** Pages of a large folder that only QualityLayer shows. */
  hidden: number
}

export type SharedArtifact = {
  home: ArtifactHome
  entry: ArtifactFile
  lasting?: LastingRead
}

/** Its files are an application's own source: only the page they draw leaves, never the source. */
const isAppSource = ({ lasting }: SharedArtifact): boolean => lasting?.config.source !== undefined

async function pageText(path: string, folder: boolean): Promise<string> {
  if (!folder) return withoutNotice(await readFile(path, "utf8"))
  const packed = await packFolderPage(dirname(path), basename(path))
  if (!packed.ok) throw new Error(packed.error.message)
  return packed.data.html
}

async function readablePages({ entry }: SharedArtifact, clean: Cleaner): Promise<ExportPage[]> {
  const { folder } = entry
  const paths = folder
    ? folder.pages.slice(0, PAGES_SHOWN).map((page) => join(folder.dir, page))
    : [entry.path]
  const pages: ExportPage[] = []
  for (const path of paths) {
    const html = clean(await pageText(path, folder !== undefined))
    const { title, width } = artifactMeta(html, entry.name)
    pages.push({ title, html, width: width ?? 1280, file: basename(path) })
  }
  return pages
}

type Source = Pick<Gathered, "shape" | "entry" | "files" | "omitted">

/** A folder's own files: the kinds a page is made of, as the folder holds them. */
async function folderSource(dir: string, clean: Cleaner): Promise<Result<Source>> {
  const source = await gatherArtifactSource(dir)
  if (!source.ok) return source
  const names = source.data.files.map(({ rel }) => rel)
  const files: SharedFile[] = []
  for (const path of names.filter(sharedPath)) {
    const bytes = await readFile(join(dir, path))
    files.push(
      isTextFile(path)
        ? textFile(path, clean(withoutNotice(bytes.toString("utf8"))))
        : { path, bytes: new Uint8Array(bytes) },
    )
  }
  const left = names.length - files.length
  return ok({
    shape: "folder",
    entry: source.data.entry,
    files,
    omitted: left === 0 ? [] : [`${left} ${left === 1 ? "file" : "files"} no page is made of`],
  })
}

const singleSource = (html: string, name = "index.html"): Source => ({
  shape: "page",
  entry: name,
  files: [textFile(name, html)],
  omitted: [],
})

async function artifactSource(
  artifact: SharedArtifact,
  readable: ExportPage[],
  clean: Cleaner,
): Promise<Result<Source>> {
  const { folder } = artifact.entry
  const [shown] = readable
  if (folder && !isAppSource(artifact)) return folderSource(folder.dir, clean)
  const own = singleSource(shown?.html ?? "")
  return ok(isAppSource(artifact) ? { ...own, omitted: ["the application's source"] } : own)
}

/** The variations and notes beside each page; one that cannot be read is named and left out. */
async function canvasesOf(
  ctx: Ctx,
  { home, entry }: SharedArtifact,
  clean: Cleaner,
): Promise<{ canvases: SharedFile[]; omitted: string[] }> {
  const files = entry.folder
    ? entry.folder.pages.map((page) => `${dirname(entry.file)}/${page}`)
    : [entry.file]
  const canvases: SharedFile[] = []
  const omitted: string[] = []
  for (const file of files) {
    const canvas = await gatherCanvas(ctx, home, file, clean).catch(() => {
      omitted.push(`the variations of ${basename(file)}`)
      return null
    })
    if (canvas === null) continue
    canvases.push(entry.folder ? canvas : { ...canvas, path: "index.html.json" })
  }
  return { canvases, omitted }
}

/** A structured design, in the Library or opened from a share: there a drawn page stands beside its files. */
async function holdsDesign(entry: ArtifactFile): Promise<boolean> {
  if (basename(entry.path) === DESIGN_ENTRY) return true
  if (!entry.folder) return false
  const config = await readFile(join(entry.folder.dir, LASTING_CONFIG), "utf8").catch(() => "{}")
  try {
    return (JSON.parse(config) as { kind?: unknown }).kind === "design"
  } catch {
    return false
  }
}

/** An artifact with its source, variations, notes and open comments. */
export async function gatherArtifact(
  ctx: Ctx,
  artifact: SharedArtifact,
  roots: readonly string[],
): Promise<Result<Gathered>> {
  const { home, entry, lasting } = artifact
  if (await holdsDesign(entry)) {
    const { gatherDesign } = await import("./gather-design.ts")
    return gatherDesign(ctx, artifact, roots)
  }
  const clean = cleanerFor(ctx, roots)
  const readable = await readablePages(artifact, clean)
  const source = await artifactSource(artifact, readable, clean)
  if (!source.ok) return source
  const canvas = await canvasesOf(ctx, artifact, clean)
  const meta = artifactMeta(readable[0]?.html ?? "", entry.name)
  const docs = new Set(
    entry.folder
      ? entry.folder.pages.map((page) => `${dirname(entry.file)}/${page}`)
      : [entry.file],
  )
  return ok({
    kind: "artifact",
    title: clean(lasting?.config.title ?? meta.title),
    purpose: clean(lasting?.config.purpose ?? meta.purpose),
    ...source.data,
    omitted: [...source.data.omitted, ...canvas.omitted],
    canvases: canvas.canvases,
    documents: [],
    designs: [],
    comments: openComments(await readComments(ctx, commentsHolder(ctx, home)), docs, clean),
    readable,
    hidden: Math.max(0, (entry.folder?.pages.length ?? 1) - readable.length),
  })
}

function countCanvas(file: SharedFile): { variations: number; notes: number } {
  const { layout, variations } = JSON.parse(textOf(file)) as SharedCanvas
  return {
    variations: variations.length,
    notes: layout.frames.filter((frame) => frame.source === "note").length,
  }
}

/** The same in numbers, for the card and the preview. */
export function contentsOf(
  bundle: Pick<Bundle, "files" | "canvases" | "designs" | "comments">,
  pages: string[],
): ShareContents {
  const counted = bundle.canvases.map(countCanvas)
  return {
    pages,
    files: bundle.files.filter(({ path }) => path !== LASTING_CONFIG).length,
    designs: bundle.designs.map(({ path }) => path),
    variations: counted.reduce((sum, each) => sum + each.variations, 0),
    notes: counted.reduce((sum, each) => sum + each.notes, 0),
    comments: bundle.comments.length,
  }
}
