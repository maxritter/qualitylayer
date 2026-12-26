import type { CanvasAssignment, CanvasTarget } from "./canvas-assignment-types.ts"
import {
  canvasSourceRevision,
  outside,
  showsDesign,
  stale,
  targetIsCurrent,
} from "./canvas-targets.ts"
import type { CanvasDocument } from "./canvas-types.ts"

/** Operations that change what a view shows, and those that make a new view from one. */
export const CONTENT: ReadonlySet<string> = new Set([
  "edit",
  "style",
  "save",
  "undoEdit",
  "redoEdit",
])
export const DERIVE: ReadonlySet<string> = new Set(["fork", "place", "recover"])
const DIRECT_LAYOUT = ["resize", "rename", "group", "page", "theme", "order"]
const REORDER = ["align", "move"]

type Checked = {
  assignment: CanvasAssignment
  doc: CanvasDocument
  op: Record<string, unknown>
}
type Check = (checked: Checked) => void

/** The first of the request's marks that cover the view; one of them must still be as it was sent. */
function requireCurrent(doc: CanvasDocument, covering: readonly CanvasTarget[]) {
  const [first] = covering
  if (!first) throw outside()
  if (!covering.some((target) => targetIsCurrent(doc, target))) throw stale()
  return first
}

/** The view, or the asked element of it, is in the request. */
function requireTarget({ assignment, doc }: Checked, frame: unknown, element?: unknown) {
  const covers = (target: CanvasTarget) =>
    element === undefined || target.element === undefined || target.element === element
  return requireCurrent(
    doc,
    assignment.targets.filter((target) => target.frame === frame && covers(target)),
  )
}

/** The view is in the request as a whole, not only an element of it. */
const requireWhole = ({ assignment, doc }: Checked, frame: unknown) =>
  requireCurrent(
    doc,
    assignment.targets.filter((target) => target.frame === frame && target.element === undefined),
  )

const requireRevision = ({ op }: Checked, revision: string | undefined) => {
  if (op.sourceRevision !== revision) throw stale()
}

/** An artifact's own agent adds a variation of any view that shows a design. */
const checkAdded: Check = (checked) => {
  const from = checked.doc.frames.find(({ id }) => id === checked.op.from)
  if (!from || !showsDesign(from)) throw outside()
  requireRevision(checked, canvasSourceRevision(checked.doc, from.source))
}

const checkContent: Check = (checked) => {
  const { assignment, doc, op } = checked
  const target = requireTarget(checked, op.frame, op.element)
  requireRevision(checked, target.sourceRevision)
  const linked = doc.frames.filter(
    (frame) => frame.source === target.source && frame.id !== target.frame,
  )
  for (const frame of linked) requireTarget(checked, frame.id, op.element)
  const edits = assignment.edits?.[target.source]
  if (op.kind === "undoEdit" && !edits?.undo) throw outside()
  if (op.kind === "redoEdit" && !edits?.redo) throw outside()
}

const checkAdopted: Check = (checked) =>
  requireRevision(checked, requireWhole(checked, checked.op.frame).sourceRevision)

const checkDerived: Check = (checked) =>
  requireRevision(checked, requireTarget(checked, checked.op.from).sourceRevision)

const checkRecovered: Check = (checked) => {
  const { frame, element } = checked.op
  requireRevision(checked, requireTarget(checked, frame, element).sourceRevision)
}

const checkReordered: Check = (checked) => {
  const { frames } = checked.op
  if (!Array.isArray(frames) || !frames.length) throw outside()
  for (const frame of frames) requireWhole(checked, frame)
}

const checkLayout: Check = (checked) => {
  requireWhole(checked, checked.op.frame)
}

/** Removing a view also takes the links that lead to it, so the views they start from must be covered. */
const checkRemoved: Check = (checked) => {
  const { doc, op } = checked
  requireWhole(checked, op.frame)
  for (const link of doc.links)
    if (link.target === op.frame && link.frame !== op.frame)
      requireTarget(checked, link.frame, link.element)
}

const checkLinked: Check = (checked) => {
  const { op } = checked
  requireTarget(checked, op.frame, op.element)
  if (op.target) requireTarget(checked, op.target)
}

const eachOf = (kinds: Iterable<string>, check: Check) =>
  Array.from(kinds, (kind): [string, Check] => [kind, check])

const CHECKS = new Map<string, Check>([
  ...eachOf(CONTENT, checkContent),
  ...eachOf(DIRECT_LAYOUT, checkLayout),
  ...eachOf(REORDER, checkReordered),
  ["adopt", checkAdopted],
  ["fork", checkDerived],
  ["place", checkDerived],
  ["recover", checkRecovered],
  ["remove", checkRemoved],
  ["link", checkLinked],
  [
    "undo",
    ({ assignment }) => {
      if (!assignment.layoutUndo) throw outside()
    },
  ],
  [
    "redo",
    ({ assignment }) => {
      if (!assignment.layoutRedo) throw outside()
    },
  ],
])

/** The request's references are still the notes and pictures they were. */
function checkReferences(assignment: CanvasAssignment, doc: CanvasDocument) {
  for (const reference of assignment.references ?? []) {
    const frame = doc.frames.find(({ id }) => id === reference.frame)
    if (!frame || showsDesign(frame)) throw outside()
  }
}

export function checkCanvasOperation(
  assignment: CanvasAssignment,
  doc: CanvasDocument,
  op: Record<string, unknown>,
) {
  const { kind } = op
  const adding = assignment.own === true && kind === "fork"
  if (typeof kind !== "string" || !(adding || assignment.targets.length)) throw outside()
  if (assignment.layoutRevision !== doc.revision || op.expected !== doc.revision) throw stale()
  checkReferences(assignment, doc)
  const check = adding ? checkAdded : CHECKS.get(kind)
  if (!check) throw outside()
  check({ assignment, doc, op })
}
