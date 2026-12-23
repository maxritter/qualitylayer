import type {
  CanvasAddress,
  CanvasAssignment,
  CanvasReference,
  CanvasRequest,
  CanvasTarget,
} from "./canvas-assignment-types.ts"
import type { CanvasDocument } from "./canvas-types.ts"

export const sameCanvas = (a: CanvasAddress, b: CanvasAddress) =>
  a.scope === b.scope && a.owner === b.owner && a.file === b.file

const identifier = (value: unknown) =>
  typeof value === "string" && /^[a-zA-Z0-9._:-]{1,160}$/.test(value)
const revision = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
const layout = (value: unknown) =>
  value === "0" || (typeof value === "string" && /^[a-f0-9-]{36}$/.test(value))

export function readCanvasRequest(input: unknown): CanvasRequest | null {
  const request = input as Partial<CanvasRequest> | null
  if (
    !request ||
    (request.scope !== "task" && request.scope !== "project") ||
    typeof request.owner !== "string" ||
    !/^[a-zA-Z0-9_.~-]{1,230}$/.test(request.owner) ||
    typeof request.file !== "string" ||
    request.file.length > 500 ||
    !layout(request.layoutRevision) ||
    !Array.isArray(request.targets) ||
    request.targets.length > 8
  )
    return null
  const targets: CanvasTarget[] = []
  for (const mark of request.targets) {
    if (
      !mark ||
      !identifier(mark.frame) ||
      !identifier(mark.source) ||
      !revision(mark.sourceRevision) ||
      (mark.element !== undefined && !identifier(mark.element))
    )
      return null
    targets.push({
      frame: mark.frame,
      source: mark.source,
      sourceRevision: mark.sourceRevision,
      ...(mark.element ? { element: mark.element } : {}),
      ...(typeof mark.label === "string" && mark.label.trim()
        ? { label: mark.label.trim().slice(0, 120) }
        : {}),
    })
  }
  const references: CanvasReference[] = []
  if (request.references !== undefined) {
    if (!Array.isArray(request.references) || request.references.length > 8) return null
    for (const reference of request.references) {
      if (
        !reference ||
        !identifier(reference.frame) ||
        (reference.sourceRevision !== undefined && !revision(reference.sourceRevision))
      )
        return null
      references.push({
        frame: reference.frame,
        ...(reference.sourceRevision ? { sourceRevision: reference.sourceRevision } : {}),
        ...(typeof reference.label === "string" && reference.label.trim()
          ? { label: reference.label.trim().slice(0, 120) }
          : {}),
      })
    }
  }
  return {
    scope: request.scope,
    owner: request.owner,
    file: request.file,
    layoutRevision: request.layoutRevision as string,
    targets,
    ...(references.length ? { references } : {}),
  }
}

export function canvasSourceRevision(doc: CanvasDocument, source: string) {
  return source === "original"
    ? doc.sourceRevision
    : doc.variations.find((variation) => variation.id === source)?.revision
}

export function targetIsCurrent(doc: CanvasDocument, target: CanvasTarget) {
  const frame = doc.frames.find(({ id }) => id === target.frame)
  if (
    !frame ||
    frame.note !== undefined ||
    frame.image !== undefined ||
    frame.source !== target.source ||
    canvasSourceRevision(doc, target.source) !== target.sourceRevision
  )
    return false
  if (target.element === undefined) return true
  const screens =
    target.source === "original"
      ? doc.screens
      : doc.variations.find(({ id }) => id === target.source)?.screens
  return (
    screens?.some(
      (screen) =>
        (!frame.section || screen.id === frame.section) &&
        (!frame.state || screen.state === frame.state || screen.state === undefined) &&
        screen.elements.some(({ id }) => id === target.element),
    ) === true
  )
}

const CONTENT = new Set(["edit", "style", "save", "undoEdit", "redoEdit"])
const DIRECT_LAYOUT = new Set(["remove", "resize", "rename", "group", "page", "theme", "order"])
const DERIVE = new Set(["fork", "place", "recover"])
const REORDER = new Set(["align", "move"])
export const stale = () =>
  Error(
    "The canvas changed since you read it. Read it again with artifact canvas <name> --json and use its revisions; if the selected view itself changed, ask the person to select it again.",
  )
export const outside = () =>
  Error(
    "This request does not cover that view. Fork a variation of a view it covers and edit that, or ask the person to select the view on the canvas and send the request from there.",
  )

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

export function checkCanvasOperation(
  assignment: CanvasAssignment,
  doc: CanvasDocument,
  op: Record<string, unknown>,
) {
  const { kind } = op
  const adding = assignment.own === true && kind === "fork"
  if (typeof kind !== "string" || !(adding || assignment.targets.length)) throw outside()
  if (assignment.layoutRevision !== doc.revision || op.expected !== doc.revision) throw stale()
  for (const reference of assignment.references ?? []) {
    const frame = doc.frames.find(({ id }) => id === reference.frame)
    if (!frame || (frame.note === undefined && frame.image === undefined)) throw outside()
  }
  const on = (id: unknown) => assignment.targets.filter((target) => target.frame === id)
  const requireTarget = (id: unknown, element?: unknown, whole = false) => {
    const matching = on(id).filter((target) =>
      whole
        ? target.element === undefined
        : element === undefined || target.element === undefined || target.element === element,
    )
    if (!matching.length) throw outside()
    if (!matching.some((target) => targetIsCurrent(doc, target))) throw stale()
    return matching[0] as CanvasTarget
  }
  if (adding) {
    const from = doc.frames.find(({ id }) => id === op.from)
    if (!from || from.note !== undefined || from.image !== undefined) throw outside()
    if (op.sourceRevision !== canvasSourceRevision(doc, from.source)) throw stale()
  } else if (CONTENT.has(kind)) {
    const target = requireTarget(op.frame, op.element)
    if (op.sourceRevision !== target.sourceRevision) throw stale()
    const linked = doc.frames.filter(
      (frame) => frame.source === target.source && frame.id !== target.frame,
    )
    for (const frame of linked) requireTarget(frame.id, op.element)
    const edits = assignment.edits?.[target.source]
    if ((kind === "undoEdit" && !edits?.undo) || (kind === "redoEdit" && !edits?.redo))
      throw outside()
  } else if (kind === "adopt") {
    const target = requireTarget(op.frame, undefined, true)
    if (op.sourceRevision !== target.sourceRevision) throw stale()
  } else if (DERIVE.has(kind)) {
    const target = requireTarget(
      kind === "recover" ? op.frame : op.from,
      kind === "recover" ? op.element : undefined,
    )
    if (op.sourceRevision !== target.sourceRevision) throw stale()
  } else if (REORDER.has(kind)) {
    if (!Array.isArray(op.frames) || !op.frames.length) throw outside()
    for (const frame of op.frames) requireTarget(frame, undefined, true)
  } else if (DIRECT_LAYOUT.has(kind)) {
    requireTarget(op.frame, undefined, true)
    if (kind === "remove") {
      for (const link of doc.links.filter(
        (link) => link.target === op.frame && link.frame !== op.frame,
      ))
        requireTarget(link.frame, link.element)
    }
  } else if (kind === "link") {
    requireTarget(op.frame, op.element)
    if (op.target) requireTarget(op.target)
  } else if (
    kind === "undo" ? !assignment.layoutUndo : kind === "redo" ? !assignment.layoutRedo : true
  ) {
    throw outside()
  }
}

export function advanceCanvasAssignment(
  assignment: CanvasAssignment,
  before: CanvasDocument,
  after: CanvasDocument,
  op: Record<string, unknown>,
): CanvasAssignment {
  const { kind } = op
  const beforeIds = new Set(before.frames.map(({ id }) => id))
  const base = assignment.targets.filter(
    (target) => target.frame === (kind === "recover" ? op.frame : op.from),
  )
  const touched = before.frames.find(({ id }) => id === op.frame)?.source
  const targets = assignment.targets.map((target) => {
    const sourceRevision =
      CONTENT.has(String(kind)) && target.source === touched
        ? canvasSourceRevision(after, target.source)
        : undefined
    return sourceRevision ? { ...target, sourceRevision } : target
  })
  if (DERIVE.has(String(kind))) {
    for (const frame of after.frames.filter(({ id }) => !beforeIds.has(id))) {
      const sourceRevision = canvasSourceRevision(after, frame.source)
      if (!sourceRevision) continue
      const made = { frame: frame.id, source: frame.source, sourceRevision }
      // A new variation is the agent's to restyle as a whole; the design it came from stays the person's.
      if (kind === "fork") targets.push(made)
      else
        for (const parent of base)
          targets.push({ ...made, ...(parent.element ? { element: parent.element } : {}) })
    }
  }
  const undo = assignment.layoutUndo ?? 0
  const redo = assignment.layoutRedo ?? 0
  const edited = { ...assignment.edits }
  if (touched && CONTENT.has(String(kind))) {
    const count = edited[touched] ?? { undo: 0, redo: 0 }
    edited[touched] =
      kind === "undoEdit"
        ? { undo: count.undo - 1, redo: count.redo + 1 }
        : kind === "redoEdit"
          ? { undo: count.undo + 1, redo: count.redo - 1 }
          : { undo: count.undo + 1, redo: 0 }
  }
  return {
    ...assignment,
    targets,
    edits: edited,
    layoutRevision: after.revision,
    layoutUndo:
      kind === "undo"
        ? undo - 1
        : kind === "redo"
          ? undo + 1
          : before.revision !== after.revision
            ? undo + 1
            : undo,
    layoutRedo:
      kind === "undo"
        ? redo + 1
        : kind === "redo"
          ? redo - 1
          : before.revision !== after.revision
            ? 0
            : redo,
  }
}
