// Edit's words between the App and a page in its frame (server/artifact-bridge-edit.ts). The page is
// untrusted: it can only say which text is chosen and which words stand in it now.

import { type InlineRun, inlineRuns } from "../../../core/artifact/page-text.ts"
import { type PageUnit, UNIT_TEXT_MAX } from "../../../core/artifact/page-units.ts"

/** What the page may change: the texts of its source, and the one to choose in a page just loaded. */
export type FrameEdit = { units: readonly PageUnit[]; at: string; choose?: string }

export type ChosenText = {
  unit: string
  text: string
  align: "left" | "center" | "right"
  /** The space above it now, in page pixels, and the style that gives it more. */
  space: number
  spaceBy: "margin-top" | "padding-top"
  canAlign: boolean
  canSpace: boolean
}

export type EditSaid =
  | { kind: "edit-chosen"; chosen: ChosenText | null }
  | { kind: "edit-text"; unit: string; was: string; runs: InlineRun[] }
  /** Everything typed until now was said. */
  | { kind: "edit-kept" }

const UNIT = /^text-\d{1,5}$/
const ALIGNMENTS = ["left", "center", "right"] as const

const unitOf = (value: unknown): string | null =>
  typeof value === "string" && UNIT.test(value) ? value : null
const wordsOf = (value: unknown): string | null =>
  typeof value === "string" && value.length <= UNIT_TEXT_MAX ? value : null

function readChosen(d: Record<string, unknown>): EditSaid | null {
  if (d.unit === null) return { kind: "edit-chosen", chosen: null }
  const [unit, text] = [unitOf(d.unit), wordsOf(d.text)]
  const align = ALIGNMENTS.find((each) => each === d.align)
  const space = typeof d.space === "number" && Number.isFinite(d.space) ? d.space : 0
  if (unit === null || text === null || align === undefined) return null
  const spaceBy = d.spaceBy === "padding-top" ? ("padding-top" as const) : ("margin-top" as const)
  const can = { canAlign: d.canAlign === true, canSpace: d.canSpace === true }
  return { kind: "edit-chosen", chosen: { unit, text, align, space, spaceBy, ...can } }
}

function readText(d: Record<string, unknown>): EditSaid | null {
  const [unit, was] = [unitOf(d.unit), wordsOf(d.was)]
  if (unit === null || was === null) return null
  try {
    return { kind: "edit-text", unit, was, runs: inlineRuns(d.runs) }
  } catch {
    return null
  }
}

/** One message of the page about Edit; null for anything malformed. */
export function readEditSaid(d: Record<string, unknown>): EditSaid | null {
  if (d.kind === "edit-chosen") return readChosen(d)
  if (d.kind === "edit-text") return readText(d)
  return d.kind === "edit-kept" ? { kind: "edit-kept" } : null
}
