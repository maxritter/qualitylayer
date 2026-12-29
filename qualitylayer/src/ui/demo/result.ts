// The result of a smaller demo task that came to its review: its rows of proof, the line of facts and what ran.
// None of them drew a page of its own, so the person reads the text QualityLayer wrote.

import type { LaneRow } from "../../core/pages/lanes.ts"
import type { TaskDetail } from "../api.ts"
import { storyOf, storyRows } from "./documents.ts"
import { demoFacts, stopView } from "./stops.ts"

const OURS = "QualityLayer"

export const SCANS_CLEAR: LaneRow = {
  id: "scans",
  who: OURS,
  state: "done",
  result: "nothing blocking",
}

export const checksPassed = (files: number): LaneRow => ({
  id: "checks",
  who: OURS,
  state: "done",
  result: `${files} test files pass`,
})

export function resultOf(
  id: string,
  state: "open" | "decided",
): Pick<TaskDetail, "stops" | "verifyLanes"> {
  const proof = storyRows(id)
  const proven = proof.filter((row) => row.state === "proven").length
  const reviewer: LaneRow = {
    id: "judge",
    who: "Codex · GPT-6.3 Astra",
    state: "done",
    result: `${proven} of ${proof.length} results proven`,
  }
  return {
    verifyLanes: [checksPassed(186), SCANS_CLEAR, ...(storyOf(id)?.reviewed ? [reviewer] : [])],
    stops: {
      verify: stopView("verify", {
        gate: "final",
        ask: "Review the finished change, its proof and the code.",
        state,
        facts: demoFacts(proof, { checks: { passed: 4, failed: 0 } }),
        proof,
      }),
    },
  }
}
