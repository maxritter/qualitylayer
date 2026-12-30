// What a reviewer of a later round reads about the one before: what was found, and what the agent
// answered, so that a fix is checked and a point rejected with a reason is not reported again.

import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { quotedBlock } from "../quoted.ts"
import { foundBlock } from "./found-block.ts"

/** At most this much of the agent's answer to a round goes into the next brief. */
const MAX_ANSWER = 8000

/** What the last round of this review found and what the agent says it did with it, for the next reviewer. */
export function earlierFindings(run: ResolvedFactoryRun, reviewId: string): string {
  const said = (r: ComponentCheckRecord) =>
    r.point === "review" && r.stepId === reviewId && r.findings.length > 0
  const at = run.attempts.findLastIndex(({ checkRecords }) => checkRecords?.some(said))
  if (at === -1) return ""
  const rounds = run.attempts.slice(at)
  const answer = rounds.flatMap(({ output }) => output?.trim() || []).join("\n\n")
  return [
    "## Found in the last round",
    "The agent worked through these since. Check each fix, and what it changed.",
    foundBlock(rounds[0]?.checkRecords?.filter(said) ?? []),
    ...(answer === ""
      ? []
      : [
          "What it says it did with them. Report a point it rejected again only where its reason does not hold:",
          quotedBlock(answer.slice(0, MAX_ANSWER)),
        ]),
  ].join("\n\n")
}
