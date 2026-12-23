// The views and elements a request to the agent carries from the canvas.

import type { CanvasRequest } from "../../../core/artifact/canvas-authority.ts"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"

type Targets = CanvasRequest["targets"]

/** The targets with one more; one that is already there stays once. */
export function withTarget(targets: Targets, target: Targets[number]): Targets {
  return targets.some((item) => item.frame === target.frame && item.element === target.element)
    ? targets
    : [...targets, target]
}

/** The request for these targets, or null when a view has changed since it was added. */
export function canvasRequest(
  doc: CanvasDocument,
  included: Targets,
  revision: (frame: Placement) => string,
  address: Pick<CanvasRequest, "scope" | "owner" | "file">,
): CanvasRequest | null {
  const current = included.every((item) =>
    doc.frames.some(
      (frame) =>
        frame.id === item.frame &&
        frame.source === item.source &&
        revision(frame) === item.sourceRevision,
    ),
  )
  if (!current) return null
  const references = included
    .filter((item) => item.source === "note")
    .map(({ frame, label }) => ({ frame, label }))
  return {
    ...address,
    layoutRevision: doc.revision,
    targets: included.filter((item) => item.source !== "note"),
    ...(references.length ? { references } : {}),
  }
}
