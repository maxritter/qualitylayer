// Validation and sanitization of untrusted artifact pin/element/region anchors (#268).

import {
  ARTIFACT_PAGE_NAME,
  type ArtifactAnchor,
  type ArtifactDiagramNode,
  type ArtifactElementRef,
  type ArtifactRect,
} from "../core/artifact/format.ts"

type Place = Omit<ArtifactAnchor, "places">

const boundedStr = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : undefined

const finiteInRange = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max

function diagramNodeOf(value: unknown): ArtifactDiagramNode | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { diagram, node } = value as Record<string, unknown>
  const identity = (part: unknown): part is string =>
    typeof part === "string" && part.length > 0 && part.length <= 200 && part === part.trim()
  if (!identity(diagram) || !identity(node)) return undefined
  return { diagram, node }
}

export function sanitizeElementRef(value: unknown): ArtifactElementRef | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const raw = value as Record<string, unknown>
  const diagramNode = diagramNodeOf(raw.diagramNode)
  const ref: ArtifactElementRef = {
    ...(diagramNode ? { diagramNode } : {}),
    ...(boundedStr(raw.id, 160) ? { id: boundedStr(raw.id, 160) } : {}),
    ...(boundedStr(raw.testId, 160) ? { testId: boundedStr(raw.testId, 160) } : {}),
    ...(boundedStr(raw.tag, 32) ? { tag: boundedStr(raw.tag, 32) } : {}),
    ...(boundedStr(raw.role, 40) ? { role: boundedStr(raw.role, 40) } : {}),
    ...(boundedStr(raw.text, 120) ? { text: boundedStr(raw.text, 120) } : {}),
    ...(boundedStr(raw.selector, 200) ? { selector: boundedStr(raw.selector, 200) } : {}),
    ...(boundedStr(raw.screen, 160) ? { screen: boundedStr(raw.screen, 160) } : {}),
    ...(boundedStr(raw.file, 200) ? { file: boundedStr(raw.file, 200) } : {}),
  }
  const identifiable = [diagramNode, ref.id, ref.testId, ref.tag, ref.selector].some(Boolean)
  return identifiable ? ref : undefined
}

export function sanitizeElementRefList(value: unknown): ArtifactElementRef[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value
    .slice(0, 12)
    .map(sanitizeElementRef)
    .filter((entry): entry is ArtifactElementRef => entry !== undefined)
  return items.length > 0 ? items : undefined
}

function sanitizeRect(value: unknown): ArtifactRect | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { x, y, width, height } = value as Record<string, unknown>
  const validPos = finiteInRange(x, 100_000) && finiteInRange(y, 1_000_000)
  const validSize = finiteInRange(width, 100_000) && finiteInRange(height, 1_000_000)
  if (!validPos || !validSize) return undefined
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  }
}

const KINDS = ["spot", "element", "region", "text"] as const
/** Feedback takes up to twelve places: one leads, the others follow. */
const OTHER_PLACES = 11

function optionalAnchorExtras(raw: Record<string, unknown>): Partial<Place> {
  const section = boundedStr(raw.section, 200)
  const page =
    typeof raw.page === "string" && ARTIFACT_PAGE_NAME.test(raw.page) ? raw.page : undefined
  const kind = KINDS.find((each) => each === raw.kind)
  const rect = sanitizeRect(raw.rect)
  const target = sanitizeElementRef(raw.target)
  const targets = sanitizeElementRefList(raw.targets)
  const quote = boundedStr(raw.quote, 600)
  return {
    ...(section ? { section } : {}),
    ...(page ? { page } : {}),
    ...(kind ? { kind } : {}),
    ...(rect ? { rect } : {}),
    ...(target ? { target } : {}),
    ...(targets ? { targets } : {}),
    ...(quote ? { quote } : {}),
  }
}

function placeOf(value: unknown): Place | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const raw = value as Record<string, unknown>
  if (!finiteInRange(raw.x, 100_000) || !finiteInRange(raw.y, 1_000_000)) return undefined
  return {
    x: Math.round(raw.x),
    y: Math.round(raw.y),
    ...optionalAnchorExtras(raw),
  }
}

export function spotOf(value: unknown): ArtifactAnchor | undefined {
  const lead = placeOf(value)
  if (lead === undefined) return undefined
  const { places } = value as Record<string, unknown>
  const others = Array.isArray(places)
    ? places.slice(0, OTHER_PLACES).flatMap((each) => placeOf(each) ?? [])
    : []
  return others.length > 0 ? { ...lead, places: others } : lead
}
