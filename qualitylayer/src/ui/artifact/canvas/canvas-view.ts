// How the canvas shows its views: in the state and theme the person was looking at in Focus, named once.

import type { CanvasElement, CanvasScreen } from "../../../core/artifact/canvas-source.ts"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"
import { stateLabel } from "../../../core/artifact/states.ts"

export type CanvasMode = "design" | "preview" | "map" | "links"

/** What Focus showed when the canvas opened: its state, the page's first one, and its theme. */
export type CanvasView = { state?: string; first?: string; theme: "light" | "dark" }

const wholePage = (frame: Placement) =>
  frame.source === "original" && !frame.section && !frame.state

/** The workspace as shown: the page's own view takes Focus's state, untouched views its theme. */
export function viewed(doc: CanvasDocument, view: CanvasView): CanvasDocument {
  const page = doc.frames.find(wholePage)
  return {
    ...doc,
    frames: doc.frames.map((frame) => ({
      ...frame,
      ...(frame.followsTheme ? { theme: view.theme } : {}),
      ...(frame === page && view.state ? { state: view.state } : {}),
    })),
  }
}

/** The view to open on: the one with the state picked in Focus, else the last one selected. */
export function openingFrame(doc: CanvasDocument, view: CanvasView, last: string): string {
  if (!view.state || view.state === view.first) return last
  const shows = (frame: Placement | undefined) =>
    frame?.source === "original" && !frame.section && frame.state === view.state
  if (shows(doc.frames.find((frame) => frame.id === last))) return last
  return doc.frames.find(shows)?.id ?? last
}

/** Whether two views show the same part of the same source. */
export function sameView(a: Placement, b: Placement, first: string | undefined): boolean {
  const state = (frame: Placement) => frame.state ?? (frame.section ? undefined : first)
  return a.source === b.source && state(a) === state(b) && (a.section || "") === (b.section || "")
}

/** The controls a view shows: those outside every state, and those in the state it is in. */
export function elementsIn(screens: readonly CanvasScreen[], frame: Placement): CanvasElement[] {
  if (frame.note) return []
  if (frame.section) return screens.filter((s) => s.id === frame.section).flatMap((s) => s.elements)
  const shown = frame.state ?? screens.find((s) => s.state)?.state
  return screens.filter((s) => !s.state || s.state === shown).flatMap((s) => s.elements)
}

const plain = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `

/** A view's name with its state or section, each said once ("Failed", never "Failed · Failed"). */
export function viewLabel(
  frame: Pick<Placement, "name" | "state" | "section">,
  text?: string,
): string {
  const detail = frame.state ? stateLabel(frame.state) : frame.section
  const name = frame.state && frame.name === frame.state ? stateLabel(frame.name) : frame.name
  const names = detail && !plain(name).includes(plain(detail)) ? [name, detail] : [name]
  return [...names, text].filter(Boolean).join(" · ")
}
