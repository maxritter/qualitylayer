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
  /** The page as it was when Edit was opened, for each window that edits it; the last one used is last. */
  opened?: Opened[]
}

/** One time of editing: what stood there before it, and the version it wrote last. */
export type Opened = {
  session: string
  revision: string
  steps: CanvasSteps
  hand?: SavedCanvas["hand"]
  last: string
  /** Somebody else wrote on the page in between: its state before is not only this person's to bring back. */
  shared?: true
}

const KEPT = 60
/** As many windows may edit one page at once and still take their own changes back. */
const OPENED_KEPT = 4
const layoutStep = (): CanvasStep => ({ on: "layout" })

function stepsOf(saved: SavedCanvas): CanvasSteps {
  return saved.steps ?? { done: saved.past.map(layoutStep), undone: saved.future.map(layoutStep) }
}

/** A new change: the last one done, with nothing left to redo. */
export function recordStep(saved: SavedCanvas, step: CanvasStep) {
  saved.steps = { done: [...stepsOf(saved).done, step].slice(-KEPT), undone: [] }
}

export const openedOf = ({ opened }: SavedCanvas): Opened[] => (Array.isArray(opened) ? opened : [])

/** Before a change of the page itself. Says whether a time of editing begins with it, and which are let go. */
export function noteOpened(saved: SavedCanvas, session: string, from: string, to: string) {
  const all = openedOf(saved)
  const { hand } = saved
  const known = all.find((each) => each.session === session)
  const own: Opened = known ?? {
    ...{ session, revision: from, steps: stepsOf(saved), last: from },
    ...(hand ? { hand } : {}),
  }
  const shared = own.shared || own.last !== from
  const next: Opened = { ...own, last: to, ...(shared ? { shared: true } : {}) }
  const list = [...all.filter((each) => each !== known), next]
  saved.opened = list.slice(-OPENED_KEPT)
  return {
    begins: known === undefined,
    gone: list.slice(0, -OPENED_KEPT).map((each) => each.session),
  }
}

/** Whether Cancel may bring the page back: not where it is not only that time's own, nor where that is forgotten. */
export function openedAt(saved: SavedCanvas, session: string, now: string) {
  const opened = openedOf(saved).find((each) => each.session === session)
  if (opened === undefined) return "gone"
  return opened.shared || opened.last !== now ? "changed" : opened
}

/** The page's changes are remembered as they were then; those of the layout and the variations stay. */
export function forgetSinceOpened(saved: SavedCanvas, opened: Opened) {
  const now = stepsOf(saved)
  const others = (steps: readonly CanvasStep[]) => steps.filter(({ on }) => on !== "original")
  const same = (side: keyof CanvasSteps) =>
    JSON.stringify(others(now[side])) === JSON.stringify(others(opened.steps[side]))
  const side = (which: keyof CanvasSteps) => [
    ...opened.steps[which].filter(({ on }) => on === "original"),
    ...others(now[which]),
  ]
  saved.steps =
    same("done") && same("undone") ? opened.steps : { done: side("done"), undone: side("undone") }
  saved.hand = opened.hand
  saved.opened = openedOf(saved).filter((each) => each !== opened)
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
