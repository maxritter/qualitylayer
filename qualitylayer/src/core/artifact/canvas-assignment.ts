import type { CanvasAddress, CanvasAssignment } from "./canvas-assignment-types.ts"
import { canvasSourceRevision } from "./canvas-targets.ts"
import type { CanvasDocument } from "./canvas-types.ts"

export { advanceCanvasAssignment } from "./canvas-advance.ts"
export { checkCanvasOperation } from "./canvas-operation.ts"
export { readCanvasRequest } from "./canvas-request-read.ts"
export { canvasSourceRevision, outside, stale, targetIsCurrent } from "./canvas-targets.ts"

export const sameCanvas = (a: CanvasAddress, b: CanvasAddress) =>
  a.scope === b.scope && a.owner === b.owner && a.file === b.file

/** An own assignment moves with the canvas: its variations as they are now, whatever was arranged since. */
export function currentAssignment(grant: CanvasAssignment, doc: CanvasDocument): CanvasAssignment {
  if (!grant.own) return grant
  const targets = grant.targets.flatMap((target) => {
    const sourceRevision = canvasSourceRevision(doc, target.source)
    const placed = doc.frames.some(
      ({ id, source }) => id === target.frame && source === target.source,
    )
    return placed && sourceRevision ? [{ ...target, sourceRevision }] : []
  })
  return { ...grant, targets, layoutRevision: doc.revision }
}
