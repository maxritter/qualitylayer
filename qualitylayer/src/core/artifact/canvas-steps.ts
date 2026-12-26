// What the person did last on a canvas, in one order over its layout, its variations and the
// original's text, so Undo and Redo reverse exactly that. The contents live elsewhere: layouts in the
// workspace, a variation's texts with it, the original's in the artifact's revision history.

import type { CanvasLayout, Variation } from "./canvas-types.ts"

export type SavedVariation = Variation & { previous?: string[]; next?: string[] }
export type CanvasStep =
  | { on: "layout" }
  | { on: "variation"; id: string }
  | { on: "original"; from: string; to: string }
export type CanvasSteps = { done: CanvasStep[]; undone: CanvasStep[] }
export type Direction = "undo" | "redo"

export type SavedCanvas = {
  version: 1
  revision: string
  layout: CanvasLayout
  variations: SavedVariation[]
  past: CanvasLayout[]
  future: CanvasLayout[]
  /** Absent in a workspace saved before text joined the order: its layouts are all there is. */
  steps?: CanvasSteps
  /**
   * What the person changed on the page itself and its agent has not heard of: each piece from one
   * version to another, because the agent may draw the page again in between.
   */
  hand?: { from: string; to: string }[]
}

const KEPT = 60
const layoutStep = (): CanvasStep => ({ on: "layout" })

function stepsOf(saved: SavedCanvas): CanvasSteps {
  return saved.steps ?? { done: saved.past.map(layoutStep), undone: saved.future.map(layoutStep) }
}

/** A new change: the last one done, with nothing left to redo. */
export function recordStep(saved: SavedCanvas, step: CanvasStep) {
  saved.steps = { done: [...stepsOf(saved).done, step].slice(-KEPT), undone: [] }
}

function possible(saved: SavedCanvas, original: string, step: CanvasStep, undo: boolean) {
  if (step.on === "layout") return (undo ? saved.past : saved.future).length > 0
  if (step.on === "original") return original === (undo ? step.to : step.from)
  const variation = saved.variations.find((v) => v.id === step.id)
  return ((undo ? variation?.previous : variation?.next)?.length ?? 0) > 0
}

/** The newest step this direction can still take. One whose content changed since is passed over. */
export function nextStep(
  saved: SavedCanvas,
  original: string,
  direction: Direction,
): CanvasStep | undefined {
  const undo = direction === "undo"
  return stepsOf(saved)[undo ? "done" : "undone"].findLast((step) =>
    possible(saved, original, step, undo),
  )
}

/** Move the newest step `match` accepts to the other side. */
export function moveStep(
  saved: SavedCanvas,
  direction: Direction,
  match: (step: CanvasStep) => boolean,
) {
  const steps = stepsOf(saved)
  const [from, to] =
    direction === "undo" ? (["done", "undone"] as const) : (["undone", "done"] as const)
  const at = steps[from].findLastIndex(match)
  const step = steps[from][at]
  if (!step) return
  saved.steps = { ...steps, [from]: steps[from].toSpliced(at, 1), [to]: [...steps[to], step] }
}
