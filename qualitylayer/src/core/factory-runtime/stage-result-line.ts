// What `done` says about the stage it ended: how its checks and reviews came out, in one line, and
// what the agent should know of them.

import { type ComponentCheckRecord, isSwitchedOff } from "../../factory-contracts.ts"
import { foundBlock } from "./found-block.ts"
import type { CompletedStage } from "./stage-complete.ts"

const WORD: Record<ComponentCheckRecord["outcome"], string> = {
  passed: "passed",
  failed: "failed",
  "not-needed": "not needed",
  unavailable: "not run",
  unverified: "not run",
}

/** What holds nothing up still says so: nobody may read "passed" as "nothing found". */
function heldNothing(records: readonly ComponentCheckRecord[], back: boolean): string {
  const count = records
    .filter(({ outcome }) => outcome === "passed" || (outcome === "failed" && !back))
    .reduce((sum, { findings, findingsDropped }) => sum + findings.length + findingsDropped, 0)
  if (count === 0) return ""
  return count === 1
    ? "1 finding does not block: fix it or name it in the result."
    : `${count} findings do not block: fix them or name them in the result.`
}

/** Whether the stage's own result sent the change back: that reply names what failed itself (`sentBack`). */
function wentBack({ run, stage }: CompletedStage): boolean {
  const fact = run.attempts.findLast(({ stageId }) => stageId === stage.id)?.transitionTaken?.fact
  return fact === "suite.failed" || fact === "reviews.blocking"
}

/** `Pre-PR Checks: 2 passed, 1 not run.`, with one line per result that is not a pass. */
export function resultLine(done: CompletedStage): string {
  const { stage, records, page = "" } = done
  if (records.length === 0) return [`${stage.displayName} is done.`, page].filter(Boolean).join(" ")
  const counts = new Map<string, number>()
  for (const record of records) {
    const word = isSwitchedOff(record) ? "not run" : WORD[record.outcome]
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const back = wentBack(done)
  const open = records.filter(
    ({ outcome }) =>
      outcome !== "passed" && outcome !== "not-needed" && !(back && outcome === "failed"),
  )
  return [
    `${stage.displayName}: ${[...counts].map(([word, n]) => `${n} ${word}`).join(", ")}.`,
    heldNothing(records, back),
    foundBlock(open),
    page,
  ]
    .filter(Boolean)
    .join("\n")
}
