// One step document of a task as the App's step page reads it: the body cut at its `ql:`
// markers. Pure, so the server and the in-browser demo build their pages the same way.

import { parseDoc } from "../core/docs/frontmatter.ts"
import { docBlocks, markerKey } from "../core/docs/markers.ts"
import type { Step } from "../core/docs/names.ts"
import { slicesOf } from "../core/docs/slices.ts"
import type { StepPage } from "../core/pages/detail.ts"

/**
 * Each step's document and who writes it: QualityLayer the build's below the agent's slices, the agent
 * the Plan and Verify's (its Why is the agent's; QualityLayer fills the marked sections).
 */
export const STEP_PAGES: [Step, StepPage["writer"]][] = [
  ["plan", "agent"],
  ["implement", "qualitylayer"],
  ["verify", "agent"],
]

/** `raw` is the file as written, or null when it is not there yet. */
export function stepPage(
  step: Step,
  writer: StepPage["writer"],
  name: string,
  raw: string | null,
): StepPage {
  const body = raw === null ? "" : parseDoc(raw).body
  const { markers, blocks, problems } = docBlocks(body)
  return {
    edited: false,
    step,
    name,
    exists: raw !== null,
    writer,
    body,
    markers: markers.map((m) => ({ ...m, key: markerKey(m), edited: false })),
    blocks,
    problems: problems.map(({ line, message }) => ({ line, message })),
    ...(step === "implement" ? { slices: slicesOf(body) } : {}),
  }
}
