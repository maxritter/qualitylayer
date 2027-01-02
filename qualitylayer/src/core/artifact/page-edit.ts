// Editing a page on the page itself: one text or its look at a time, written into the source, undone and
// redone in order, and remembered until the page's agent was told. The canvas keeps the order of changes,
// so a variation taken as the page and a text typed on it undo in one line.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { noteEditTold } from "../gate/edit-told.ts"
import { readStopPage } from "../stop/page.ts"
import { restoreOriginal, writeOriginal } from "./canvas-original.ts"
import {
  type CanvasStep,
  type Direction,
  moveStep,
  nextStep,
  recordStep,
  type SavedCanvas,
} from "./canvas-steps.ts"
import { type OpenCanvas, withCanvas, writeCanvas } from "./canvas-store.ts"
import { backToOpening, beginEditing, endTold, untold } from "./page-cancel.ts"
import type { PageChange } from "./page-changes.ts"
import { pageLock, stopPageAt } from "./page-lock.ts"
import { changePageStyle, changePageText, inlineRuns } from "./page-text.ts"
import { type PageUnit, pageUnits } from "./page-units.ts"
import type { PageStyle } from "./source-style.ts"
import type { ArtifactHome } from "./store.ts"
import { keepVersion } from "./versions-keep.ts"
import { type ArtifactSource, readArtifactSource, sourceRevision } from "./workspace.ts"

export type PageEditState = {
  /** The source's revision the texts below are of. */
  revision: string
  /** After a change of a stop's page: the version it was made on, and the one that holds just it. */
  made?: { from: string; to: string }
  /** Why the page cannot be changed; null when it can. */
  locked: string | null
  units: PageUnit[]
  canUndo: boolean
  canRedo: boolean
  /** What the person changed and the page's agent has not heard of. */
  changes: PageChange[]
  /** How many of them Cancel leaves: they were not made in this window since Edit was opened. */
  before: number
  /** After a change: it put another text into the source, and was not the same as before. */
  wrote?: boolean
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

/**
 * The version before a piece is the version after the last one when nobody else wrote in between. A time
 * of editing begins its own: the text it starts from is kept with it.
 */
function noteHand(saved: SavedCanvas, from: string, to: string, begins = false) {
  const pieces = saved.hand ?? []
  const last = pieces.at(-1)
  const next =
    last?.to === from && !begins
      ? [...pieces.slice(0, -1), { from: last.from, to }]
      : [...pieces, { from, to }]
  saved.hand = next.filter((piece) => piece.from !== piece.to).slice(-20)
}

async function stateOf(
  canvas: OpenCanvas,
  source: ArtifactSource,
  session: string | null,
): Promise<PageEditState> {
  const { ctx, home, file } = canvas
  const { revision, html } = source
  return {
    revision,
    locked: await pageLock(ctx, home, file),
    units: pageUnits(html).map(({ unit }) => unit),
    canUndo: pageStep(canvas, revision, "undo") !== null,
    canRedo: pageStep(canvas, revision, "redo") !== null,
    ...(await untold(canvas, source, session)),
  }
}

/** Which window's time of editing it is: what Cancel takes back. */
const sessionOf = (name: unknown): string | null =>
  typeof name === "string" && /^[\w-]{1,64}$/.test(name) ? name : null

async function write(
  canvas: OpenCanvas,
  html: string,
  session: string | null,
): Promise<Result<ArtifactSource>> {
  const { source, saved } = canvas
  const to = sourceRevision(html)
  if (to === source.revision) return ok(source)
  const begins = await beginEditing(canvas, session, to)
  recordStep(saved, { on: "original", from: source.revision, to })
  noteHand(saved, source.revision, to, begins)
  return writeOriginal(canvas, html, false)
}

async function step(
  canvas: OpenCanvas,
  direction: Direction,
  session: string | null,
): Promise<Result<ArtifactSource>> {
  const { saved, source } = canvas
  const found = pageStep(canvas, source.revision, direction)
  if (found === null) throw Error(`There is nothing to ${direction}.`)
  const to = direction === "undo" ? found.from : found.to
  const begins = await beginEditing(canvas, session, to)
  moveStep(saved, direction, (each) => each === found)
  noteHand(saved, source.revision, to, begins)
  return restoreOriginal(canvas, found, direction, false)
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
async function told(
  canvas: OpenCanvas,
  revision: unknown,
  session: string | null,
): Promise<Result<ArtifactSource>> {
  if (await endTold(canvas, revision, session)) {
    const { ctx, home, file } = canvas
    const at = await stopPageAt(ctx, home, file)
    if (at?.stop.surface === "plan") await noteEditTold(ctx, at.task, file)
  }
  return ok(canvas.source)
}

function run(canvas: OpenCanvas, op: Record<string, unknown>): Promise<Result<ArtifactSource>> {
  const session = sessionOf(op.session)
  if (op.kind === "undo" || op.kind === "redo") return step(canvas, op.kind, session)
  if (op.kind === "back") return backToOpening(canvas, session)
  if (op.kind === "told") return told(canvas, op.revision, session)
  const html = changed(canvas, op)
  if (html === null) throw Error("Choose a text on the page.")
  return write(canvas, html, session)
}

export const readPageEdit = (at: At, session?: string | null): Promise<Result<PageEditState>> =>
  withCanvas(at, false, async (canvas) =>
    ok(await stateOf(canvas, canvas.source, sessionOf(session))),
  )

/** The version of a stop's page, as the page itself names it: of a folder, all of its files. */
async function versionAt({ ctx, home, file }: At): Promise<string | undefined> {
  const at = await stopPageAt(ctx, home, file)
  return at === null ? undefined : (await readStopPage(ctx, at.task, at.stop.id))?.digest
}

/** Nobody wrote the page between the change and the look at its version. */
async function stillAt({ ctx, home, file }: At, revision: string): Promise<boolean> {
  const now = await readArtifactSource(ctx, home, file)
  return now.ok && now.data.revision === revision
}

export function applyPageEdit(at: At, op: Record<string, unknown>): Promise<Result<PageEditState>> {
  return withCanvas(at, true, async (canvas) => {
    const from = await versionAt(at)
    const done = await run(canvas, op)
    if (!done.ok) return done
    if (done.data.revision !== canvas.source.revision)
      await keepVersion({
        ...at,
        html: done.data.html,
        byYou: true,
        edit: String(op.session ?? "app"),
      })
    const to = await versionAt(at)
    const made = from && to && (await stillAt(at, done.data.revision)) ? { made: { from, to } } : {}
    const wrote = done.data.revision !== canvas.source.revision
    return ok({ ...(await stateOf(canvas, done.data, sessionOf(op.session))), wrote, ...made })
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
