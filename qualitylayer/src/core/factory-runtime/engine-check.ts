// What the workflow engine may never do, checked on each of its answers before anything is saved:
// give or change an approval, or finish a run whose final approval is missing.

import type { ResolvedFactoryRun, StageAttemptRecord } from "../../factory-contracts.ts"
import { collectStages, type FlatStageMap } from "./stage-map.ts"

/** The final approvals an attempt's stage asks for, as the factory defines them. */
function finalGates(stages: FlatStageMap, attempt: StageAttemptRecord): string[] {
  return Object.values(stages.get(attempt.stageId)?.stage.gates ?? {})
    .filter((gate) => gate.kind === "approve" && gate.final)
    .map((gate) => gate.id)
}

/** Why an answer may not be saved, or null. `before` holds the person's decision already. */
export function engineOverstep(
  before: ResolvedFactoryRun,
  after: ResolvedFactoryRun,
): string | null {
  const refused = "The workflow engine's answer was not saved: "
  if (after.pinnedSpec !== before.pinnedSpec) return `${refused}it changed the pinned factory.`
  const { background, kind } = before.pinnedSpec
  const stages = collectStages(before.pinnedSpec)
  const entered = new Map(after.attempts.map((attempt) => [attempt.attemptId, attempt]))
  for (const { attemptId, gates } of before.attempts) {
    if (entered.get(attemptId)?.gates !== gates) return `${refused}it changed a decision.`
    entered.delete(attemptId)
  }
  for (const attempt of entered.values()) {
    const final = finalGates(stages, attempt)
    // A new stage waits for its gates; only its own `skipWhen` settles one, never a final approval.
    // In the background nobody is asked, so each is passed or left, and none is ever approved.
    const given = attempt.gates.some(({ gateId, state }) =>
      background
        ? state !== "skipped" && state !== "declined"
        : state !== "pending" && (state !== "skipped" || final.includes(gateId)),
    )
    if (given) return `${refused}it holds an approval nobody gave.`
  }
  if (after.status !== "completed" || kind === "automation" || background) return null
  const last = after.attempts.findLast((attempt) => finalGates(stages, attempt).length > 0)
  const approved = last
    ? finalGates(stages, last).every((id) =>
        last.gates.some(({ gateId, state }) => gateId === id && state === "approved"),
      )
    : false
  return approved ? null : `${refused}the final approval is missing.`
}
