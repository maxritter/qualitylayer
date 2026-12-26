// Which version of its source a view shows: the page's own, or its variation's.

import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"

const variationRevision = (doc: CanvasDocument, frame: Placement) =>
  doc.variations.find((v) => v.id === frame.source)?.revision

/** The version a view shows; a note, which has none, goes with the page. */
export const viewRevision = (doc: CanvasDocument, frame: Placement): string =>
  variationRevision(doc, frame) ?? doc.sourceRevision

/** The version of a view's source, or undefined when that variation is gone. */
export const sourceRevision = (doc: CanvasDocument, frame: Placement): string | undefined =>
  frame.source === "original" ? doc.sourceRevision : variationRevision(doc, frame)
