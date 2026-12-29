// A canvas on disk: `.ql-canvas-<file>.json` beside the page, and a copy of a variation an agent edits.
// Everything that changes one runs here, under the artifact folder's own lock.

import { dirname, join } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import { validateLayout } from "./canvas-layout.ts"
import { canvasIndex } from "./canvas-source.ts"
import { nextStep, type SavedCanvas, type SavedVariation } from "./canvas-steps.ts"
import type { CanvasDocument } from "./canvas-types.ts"
import { LASTING_FIXED } from "./lasting-home.ts"
import { type ArtifactHome, artifactFolder } from "./store.ts"
import {
  type ArtifactSource,
  artifactAnchor,
  boundedRead,
  failure,
  readArtifactSource,
  safeArtifactPath,
  sourceRevision,
} from "./workspace.ts"
import { workspaceFolder } from "./workspace-adopt.ts"

export const CANVAS_MAX = 16 * 1024 * 1024

/** The canvas file of an artifact's page, named by the page's own address. */
export const canvasPath = (home: ArtifactHome, file: string): string =>
  join(artifactFolder(home), `.ql-canvas-${sourceRevision(file)}.json`)

export type CanvasPlace = { ctx: Ctx; home: ArtifactHome; file: string; path: string }
/** One canvas read for one operation: the page as it is, the workspace, and its revisions before it. */
export type OpenCanvas = CanvasPlace & {
  source: ArtifactSource
  saved: SavedCanvas
  before: Map<string, string>
}

function fresh({ meta }: ArtifactSource): SavedCanvas {
  return {
    version: 1,
    revision: "0",
    past: [],
    future: [],
    variations: [],
    layout: {
      pages: ["Explore"],
      links: [],
      frames: [
        {
          id: "main",
          name: meta.title.slice(0, 90) || "Design",
          page: "Explore",
          source: "original",
          x: 0,
          y: 0,
          width: meta.width ?? 1280,
          height: 800,
          theme: "light",
          followsTheme: true,
        },
      ],
    },
  }
}

const isCanvas = (saved: SavedCanvas): boolean =>
  saved?.version === 1 && [saved.variations, saved.past, saved.future].every(Array.isArray)

async function load(ctx: Ctx, path: string, source: ArtifactSource): Promise<SavedCanvas> {
  if (!(await ctx.fs.exists(path))) return fresh(source)
  if (!ctx.fs.readRegularFile) throw Error("Cannot verify workspace data.")
  const bytes = await ctx.fs.readRegularFile(path, CANVAS_MAX)
  const saved = JSON.parse(new TextDecoder().decode(bytes)) as SavedCanvas
  if (!isCanvas(saved)) throw Error("This workspace needs a newer version of QualityLayer.")
  validateLayout(saved.layout)
  for (const v of saved.variations)
    if (typeof v.html !== "string" || sourceRevision(v.html) !== v.revision)
      throw Error("A variation changed outside this workspace. Reopen the original.")
  return saved
}

export function snapshot(s: SavedCanvas, source: ArtifactSource): CanvasDocument {
  const { version, revision, variations, layout } = s
  return {
    version,
    revision,
    ...layout,
    variations: variations.map(({ previous, next, ...v }) => ({
      ...v,
      canUndo: !!previous?.length,
      canRedo: !!next?.length,
      screens: canvasIndex(v.html).screens,
    })),
    sourceRevision: source.revision,
    screens: canvasIndex(source.html).screens,
    canUndo: nextStep(s, source.revision, "undo") !== undefined,
    canRedo: nextStep(s, source.revision, "redo") !== undefined,
  }
}

const revisionsOf = (saved: SavedCanvas) => new Map(saved.variations.map((v) => [v.id, v.revision]))

export function serialized(saved: SavedCanvas) {
  const data = JSON.stringify(saved)
  if (Buffer.byteLength(data) > CANVAS_MAX)
    throw Error("This workspace is full. Save a separate draft before adding another view.")
  return data
}

/**
 * The file an agent edits a variation in: a copy beside the canvas, in the folder Git does not see.
 * `save` takes it into the canvas; until then the canvas keeps the design it has.
 */
const variationCopy = (home: ArtifactHome, id: string) =>
  join(artifactFolder(home), ".ql-variations", `${id}.html`)

/** The path of a variation's own copy, written when it is not there yet; undefined for another source. */
export async function variationFile(
  ctx: Ctx,
  home: ArtifactHome,
  variation: { id: string; html: string } | undefined,
): Promise<string | undefined> {
  if (!variation) return undefined
  const path = variationCopy(home, variation.id)
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  if (!(await ctx.fs.exists(path))) {
    await ctx.fs.mkdir(dirname(path))
    await ctx.fs.atomicWrite(path, variation.html)
  }
  return path
}

export async function savedCopy(ctx: Ctx, home: ArtifactHome, variation: SavedVariation) {
  const path = variationCopy(home, variation.id)
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  const html = (await ctx.fs.exists(path)) ? await boundedRead(ctx, path) : variation.html
  if (html === variation.html)
    throw Error(`Nothing changed in ${path}. Edit that file, then save it again.`)
  if (!/<html\b/i.test(html)) throw Error("A variation must stay a complete HTML page.")
  return html
}

/** Write the workspace; a copy follows its variation when a text changed here, and goes with it. */
export async function writeCanvas({ ctx, home, path, before, saved }: OpenCanvas) {
  await ctx.fs.atomicWrite(path, serialized(saved))
  for (const [id, revision] of before) {
    const now = saved.variations.find((v) => v.id === id)
    const copy = variationCopy(home, id)
    if (now?.revision === revision || !(await ctx.fs.exists(copy))) continue
    await safeArtifactPath(ctx, artifactAnchor(home), copy)
    if (now) await ctx.fs.atomicWrite(copy, now.html)
    else await ctx.fs.remove(copy)
  }
}

async function opened<T>(
  at: CanvasPlace,
  work: (canvas: OpenCanvas) => Promise<Result<T>>,
): Promise<Result<T>> {
  const { ctx, home, file, path } = at
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  const read = await readArtifactSource(ctx, home, file)
  if (!read.ok) return read
  const saved = await load(ctx, path, read.data)
  return work({ ...at, source: read.data, saved, before: revisionsOf(saved) })
}

/** Read a page's canvas and do one thing with it; `writes`: nobody else touches the folder meanwhile. */
export async function withCanvas<T>(
  at: Omit<CanvasPlace, "path">,
  writes: boolean,
  work: (canvas: OpenCanvas) => Promise<Result<T>>,
): Promise<Result<T>> {
  const { ctx, home, file } = at
  try {
    const folder = artifactFolder(home)
    const place = { ...at, path: canvasPath(home, file) }
    if (!writes) return await opened(place, work)
    if (home.scope === "project" && home.lasting?.fixed) throw Error(LASTING_FIXED)
    await safeArtifactPath(ctx, artifactAnchor(home), place.path)
    await workspaceFolder(ctx, home)
    const lock = join(folder, ".workspace-lock")
    await safeArtifactPath(ctx, artifactAnchor(home), lock)
    return await ctx.fs.withLock(lock, () => opened(place, work))
  } catch (cause) {
    return failure(cause)
  }
}
