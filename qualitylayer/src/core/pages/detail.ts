// What the App reads of a step's document: the document as written, cut at its markers (name,
// arguments, plain fallback and place). The App draws its live
// parts over the markers from the state it already has; this never interprets a marker beyond
// parsing it. The server's step-page.ts builds these pages.

import type { DocBlock, Marker } from "../docs/markers.ts"
import type { Step } from "../docs/names.ts"
import type { Slice } from "../docs/slices.ts"

/** One marked section of a step document, as the page draws it. */
export type PageMarker = Marker & {
  /** `decide d1`: the marker's name and arguments, unique in its document. */
  key: string
  /** An agent changed the text since QualityLayer wrote it: validation sends it back. */
  edited: boolean
}

export type StepPage = {
  step: Step
  /** `01-plan.md` … `03-verify.md`, from the task folder. */
  name: string
  exists: boolean
  /** Who writes it: the agent with QualityLayer between the markers, or QualityLayer whole. */
  writer: "agent" | "qualitylayer"
  /** The document's body as written, frontmatter left out; marker lines are 1-based within it. */
  body: string
  markers: PageMarker[]
  /** The body in order: Markdown as written, and each marker (an index into `markers`) in its place. */
  blocks: DocBlock[]
  /** Marker lines written wrong: unclosed, unknown, nested. */
  problems: { line: number; message: string }[]
  /** The build's file only: the slices the agent keeps there; none where it keeps none. */
  slices?: Slice[]
  /** When the slice at work began: as the list was written, or as the one before was ready. */
  slicesAt?: number
  /** A page QualityLayer writes whole that an agent changed: it stays until it is deleted. */
  edited: boolean
}
