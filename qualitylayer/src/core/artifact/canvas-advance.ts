import type { CanvasAssignment, CanvasTarget } from "./canvas-assignment-types.ts"
import { CONTENT, DERIVE } from "./canvas-operation.ts"
import { canvasSourceRevision } from "./canvas-targets.ts"
import type { CanvasDocument } from "./canvas-types.ts"

type Saved = {
  assignment: CanvasAssignment
  before: CanvasDocument
  after: CanvasDocument
  op: Record<string, unknown>
}
type EditCount = { undo: number; redo: number }

/** The marks for the views a fork, a placed view or a recovery just made. */
function madeTargets({ assignment, before, after, op }: Saved): CanvasTarget[] {
  const beforeIds = new Set(before.frames.map(({ id }) => id))
  const origin = op.kind === "recover" ? op.frame : op.from
  const parents = assignment.targets.filter((target) => target.frame === origin)
  return after.frames
    .filter(({ id }) => !beforeIds.has(id))
    .flatMap((frame) => {
      const sourceRevision = canvasSourceRevision(after, frame.source)
      if (!sourceRevision) return []
      const made = { frame: frame.id, source: frame.source, sourceRevision }
      // A new variation is the agent's to restyle as a whole; the design it came from stays the person's.
      if (op.kind === "fork") return [made]
      return parents.map(({ element }) => ({ ...made, ...(element ? { element } : {}) }))
    })
}

function countEdit(count: EditCount, kind: string): EditCount {
  if (kind === "undoEdit") return { undo: count.undo - 1, redo: count.redo + 1 }
  if (kind === "redoEdit") return { undo: count.undo + 1, redo: count.redo - 1 }
  return { undo: count.undo + 1, redo: 0 }
}

function countLayout({ assignment, before, after, op }: Saved) {
  const undo = assignment.layoutUndo ?? 0
  const redo = assignment.layoutRedo ?? 0
  if (op.kind === "undo") return { layoutUndo: undo - 1, layoutRedo: redo + 1 }
  if (op.kind === "redo") return { layoutUndo: undo + 1, layoutRedo: redo - 1 }
  return before.revision === after.revision
    ? { layoutUndo: undo, layoutRedo: redo }
    : { layoutUndo: undo + 1, layoutRedo: 0 }
}

/** The request after a write it covered: the same views at their new revisions, and what the write made. */
export function advanceCanvasAssignment(
  assignment: CanvasAssignment,
  before: CanvasDocument,
  after: CanvasDocument,
  op: Record<string, unknown>,
): CanvasAssignment {
  const saved = { assignment, before, after, op }
  const kind = String(op.kind)
  const edited = CONTENT.has(kind)
    ? before.frames.find(({ id }) => id === op.frame)?.source
    : undefined
  const targets = assignment.targets.map((target) => {
    const sourceRevision =
      target.source === edited ? canvasSourceRevision(after, target.source) : undefined
    return sourceRevision ? { ...target, sourceRevision } : target
  })
  if (DERIVE.has(kind)) targets.push(...madeTargets(saved))
  const edits = { ...assignment.edits }
  if (edited) edits[edited] = countEdit(edits[edited] ?? { undo: 0, redo: 0 }, kind)
  return {
    ...assignment,
    targets,
    edits,
    layoutRevision: after.revision,
    ...countLayout(saved),
  }
}
