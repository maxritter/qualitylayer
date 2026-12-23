import { outside, stale } from "./canvas-assignment.ts"
import type { CanvasAssignment } from "./canvas-assignment-types.ts"
import type { CanvasDocument } from "./canvas-types.ts"

/**
 * An assigned agent's note changes no view, so the request needs to cover the canvas and not a view:
 * words to the artifact's own agent do, a whole view does, one element of a view does not.
 */
export function checkCanvasNote(
  assignment: CanvasAssignment,
  doc: CanvasDocument,
  op: Record<string, unknown>,
) {
  const whole = assignment.targets.some(({ element }) => element === undefined)
  if (!assignment.own && !whole) throw outside()
  if (assignment.layoutRevision !== doc.revision || op.expected !== doc.revision) throw stale()
}
