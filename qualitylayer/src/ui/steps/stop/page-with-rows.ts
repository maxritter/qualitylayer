// The page as it leaves the App's frame: the facts and the proof rows the App draws around it, written
// into it.

import type { StopView } from "../../../core/stop/types.ts"
import { proofPlanned } from "./ProofRows.tsx"

/** The HTML parser loads with the first page that needs it. */
export async function pageWithRows(
  html: string,
  { proof, facts }: Pick<StopView, "proof" | "facts">,
): Promise<string> {
  const { fillProofSection } = await import("../../../core/stop/proof-section.ts")
  return fillProofSection(html, proof, proofPlanned(proof) ? "planned" : "result", facts?.words)
}
