// Variations, notes and open comments that came with a page, put beside it here. A comment becomes a
// note next to the page it is about: words to look at, not a comment of this person.

import { randomUUID } from "node:crypto"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { validateLayout } from "../artifact/canvas-layout.ts"
import type { SavedCanvas, SavedVariation } from "../artifact/canvas-steps.ts"
import { canvasPath } from "../artifact/canvas-store.ts"
import type { CanvasLayout, CanvasLink, Placement } from "../artifact/canvas-types.ts"
import type { ArtifactHome } from "../artifact/store.ts"
import { artifactAnchor, safeArtifactPath, sourceRevision } from "../artifact/workspace.ts"
import { type SharedFile, textOf } from "./bundle.ts"
import { isWire, list, type Wire } from "./bundle-files.ts"
import { placeWords } from "./comments.ts"
import { savedCanvas } from "./gather-canvas.ts"
import { damaged } from "./refusal.ts"
import type { SharedComment } from "./types.ts"
import { oneLine } from "./words.ts"

const VARIATIONS_MAX = 60
const NOTE_MAX = 1200
/** An id is repeated in commands, so it is never a sentence. */
const ID = /^[\w-]{1,90}$/
const MAIN: Placement = {
  id: "main",
  name: "Design",
  page: "Explore",
  source: "original",
  x: 0,
  y: 0,
  width: 1280,
  height: 800,
  theme: "light",
  followsTheme: true,
}

export type OpenedCanvas = { layout: CanvasLayout; variations: SavedVariation[] }

const text = (wire: Wire, name: string, max: number) => {
  const value = wire[name]
  const line = typeof value === "string" ? oneLine(value.slice(0, max * 4), max) : ""
  return line === "" ? {} : { [name]: line }
}

function readFrame(value: unknown): Placement[] {
  if (!isWire(value) || typeof value.id !== "string" || !ID.test(value.id)) return []
  const { x, y, width, height } = value as Record<string, number>
  const image = typeof value.image === "string" ? { image: value.image } : {}
  return [
    {
      id: value.id,
      ...text(value, "source", 90),
      ...text(value, "page", 90),
      ...text(value, "name", 90),
      ...text(value, "section", 160),
      ...text(value, "state", 40),
      ...text(value, "group", 90),
      ...text(value, "reference", 90),
      ...text(value, "note", NOTE_MAX),
      ...{ x, y, width, height, ...image },
      theme: value.theme === "dark" ? "dark" : "light",
      ...(value.followsTheme === true ? { followsTheme: true } : {}),
    } as Placement,
  ]
}

const readLink = (value: unknown): CanvasLink[] => {
  if (!isWire(value)) return []
  const { frame, element, target } = value
  return [frame, element, target].every((each) => typeof each === "string" && each.length <= 300)
    ? [{ frame, element, target } as CanvasLink]
    : []
}

function readVariation(value: unknown): SavedVariation[] {
  if (!isWire(value)) return []
  const { id, html, basedOn } = value
  if (typeof id !== "string" || !ID.test(id)) return []
  if (typeof html !== "string" || !/<html\b/i.test(html)) return []
  const revision = sourceRevision(html)
  return [{ id, html, revision, basedOn: typeof basedOn === "string" ? basedOn : revision }]
}

/** The canvas a file of the bundle holds, or a refusal: views may only show what came with them. */
export function readCanvas(file: SharedFile): Result<OpenedCanvas> {
  try {
    const wire = JSON.parse(textOf(file)) as Wire
    const variations = list(wire.variations).slice(0, VARIATIONS_MAX).flatMap(readVariation)
    const sources = new Set(["original", "note", ...variations.map(({ id }) => id)])
    const { frames, links, pages } = isWire(wire.layout) ? wire.layout : {}
    const layout: CanvasLayout = {
      frames: list(frames)
        .flatMap(readFrame)
        .filter((frame) => sources.has(frame.source)),
      links: list(links).flatMap(readLink),
      pages: list(pages).filter(
        (page): page is string => typeof page === "string" && page.length <= 90,
      ),
    }
    validateLayout(layout)
    return ok({ layout, variations })
  } catch {
    return damaged("its variations cannot be read")
  }
}

const noteOf = (comment: SharedComment): string =>
  oneLine([placeWords(comment), comment.remark].filter(Boolean).join(": "), NOTE_MAX)

/** Notes stand in a column left of everything else. */
function commentNotes(
  comments: readonly SharedComment[],
  frames: readonly Placement[],
): Placement[] {
  const left = Math.min(0, ...frames.map((frame) => frame.x)) - 436
  // A comment that is still open comes with every version: its note is there already.
  const here = new Set(frames.map((frame) => frame.note))
  const notes = comments.map(noteOf).filter((note) => !here.has(note))
  return notes.map((note, index) => ({
    id: randomUUID(),
    name: "Comment that came along",
    page: "Explore",
    source: "note",
    theme: "light",
    x: left,
    y: index * 300,
    width: 380,
    height: 260,
    note,
  }))
}

/** The variations and views that are not here yet, beside the ones that are. */
function merged(here: OpenedCanvas | null, came: OpenedCanvas | null): OpenedCanvas {
  const base = here ??
    came ?? { layout: { frames: [MAIN], links: [], pages: ["Explore"] }, variations: [] }
  if (here === null || came === null) return base
  const known = new Set(here.variations.map(({ revision }) => revision))
  const fresh = came.variations.filter(({ revision }) => !known.has(revision))
  const renamed = new Map(fresh.map(({ id }) => [id, randomUUID()]))
  const notes = new Set(here.layout.frames.map((frame) => frame.note))
  const frames = came.layout.frames.flatMap((frame): Placement[] => {
    const source = renamed.get(frame.source)
    const isNew = source !== undefined || (frame.source === "note" && !notes.has(frame.note))
    return isNew ? [{ ...frame, id: randomUUID(), source: source ?? "note" }] : []
  })
  return {
    layout: {
      frames: [...here.layout.frames, ...frames],
      links: here.layout.links,
      pages: [...new Set([...here.layout.pages, ...frames.map((frame) => frame.page)])],
    },
    variations: [
      ...here.variations,
      ...fresh.map((variation) => ({
        ...variation,
        id: renamed.get(variation.id) ?? variation.id,
      })),
    ],
  }
}

/** A canvas as it will stand beside its page, and as it is now. */
export type NextCanvas = { path: string; text: string; before: string | null }

/** What came, beside what is there: the person's own variations and notes stay. Nothing is written. */
export async function nextCanvas(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { canvas, comments }: { canvas: OpenedCanvas | null; comments: readonly SharedComment[] },
): Promise<NextCanvas> {
  const path = canvasPath(home, file)
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  const here = await savedCanvas(ctx, home, file)
  const { layout, variations } = merged(here, canvas)
  const next: CanvasLayout = {
    ...layout,
    pages: layout.pages.includes("Explore") ? layout.pages : ["Explore", ...layout.pages],
    frames: [...layout.frames, ...commentNotes(comments, layout.frames)],
  }
  validateLayout(next)
  const saved: SavedCanvas = {
    ...(here ?? { version: 1, past: [], future: [] }),
    revision: randomUUID(),
    layout: next,
    variations,
  }
  return {
    path,
    text: JSON.stringify(saved),
    before: here === null ? null : JSON.stringify(here),
  }
}
