// What a reviewer of a later round reads about the one before: what was found, and what the agent
// answered, so that a fix is checked and a point rejected with a reason is not reported again.

import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { quotedBlock } from "../quoted.ts"
import { foundBlock } from "./found-block.ts"
import { stageFindingId } from "./stage-findings.ts"

/** At most this much of the agent's answer to a round goes into the next brief. */
const MAX_ANSWER = 8000

/** What the last round of this review found and what the agent says it did with it, for the next reviewer. */
export function earlierFindings(
  run: ResolvedFactoryRun,
  reviewId: string,
  left: ReadonlyMap<unknown, { why: string }>,
): string {
  // The last time it was read counts: what an earlier round found and a later one cleared is over.
  const read = ({ point, stepId, outcome }: ComponentCheckRecord) =>
    point === "review" && stepId === reviewId && (outcome === "passed" || outcome === "failed")
  const at = run.attempts.findLastIndex(({ checkRecords }) => checkRecords?.some(read))
  const rounds = at === -1 ? [] : run.attempts.slice(at)
  const last = rounds[0]?.checkRecords?.findLast(read)
  if (!last || last.findings.length === 0) return ""
  const settled = last.findings.flatMap((found) => {
    const why = left.get(stageFindingId(reviewId, found))?.why
    return why === undefined ? [] : [`${found.message}\nNot fixed: ${why}`]
  })
  const answer = [...settled, ...rounds.flatMap(({ output }) => output?.trim() || [])].join("\n\n")
  return [
    "## Found in the last round",
    "The agent worked through these since. Check each fix, and what it changed.",
    foundBlock([last]),
    ...(answer === ""
      ? []
      : [
          "What it says it did with them. Report a point it rejected again only where its reason does not hold:",
          quotedBlock(answer.slice(0, MAX_ANSWER)),
        ]),
  ].join("\n\n")
}
