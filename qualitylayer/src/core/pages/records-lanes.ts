// Security, independent review (judge), and fix-round lane builders for Verify's step records.

import type { BuildLog } from "../docs/build-log.ts"
import type { QualityRow } from "../polish.ts"
import { crossesBoundary } from "../scaling.ts"
import type { ReviewSkip } from "../scaling-line.ts"
import type { VerifyMode } from "../task/stages.ts"
import type { TaskFlow } from "../task-flow.ts"
import { countedFacts, type LaneRow, laneResult } from "./lanes.ts"
import { plural, pointsWord, provenFacts, SOLO_WHO } from "./records-format.ts"
import type { ProofRow } from "./render.ts"

function securityWhy(flowed: TaskFlow, boundaryReason: string): string {
  if (!flowed.flow.security) {
    return "The Plan's trust boundary line says nothing crosses it, and no agent instructions, hooks or CI changed."
  }
  if (crossesBoundary(flowed.signals.trustBoundary)) {
    return `${boundaryReason.charAt(0).toUpperCase()}${boundaryReason.slice(1)}.`
  }
  if (flowed.flow.agentControls?.length) {
    return `The change edits what steers an agent, a hook or CI: ${flowed.flow.agentControls.slice(0, 3).join(", ")}.`
  }
  return "You asked for it."
}

function securityStatus(
  security: QualityRow | undefined,
  enabled: boolean,
  live: boolean,
): { state: LaneRow["state"]; result: string } {
  if (security?.coverage !== undefined) {
    // The review finished: what it could not reach is recorded as unverified and blocks nothing, so
    // the lane does not wait for a run that never comes.
    const state: LaneRow["state"] = security.state === "running" ? "running" : "done"
    const gaps = security.coverage
    const facts = gaps.length === 0 ? [] : [`${plural(gaps.length, "review area")} unverified`]
    return { state, result: laneResult(state, facts) }
  }
  if (security === undefined || (security.state === "off" && !enabled)) {
    return { state: "skipped", result: laneResult("not run", []) }
  }
  if (security.state === "off") {
    return { state: live ? "running" : "waiting", result: laneResult("not run", []) }
  }
  if (security.state === "done") {
    return { state: "done", result: laneResult("done", countedFacts(security.result ?? "")) }
  }
  const state: LaneRow["state"] = live ? "running" : "waiting"
  // While a severe finding is fixed, the earlier result is not the lane's: it says what it does now.
  const result =
    security.state === "fixing"
      ? laneResult(state, [`fixing ${plural(security.open ?? 0, "severe finding")}`])
      : ""
  return { state, result }
}

export function securityLane(input: {
  security: QualityRow | undefined
  flowed: TaskFlow
  boundaryReason: string
  solo: boolean
  live: boolean
}): LaneRow {
  const { state, result } = securityStatus(input.security, input.flowed.flow.security, input.live)
  return {
    id: "security",
    who: input.solo ? SOLO_WHO : "a fresh agent · read-only",
    state,
    result,
    why: securityWhy(input.flowed, input.boundaryReason),
  }
}

type VerificationRun = BuildLog["verification"][number]

const SKIPPED: Record<ReviewSkip, { result: string; why: string }> = {
  off: { result: "off in Settings", why: "You switched it off in Settings." },
  small: {
    result: "the change is small",
    why: "Settings review a small, routine change by its checks alone.",
  },
}

function judgeState(input: {
  /** Why no fresh reviewer read the change; null when one did, or is due. */
  withoutJudge: ReviewSkip | null
  effective: VerificationRun | null
  judging: boolean
  live: boolean
  runningHelperIds: readonly string[]
}): LaneRow["state"] {
  if (input.withoutJudge) return "skipped"
  // A judge at work, or a round it wrote that QualityLayer has not read: the last result is not the lane's.
  if (input.judging) return "running"
  if (input.effective === null) {
    const running = input.live && input.runningHelperIds.some((id) => /^j(?:\d|s)/.test(id))
    return running ? "running" : "waiting"
  }
  if (input.effective.result === "pass") return "done"
  return input.effective.result === "fail" ? "fail" : "running"
}

function judgeResult(input: {
  /** Why no fresh reviewer read the change; null when one did, or is due. */
  withoutJudge: ReviewSkip | null
  effective: VerificationRun | null
  judging: boolean
  proof: readonly ProofRow[]
  proofJudged: number
  proofPassed: number
  proofYours: number
  screens: readonly string[]
  reusedReceipts: number
}): string {
  if (input.withoutJudge) return laneResult("not run", [SKIPPED[input.withoutJudge].result])
  if (input.judging || input.effective === null || input.proof.length === 0) return ""
  if (input.effective.result === "fail") {
    return laneResult("fail", provenFacts(input.effective, input))
  }
  const receiptWord = input.reusedReceipts === 1 ? "receipt" : "receipts"
  const passed = input.effective.result === "pass"
  return laneResult(passed ? "done" : "running", [
    `${input.proofPassed} of ${pointsWord(input.proofJudged)}`,
    ...(input.proofYours > 0 ? [`${input.proofYours} yours to confirm`] : []),
    // A passed round's screens that were not compared are the agents' to settle, not a fact for the person.
    ...(passed ? input.screens.filter((fact) => fact.endsWith(" compared")) : input.screens),
    ...(input.reusedReceipts > 0 ? [`${input.reusedReceipts} check ${receiptWord} reused`] : []),
  ])
}

export function judgeLane(input: {
  /** Why no fresh reviewer read the change; null when one did, or is due. */
  withoutJudge: ReviewSkip | null
  solo: boolean
  judgeWho: string
  effective: VerificationRun | null
  judging: boolean
  live: boolean
  runningHelperIds: readonly string[]
  proof: readonly ProofRow[]
  proofJudged: number
  proofPassed: number
  proofYours: number
  screens: readonly string[]
  reusedReceipts: number
}): LaneRow {
  const who = input.withoutJudge
    ? "not run"
    : input.solo
      ? `${SOLO_WHO} · not independent`
      : (input.effective?.judge ?? input.judgeWho)
  return {
    id: "judge",
    who,
    state: judgeState(input),
    result: judgeResult(input),
    ...(input.withoutJudge ? { why: SKIPPED[input.withoutJudge].why } : {}),
  }
}

export function fixLane(input: {
  roundCount: number
  runningHelperIds: readonly string[]
  verifyMode: VerifyMode | null
  reviewing: boolean
  effective: VerificationRun | null
  /** A judge rechecks the fix (or its round waits to be read): the fix round is over. */
  judging: boolean
}): LaneRow {
  const fixActive =
    input.runningHelperIds.some((id) => id.startsWith("fx-")) ||
    (input.verifyMode === "fixing" && !input.judging)
  const state: LaneRow["state"] = fixActive
    ? "running"
    : input.roundCount > 0
      ? "done"
      : input.reviewing || input.effective?.result === "pass"
        ? "skipped"
        : "waiting"
  let result = ""
  if (input.roundCount > 0) result = laneResult(state, [plural(input.roundCount, "round")])
  else if (fixActive) result = laneResult("running", ["fixing current findings"])
  // Nothing was found, so nothing was fixed.
  else if (state === "skipped") result = laneResult(state, ["not needed"])
  return { id: "fix", who: "the build session", state, result }
}
