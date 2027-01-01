// What a factory's own stage hands its agent: the checks and reviews QualityLayer runs itself, the
// move that ends the stage, and what the checks and reviews before it found.

import type { FactoryStageDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { Move } from "../next/moves.ts"
import { holdingBlock } from "./found-block.ts"
import { reviewLabel } from "./stage-reviews.ts"
import { choicesOf, TO_WAY, wayLines } from "./ways.ts"

/** What QualityLayer does itself in this stage, so the agent supplies no results. */
export function stageWork(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const suite = run.pinnedSpec.suites[stage.suite ?? ""]
  const reviews = (stage.parallel ?? []).flatMap((id) => run.pinnedSpec.reviews[id] ?? [])
  const ways = choicesOf(stage.to)
  return [
    ...(suite
      ? [`Checks QualityLayer runs then: ${suite.steps.map((step) => step.id).join(", ")}.`]
      : []),
    ...(reviews.length > 0
      ? [`Fresh reviewers read it then: ${reviews.map(reviewLabel).join(", ")}.`]
      : []),
    ...(ways.length > 0
      ? [
          `After it the task takes one of these ways, which you name:\n${wayLines(run.pinnedSpec, ways)}`,
        ]
      : []),
  ]
}

/** A stage whose only result is what its agent says it found. */
export const saysResult = (stage: FactoryStageDef): boolean =>
  !stage.suite && !stage.parallel?.length

/** `done` for this very attempt: said twice, it never ends the stage after it. */
export const doneCommand = (stage: FactoryStageDef, attemptId: string): string =>
  `qualitylayer done --attempt ${attemptId}${saysResult(stage) ? " --output <file>" : ""}${choicesOf(stage.to).length > 0 ? ` ${TO_WAY}` : ""}`

/** Said wherever the command that ends a stage is named: the App shows that stage until then. */
export const ONLY_THIS = "before you begin what comes after it (nothing else moves the task on)"

export const stageMove = (stage: FactoryStageDef, attemptId: string): Move => ({
  command: doneCommand(stage, attemptId),
  does: saysResult(stage)
    ? `as soon as ${stage.displayName} is done, ${ONLY_THIS}; the Markdown file holds what it found, for the next stages and for the person where no page is drawn`
    : `as soon as ${stage.displayName} is done, ${ONLY_THIS}`,
  by: "agent",
})

/**
 * What the checks and reviews right before a stage of the agent's own work reported, a finding that
 * blocks nothing too: that work starts from them. Empty when none ran or they found nothing.
 */
export function foundBefore(
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
  left: ReadonlyMap<unknown, unknown>,
): string {
  if (stage.suite || stage.parallel?.length) return ""
  const before = run.attempts.filter((attempt) => attempt.stageId !== stage.id)
  const own = before.findLastIndex(({ surface }) => surface !== "checks" && surface !== "reviews")
  const records = before.slice(own + 1).flatMap((attempt) => attempt.checkRecords ?? [])
  return holdingBlock(
    run,
    records.filter(
      ({ outcome, findings }) =>
        findings.length > 0 || (outcome !== "passed" && outcome !== "not-needed"),
    ),
    left,
  )
}
