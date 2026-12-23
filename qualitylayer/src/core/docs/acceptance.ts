// The Plan's Done means, read from a Plan's text. `proofList` is the one reader (proof-list.ts holds
// the grammar: a `###` per point with its steps in a table). Step ids `A1`… are the step's identity
// everywhere after the Plan: a judge's verdict names `acceptance A1`, Verify shows the step as it
// ran, and a picture or output belongs to the step it proves. Only the Plan holds the points and
// their steps; no other file copies them.

import { includingAdded } from "./added.ts"
import { sectionText } from "./build-log.ts"
import { type ProofList, proofOfSection } from "./proof-list.ts"

/** The Plan's section that holds the points and their steps. */
export const DONE_MEANS = "Done means"

export type { ProofList, ProofStep } from "./proof-list.ts"
export { proofOfSection, stepsOfPoint } from "./proof-list.ts"

export type AcceptanceStep = {
  /** `A1`. */
  id: string
  n: number
  /** The step as one line: `action → expected`. */
  text: string
}

/** The proof list of a Plan's Done means: its points, its steps and how it runs. */
export function proofList(plan: string): ProofList {
  return proofOfSection(sectionText(includingAdded(plan), DONE_MEANS))
}
