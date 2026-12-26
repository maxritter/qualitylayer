// What a factory's own stage hands its agent: the checks and reviews QualityLayer runs itself, the
// moves that complete the stage, and what the checks and reviews before it found.

import type { FactoryStageDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { Move } from "../next/moves.ts"
import { foundBlock } from "./found-block.ts"
import { reviewLabel } from "./stage-reviews.ts"

/** What QualityLayer does itself in this stage, so the agent supplies no results. */
export function stageWork(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const suite = run.pinnedSpec.suites[stage.suite ?? ""]
  const reviews = (stage.parallel ?? []).flatMap((id) => run.pinnedSpec.reviews[id] ?? [])
  return [
    ...(reviews.length > 0
      ? [
          `Reviews: ${reviews.map(reviewLabel).join(", ")}. \`qualitylayer verify judge\` hands the ones this change needs to fresh reviewers; each records its own verdict.`,
        ]
      : []),
    ...(suite
      ? [
          `Checks: ${suite.steps.map((step) => step.id).join(", ")}. QualityLayer runs them on the code as it is when you complete the stage; you supply no results.`,
        ]
      : []),
  ]
}

export function stageMoves(stage: FactoryStageDef, attemptId: string): Move[] {
  const moves: Move[] = []
  if (stage.parallel?.length)
    moves.push({
      command: "qualitylayer verify judge",
      does: `hand ${stage.displayName}'s reviews to fresh reviewers`,
      by: "agent",
    })
  // A checks or reviews stage has its results; any other says what it produced.
  const says = stage.surface === "stage" && !stage.suite && !stage.parallel?.length
  moves.push({
    command: `qualitylayer factory complete --attempt ${attemptId}${says ? " --output <file>" : ""}`,
    does: says
      ? `complete ${stage.displayName}; the Markdown file holds what it found: the next stages read it, and the person where there is no page`
      : `complete ${stage.displayName}`,
    by: "agent",
  })
  return moves
}

/**
 * What the checks and reviews right before a stage of the agent's own work reported, a finding that
 * blocks nothing too: that work starts from them. Empty when none ran or they found nothing.
 */
export function foundBefore(run: ResolvedFactoryRun, stage: FactoryStageDef): string {
  if (stage.suite || stage.parallel?.length) return ""
  const before = run.attempts.filter((attempt) => attempt.stageId !== stage.id)
  const own = before.findLastIndex(({ surface }) => surface !== "checks" && surface !== "reviews")
  const records = before.slice(own + 1).flatMap((attempt) => attempt.checkRecords ?? [])
  return foundBlock(
    records.filter(
      ({ outcome, findings }) =>
        findings.length > 0 || (outcome !== "passed" && outcome !== "not-needed"),
    ),
  )
}
