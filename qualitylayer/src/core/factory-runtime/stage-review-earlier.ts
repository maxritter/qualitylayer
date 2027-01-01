// What a reviewer of a later round reads about the one before: what was found, what the agent answered
// and what changed since, so that a fix is checked, a point rejected with a reason is not reported again
// and nobody reads the whole change once more for rarer and rarer cases.

import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { quotedBlock } from "../quoted.ts"
import { changedLine, foundBlock } from "./found-block.ts"
import { stageFindingId } from "./stage-findings.ts"

/** At most this much of the agent's answer to a round goes into the next brief. */
const MAX_ANSWER = 8000

/** Whether the record is an answer of this review. */
const answerOf =
  (reviewId: string) =>
  ({ point, stepId, outcome }: ComponentCheckRecord): boolean =>
    point === "review" && stepId === reviewId && (outcome === "passed" || outcome === "failed")

/** The record this review answered with last. */
export const lastAnswer = (run: ResolvedFactoryRun, reviewId: string) =>
  run.attempts.flatMap(({ checkRecords }) => checkRecords ?? []).findLast(answerOf(reviewId))

type Since = {
  /** What the agent left with a reason. */
  left: ReadonlyMap<unknown, { why: string }>
  /** The files that changed since the last round was read; null where that is not known. */
  moved: readonly string[] | null
}

/** What the last round of this review found and what the agent says it did with it, for the next reviewer. */
export function earlierFindings(
  run: ResolvedFactoryRun,
  reviewId: string,
  { left, moved }: Since,
): string {
  // The last time it was read counts: what an earlier round found and a later one cleared is over.
  const read = answerOf(reviewId)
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
    "## This is a second look",
    moved === null
      ? "The change was read before, and the agent worked through what was found. Check each fix. What else was changed since is not known, so read the whole change."
      : "The whole change was read before, and the agent worked through what was found. Check each fix, and what was changed since. Everything else stands: report something new there only where it breaks the change in normal use, loses data or lets somebody in.",
    foundBlock([last]),
    ...(moved?.length ? [quotedBlock(changedLine(moved, "since the last round"))] : []),
    ...(answer === ""
      ? []
      : [
          "What it says it did with them. Report a point it rejected again only where its reason does not hold:",
          quotedBlock(answer.slice(0, MAX_ANSWER)),
        ]),
  ].join("\n\n")
}
