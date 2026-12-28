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
import { onForeignPage } from "./foreign.ts"
import { gatherCanvas, type SharedCanvas } from "./gather-canvas.ts"
import { computedWords } from "./loaded-files.ts"
import { underNewNames } from "./named-files.ts"
import { isTextFile, travelName } from "./paths.ts"
import type { ShareContents } from "./types.ts"

/** One HTML file shows at most this many pages behind its tabs. */
const PAGES_SHOWN = 16

export type Gathered = Omit<Bundle, "lineage" | "sharedAt"> & {
  /** What a reader sees; none for a document, which is drawn when the page is made. */
  readable: ExportPage[]
  /** Pages of a large folder that only QualityLayer shows. */
  hidden: number
  /** Files of its folder that stay here, by name. The reader is told how many, never which. */
  stays?: string[]
  /** What pages are called where they go, by their names here; the drawn pages keep those. */
  pages?: Record<string, string>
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

type Source = Pick<Gathered, "shape" | "entry" | "files" | "omitted" | "stays" | "pages">

/** Of a file whose name alone keeps it here the name is all there is to know. */
async function folderFile(dir: string, path: string, clean: Cleaner): Promise<SharedFile> {
  if (travelName(path) === null) return { path, bytes: new Uint8Array() }
  const bytes = await readFile(join(dir, path))
  return isTextFile(path)
    ? textFile(path, clean(withoutNotice(bytes.toString("utf8"))))
    : { path, bytes: new Uint8Array(bytes) }
}

/** A folder's own files that are the page: its pages and what they load. */
async function folderSource(dir: string, clean: Cleaner): Promise<Result<Source>> {
  const source = await gatherArtifactSource(dir)
  if (!source.ok) return source
  const all: SharedFile[] = []
  for (const { rel } of source.data.files) all.push(await folderFile(dir, rel, clean))
  const loaded = await onForeignPage("files", all)
  if (!loaded.ok) return loaded
  const { files, left: stays, computed, pages } = loaded.data
  const left = stays.length
  return ok({
    shape: "folder",
    entry: pages[source.data.entry] ?? source.data.entry,
    files,
    pages,
    omitted: [
      ...(left === 0 ? [] : [`${left} ${left === 1 ? "file" : "files"} the page does not load`]),
      ...computedWords(computed),
    ],
    ...(left === 0 ? {} : { stays: [...stays, ...computedWords(computed)] }),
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
  const own = singleSource(shown?.html ?? "")
  if (folder && !isAppSource(artifact)) {
    const source = await folderSource(folder.dir, clean)
    // A first page under a name not every system can store goes as one page that needs nothing else.
    if (source.ok && !source.data.files.some(({ path }) => path === source.data.entry))
      return ok({ ...own, omitted: ["the folder's own files, for the name of its first page"] })
    return source
  }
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

/** The canvases of the pages that go; of a folder that goes as one page, that page's. */
function standing(canvases: SharedFile[], { shape, files }: Source, shown?: string): SharedFile[] {
  if (shape !== "page")
    return canvases.filter(({ path }) => files.some((file) => `${file.path}.json` === path))
  return canvases
    .filter(({ path }) => path === "index.html.json" || path === `${shown}.json`)
    .slice(0, 1)
    .map((canvas) => ({ ...canvas, path: "index.html.json" }))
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
  const canvas = underNewNames(await canvasesOf(ctx, artifact, clean), source.data.pages ?? {})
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
    canvases: standing(canvas.canvases, source.data, readable[0]?.file),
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
