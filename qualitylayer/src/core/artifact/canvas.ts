// What a canvas can do: every operation of the App and of an assigned agent on the page's views, its
// variations and its own text. The workspace on disk is canvas-store.ts; the page's file is
// canvas-original.ts.

import { randomUUID } from "node:crypto"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { arrange, line, placement, validateLayout } from "./canvas-layout.ts"
import { requireEditable, restoreOriginal, writeOriginal } from "./canvas-original.ts"
import { changeCanvasStyle, changeCanvasText } from "./canvas-source.ts"
import {
  type Direction,
  moveStep,
  nextStep,
  recordStep,
  type SavedCanvas,
  type SavedVariation,
} from "./canvas-steps.ts"
import { type OpenCanvas, savedCopy, snapshot, withCanvas, writeCanvas } from "./canvas-store.ts"
import type { CanvasDocument } from "./canvas-types.ts"
import { packFork, revise } from "./canvas-variation.ts"
import { folderArtifactOf } from "./format.ts"
import type { ArtifactHome } from "./store.ts"
import { type ArtifactSource, sourceRevision } from "./workspace.ts"
import { keptText } from "./workspace-history.ts"

export { variationFile } from "./canvas-store.ts"

type Operation = Record<string, unknown>
/** The page after the operation: another one than before only when the original was written. */
type Done = Result<ArtifactSource>

function literalValue(text: unknown) {
  if (typeof text !== "string" || text.length > 500 || !text.trim() || text.includes("\0"))
    throw Error("Choose literal text up to 500 characters.")
  return text
}

function checkedSource({ saved, source }: OpenCanvas, id: unknown, expected: unknown) {
  const f = placement(saved.layout, id)
  const current = f.source === "original" ? source : saved.variations.find((v) => v.id === f.source)
  if (!current || expected !== current.revision)
    throw Error("The design changed. Reopen it before editing.")
  return current
}

const isVariation = (at: ArtifactSource | SavedVariation): at is SavedVariation => "basedOn" in at

/* ── The layout ─────────────────────────────────────────────── */

function stepLayout(saved: SavedCanvas, direction: Direction) {
  moveStep(saved, direction, (step) => step.on === "layout")
  const [from, to] = direction === "undo" ? [saved.past, saved.future] : [saved.future, saved.past]
  const previous = from.pop()
  if (!previous) throw Error("There are no more layout changes in that direction.")
  to.push(saved.layout)
  saved.layout = previous
}

/** A copy of the view's page as it is; its id for the frame that shows it. */
function forkOf(canvas: OpenCanvas, op: Operation): string {
  const current = checkedSource(canvas, op.from, op.sourceRevision)
  const id = randomUUID()
  canvas.saved.variations.push({
    id,
    html: current.html,
    revision: current.revision,
    basedOn: current.revision,
  })
  return id
}

function changeLayout(canvas: OpenCanvas, op: Operation) {
  const { saved } = canvas
  saved.past.push(structuredClone(saved.layout))
  saved.past = saved.past.slice(-30)
  saved.future = []
  recordStep(saved, { on: "layout" })
  arrange(saved.layout, op, op.kind === "fork" ? forkOf(canvas, op) : undefined)
}

const LAYOUT_MOVED = "The layout changed. Reopen the canvas to see the latest views."

function layoutChange(canvas: OpenCanvas, op: Operation) {
  const { saved } = canvas
  if (op.expected !== saved.revision) throw Error(LAYOUT_MOVED)
  if (op.kind === "undo" || op.kind === "redo") stepLayout(saved, op.kind)
  else changeLayout(canvas, op)
  validateLayout(saved.layout)
  const layouts = [saved.layout, ...saved.past, ...saved.future]
  const refs = new Set(layouts.flatMap((l) => l.frames.map((f) => f.source)))
  saved.variations = saved.variations.filter((v) => refs.has(v.id))
  saved.revision = randomUUID()
}

/* ── The operations ─────────────────────────────────────────── */

async function finishFork(canvas: OpenCanvas, from: unknown) {
  const folder = folderArtifactOf(canvas.file)
  if (folder && placement(canvas.saved.layout, from).source === "original")
    await packFork(canvas, folder.page)
}

async function kept(canvas: OpenCanvas): Promise<Done> {
  await writeCanvas(canvas)
  return ok(canvas.source)
}

/** The person's Undo or Redo: reverse the last change, whether it was the layout or a text. */
async function stepLast(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const direction = op.kind === "undoLast" ? "undo" : "redo"
  const { saved, source } = canvas
  if (op.expected !== saved.revision) throw Error(LAYOUT_MOVED)
  const step = nextStep(saved, source.revision, direction)
  if (!step) throw Error(`There is nothing to ${direction}.`)
  if (step.on === "layout") {
    layoutChange(canvas, { ...op, kind: direction })
    return kept(canvas)
  }
  moveStep(saved, direction, (each) => each === step)
  if (step.on === "original") return restoreOriginal(canvas, step, direction)
  const variation = saved.variations.find((v) => v.id === step.id)
  if (variation) revise(variation, `${direction}Edit`)
  return kept(canvas)
}

async function adopt(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const { saved, source } = canvas
  const chosen = checkedSource(canvas, op.frame, op.sourceRevision)
  if (!isVariation(chosen)) throw Error("This view is the page already. Choose a variation.")
  if (chosen.revision === source.revision) throw Error("The page is this version already.")
  recordStep(saved, { on: "original", from: source.revision, to: chosen.revision })
  return writeOriginal(canvas, chosen.html)
}

/** The text an edit was made on, when the design moved on meanwhile. */
async function earlierText(
  canvas: OpenCanvas,
  current: ArtifactSource | SavedVariation,
  revision: string,
) {
  if (revision === current.revision) return current.html
  if (!isVariation(current)) return keptText(canvas.ctx, canvas.home, canvas.file, revision)
  return [...(current.previous ?? []), ...(current.next ?? [])].find(
    (html) => sourceRevision(html) === revision,
  )
}

async function recover(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const frame = placement(canvas.saved.layout, op.frame)
  const current = checkedSource(canvas, frame.id, op.sourceRevision)
  const revision = line(op.revision)
  const base = await earlierText(canvas, current, revision)
  if (!base)
    throw Error("The earlier revision is unavailable. Copy your text and choose a new target.")
  const html = changeCanvasText(base, line(op.element), literalValue(op.text))
  layoutChange(canvas, { ...op, kind: "fork", from: frame.id })
  const fork = canvas.saved.variations.at(-1)
  if (!fork) throw Error("Could not save your variation.")
  fork.basedOn = revision
  fork.html = base
  revise(fork, "edit", html)
  await finishFork(canvas, op.frame)
  return kept(canvas)
}

async function stepVariation(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const current = checkedSource(canvas, op.frame, op.sourceRevision)
  if (!isVariation(current)) throw Error("Use Source and history to restore the original.")
  const direction = op.kind === "undoEdit" ? "undo" : "redo"
  moveStep(canvas.saved, direction, (step) => step.on === "variation" && step.id === current.id)
  revise(current, op.kind)
  return kept(canvas)
}

async function takeCopy(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const current = checkedSource(canvas, op.frame, op.sourceRevision)
  if (!isVariation(current))
    throw Error("This view is the page itself: edit its source file, then artifact show it.")
  const html = await savedCopy(canvas.ctx, canvas.home, current)
  recordStep(canvas.saved, { on: "variation", id: current.id })
  revise(current, op.kind, html)
  return kept(canvas)
}

async function changeElement(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const current = checkedSource(canvas, op.frame, op.sourceRevision)
  const html =
    op.kind === "style"
      ? changeCanvasStyle(current.html, line(op.element), line(op.property), line(op.value))
      : changeCanvasText(current.html, line(op.element), literalValue(op.text))
  if (isVariation(current)) {
    recordStep(canvas.saved, { on: "variation", id: current.id })
    revise(current, op.kind, html)
    return kept(canvas)
  }
  const { source, saved } = canvas
  recordStep(saved, { on: "original", from: source.revision, to: sourceRevision(html) })
  return writeOriginal(canvas, html)
}

async function fork(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const { layout } = canvas.saved
  layoutChange(canvas, op)
  if (op.reference !== undefined) {
    const reference = placement(layout, op.reference)
    const created = layout.frames.at(-1)
    if (!created || !reference.image || !reference.note)
      throw Error("Choose an existing reference image.")
    created.reference = reference.id
  }
  await finishFork(canvas, op.from)
  return kept(canvas)
}

async function relayout(canvas: OpenCanvas, op: Operation): Promise<Done> {
  const { ctx, home, file, saved } = canvas
  if (op.kind === "link" && placement(saved.layout, op.frame).source === "original")
    await requireEditable(ctx, home, file)
  layoutChange(canvas, op)
  return kept(canvas)
}

const OPERATIONS = new Map<unknown, (canvas: OpenCanvas, op: Operation) => Promise<Done>>([
  ["undoLast", stepLast],
  ["redoLast", stepLast],
  ["adopt", adopt],
  ["recover", recover],
  ["undoEdit", stepVariation],
  ["redoEdit", stepVariation],
  ["save", takeCopy],
  ["edit", changeElement],
  ["style", changeElement],
  ["fork", fork],
])

export type CanvasAuthorization = (input: {
  canvas: CanvasDocument
  operation: Record<string, unknown>
}) => Promise<undefined | ((saved: CanvasDocument) => void)>

function operationOf(action: unknown): Operation {
  if (!action || typeof action !== "object" || Array.isArray(action))
    throw Error("Select a canvas action.")
  return action as Operation
}

export async function runCanvas(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  action?: unknown,
  authorize?: CanvasAuthorization,
): Promise<Result<CanvasDocument>> {
  const at = { ctx, home, file }
  if (action === undefined)
    return withCanvas(at, false, async ({ saved, source }) => ok(snapshot(saved, source)))
  return withCanvas(at, true, async (canvas) => {
    const op = operationOf(action)
    const finish = await authorize?.({
      canvas: snapshot(canvas.saved, canvas.source),
      operation: op,
    })
    const done = await (OPERATIONS.get(op.kind) ?? relayout)(canvas, op)
    if (!done.ok) return done
    const doc = snapshot(canvas.saved, done.data)
    finish?.(doc)
    return ok(doc)
  })
}
