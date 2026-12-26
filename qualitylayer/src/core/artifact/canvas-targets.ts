import type { CanvasTarget } from "./canvas-assignment-types.ts"
import type { CanvasDocument } from "./canvas-types.ts"

type Frame = CanvasDocument["frames"][number]
type Screen = CanvasDocument["screens"][number]

export const stale = () =>
  Error(
    "The canvas changed since you read it. Read it again with artifact canvas <name> --json and use its revisions; if the selected view itself changed, ask the person to select it again.",
  )
export const outside = () =>
  Error(
    "This request does not cover that view. Fork a variation of a view it covers and edit that, or ask the person to select the view on the canvas and send the request from there.",
  )

/** A frame that shows the design or a variation, not a note or a picture. */
export const showsDesign = (frame: Frame) => frame.note === undefined && frame.image === undefined

export function canvasSourceRevision(doc: CanvasDocument, source: string) {
  return source === "original"
    ? doc.sourceRevision
    : doc.variations.find((variation) => variation.id === source)?.revision
}

const showsScreen = (frame: Frame, screen: Screen) =>
  (!frame.section || screen.id === frame.section) &&
  (!frame.state || screen.state === frame.state || screen.state === undefined)

export function targetIsCurrent(doc: CanvasDocument, target: CanvasTarget) {
  const frame = doc.frames.find(({ id }) => id === target.frame)
  if (!frame || !showsDesign(frame) || frame.source !== target.source) return false
  if (canvasSourceRevision(doc, target.source) !== target.sourceRevision) return false
  if (target.element === undefined) return true
  const screens =
    target.source === "original"
      ? doc.screens
      : doc.variations.find(({ id }) => id === target.source)?.screens
  return (
    screens?.some(
      (screen) =>
        showsScreen(frame, screen) && screen.elements.some(({ id }) => id === target.element),
    ) === true
  )
}
