// Editing a page on the page itself: one text or its look at a time, written into the source, undone and
// redone in order, and remembered until the page's agent was told. The canvas keeps the order of changes,
// so a variation taken as the page and a text typed on it undo in one line.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { noteEditTold } from "../gate/edit-told.ts"
import { keptText, restoreOriginal, writeOriginal } from "./canvas-original.ts"
import {
  type CanvasStep,
  type Direction,
  moveStep,
  nextStep,
  recordStep,
  type SavedCanvas,
} from "./canvas-steps.ts"
import { type OpenCanvas, withCanvas, writeCanvas } from "./canvas-store.ts"
import { type PageChange, pageChanges } from "./page-changes.ts"
import { pageLock, stopPageAt } from "./page-lock.ts"
import { changePageStyle, changePageText, inlineRuns } from "./page-text.ts"
import { type PageUnit, pageUnits } from "./page-units.ts"
import type { PageStyle } from "./source-style.ts"
import type { ArtifactHome } from "./store.ts"
import { type ArtifactSource, sourceRevision } from "./workspace.ts"

export type PageEditState = {
  /** The source's revision the texts below are of. */
  revision: string
  /** Why the page cannot be changed; null when it can. */
  locked: string | null
  units: PageUnit[]
  canUndo: boolean
  canRedo: boolean
  /** What the person changed and the page's agent has not heard of. */
  changes: PageChange[]
}

type Step = Extract<CanvasStep, { on: "original" }>
type At = { ctx: Ctx; home: ArtifactHome; file: string }

/** The newest change of the page itself; a layout or a variation has its own Undo on the canvas. */
function pageStep({ saved }: OpenCanvas, revision: string, direction: Direction): Step | null {
  const steps = saved.steps?.[direction === "undo" ? "done" : "undone"] ?? []
  const own = { ...saved, steps: { done: [], undone: [], ...only(steps, direction) } }
  const step = nextStep(own, revision, direction)
  return step?.on === "original" ? step : null
}
const only = (steps: readonly CanvasStep[], direction: Direction) => ({
  [direction === "undo" ? "done" : "undone"]: steps.filter((step) => step.on === "original"),
})

/** The version before a piece is the version after the last one when nobody else wrote in between. */
function noteHand(saved: SavedCanvas, from: string, to: string) {
  const pieces = saved.hand ?? []
  const last = pieces.at(-1)
  const next =
    last?.to === from
      ? [...pieces.slice(0, -1), { from: last.from, to }]
      : [...pieces, { from, to }]
  saved.hand = next.filter((piece) => piece.from !== piece.to).slice(-20)
}

async function changesOf(canvas: OpenCanvas, source: ArtifactSource): Promise<PageChange[]> {
  const { ctx, home, file, saved } = canvas
  const textOf = async (revision: string) =>
    revision === source.revision ? source.html : keptText(ctx, home, file, revision)
  const changes: PageChange[] = []
  for (const { from, to } of saved.hand ?? []) {
    const [before, after] = [await textOf(from), await textOf(to)]
    if (before !== undefined && after !== undefined) changes.push(...pageChanges(before, after))
  }
  return changes
}

async function stateOf(canvas: OpenCanvas, source: ArtifactSource): Promise<PageEditState> {
  const { ctx, home, file } = canvas
  const { revision, html } = source
  return {
    revision,
    locked: await pageLock(ctx, home, file),
    units: pageUnits(html).map(({ unit }) => unit),
    canUndo: pageStep(canvas, revision, "undo") !== null,
    canRedo: pageStep(canvas, revision, "redo") !== null,
    changes: await changesOf(canvas, source),
  }
}

async function write(canvas: OpenCanvas, html: string): Promise<Result<ArtifactSource>> {
  const { source, saved } = canvas
  const to = sourceRevision(html)
  if (to === source.revision) return ok(source)
  recordStep(saved, { on: "original", from: source.revision, to })
  noteHand(saved, source.revision, to)
  return writeOriginal(canvas, html)
}

async function step(canvas: OpenCanvas, direction: Direction): Promise<Result<ArtifactSource>> {
  const { saved, source } = canvas
  const found = pageStep(canvas, source.revision, direction)
  if (found === null) throw Error(`There is nothing to ${direction}.`)
  moveStep(saved, direction, (each) => each === found)
  noteHand(saved, source.revision, direction === "undo" ? found.from : found.to)
  return restoreOriginal(canvas, found, direction)
}

const words = (value: unknown): string => {
  if (typeof value !== "string") throw Error("Choose a text on the page.")
  return value
}

function changed(canvas: OpenCanvas, op: Record<string, unknown>): string | null {
  const at = { unit: words(op.unit), was: words(op.was) }
  const { html } = canvas.source
  if (op.kind === "text") return changePageText(html, { ...at, runs: inlineRuns(op.runs) })
  if (op.kind !== "style") return null
  const [property, value] = [words(op.property) as PageStyle, words(op.value)]
  return changePageStyle(html, { ...at, property, value })
}

/** Its agent heard of the changes up to this version; later ones stay to be told. */
async function told(canvas: OpenCanvas, revision: unknown): Promise<Result<ArtifactSource>> {
  if (canvas.source.revision === revision && canvas.saved.hand !== undefined) {
    const { ctx, home, file } = canvas
    canvas.saved.hand = undefined
    await writeCanvas(canvas)
    const at = await stopPageAt(ctx, home, file)
    if (at?.stop.surface === "plan") await noteEditTold(ctx, at.task, file)
  }
  return ok(canvas.source)
}

function run(canvas: OpenCanvas, op: Record<string, unknown>): Promise<Result<ArtifactSource>> {
  if (op.kind === "undo" || op.kind === "redo") return step(canvas, op.kind)
  if (op.kind === "told") return told(canvas, op.revision)
  const html = changed(canvas, op)
  if (html === null) throw Error("Choose a text on the page.")
  return write(canvas, html)
}

export const readPageEdit = (at: At): Promise<Result<PageEditState>> =>
  withCanvas(at, false, async (canvas) => ok(await stateOf(canvas, canvas.source)))

export function applyPageEdit(at: At, op: Record<string, unknown>): Promise<Result<PageEditState>> {
  return withCanvas(at, true, async (canvas) => {
    const done = await run(canvas, op)
    return done.ok ? ok(await stateOf(canvas, done.data)) : done
  })
}

/**
 * The person changed the page another way: saved its source, restored a version, took a variation. The
 * agent hears of it with the rest; `step` puts it into the order of changes, so Undo can take it back,
 * where the canvas did not already.
 */
export async function noteHandSave(
  at: At,
  { from, to }: { from: string; to: string },
  step: boolean,
): Promise<void> {
  if (from === to || from === "0") return
  await withCanvas(at, true, async (canvas) => {
    if (step) recordStep(canvas.saved, { on: "original", from, to })
    noteHand(canvas.saved, from, to)
    await writeCanvas(canvas)
    return ok(undefined)
  })
}
