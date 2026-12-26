import type {
  CanvasAddress,
  CanvasReference,
  CanvasRequest,
  CanvasTarget,
} from "./canvas-assignment-types.ts"

const MARKS_MAX = 8

const matching =
  (pattern: RegExp) =>
  (value: unknown): value is string =>
    typeof value === "string" && pattern.test(value)
const isIdentifier = matching(/^[a-zA-Z0-9._:-]{1,160}$/)
const isRevision = matching(/^[a-f0-9]{64}$/)
const isLayoutRevision = matching(/^(?:0|[a-f0-9-]{36})$/)
const isOwner = matching(/^[a-zA-Z0-9_.~-]{1,230}$/)

const isScope = (value: unknown): value is CanvasAddress["scope"] =>
  value === "task" || value === "project"
const isFile = (value: unknown): value is string => typeof value === "string" && value.length <= 500

const labelOf = (label: unknown) =>
  typeof label === "string" && label.trim() ? { label: label.trim().slice(0, 120) } : {}

function readTarget(value: unknown): CanvasTarget | null {
  const mark = value as Partial<CanvasTarget> | null
  if (!mark || !isIdentifier(mark.frame) || !isIdentifier(mark.source)) return null
  if (!isRevision(mark.sourceRevision)) return null
  if (mark.element !== undefined && !isIdentifier(mark.element)) return null
  return {
    frame: mark.frame,
    source: mark.source,
    sourceRevision: mark.sourceRevision,
    ...(mark.element ? { element: mark.element } : {}),
    ...labelOf(mark.label),
  }
}

function readReference(value: unknown): CanvasReference | null {
  const reference = value as Partial<CanvasReference> | null
  if (!reference || !isIdentifier(reference.frame)) return null
  if (reference.sourceRevision !== undefined && !isRevision(reference.sourceRevision)) return null
  return {
    frame: reference.frame,
    ...(reference.sourceRevision ? { sourceRevision: reference.sourceRevision } : {}),
    ...labelOf(reference.label),
  }
}

/** Every mark of a list, or null when the list is too long or one of its marks does not read. */
function readMarks<T>(values: unknown, read: (value: unknown) => T | null): T[] | null {
  if (!Array.isArray(values) || values.length > MARKS_MAX) return null
  const marks: T[] = []
  for (const value of values) {
    const mark = read(value)
    if (mark === null) return null
    marks.push(mark)
  }
  return marks
}

export function readCanvasRequest(input: unknown): CanvasRequest | null {
  const request = input as Partial<CanvasRequest> | null
  if (!request || !isScope(request.scope)) return null
  if (!isOwner(request.owner) || !isFile(request.file)) return null
  if (!isLayoutRevision(request.layoutRevision)) return null
  const targets = readMarks(request.targets, readTarget)
  const references =
    request.references === undefined ? [] : readMarks(request.references, readReference)
  if (!targets || !references) return null
  return {
    scope: request.scope,
    owner: request.owner,
    file: request.file,
    layoutRevision: request.layoutRevision,
    targets,
    ...(references.length ? { references } : {}),
  }
}
