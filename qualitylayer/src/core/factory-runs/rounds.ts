// A run's stage attempts as rounds: what came of each, why, and where it sent the work. Rounds are
// counted from the attempts, which nothing empties (the engine's fix budgets are, when the person asks
// for changes). Browser-safe.

import type { FactoryRunRow, StageAttemptRecord } from "../../factory-contracts.ts"
import { type Reason, reasonOf } from "./why.ts"

export type RoundResult =
  | "passed"
  | "failed"
  | "changes-requested"
  | "running"
  | "waiting"
  | "blocked"
  | "skipped"
  | "cancelled"

export type RunRound = {
  stage: string
  result: RoundResult
  why: string
  sent_to: string | null
  minutes: number
}

/** Whether the attempt at `index` sent the work back: to itself, or to a stage that had its first turn
 * before this one's. A later round passing on to the next stage again is the way forward. */
export function sentBack(attempts: readonly StageAttemptRecord[], index: number): boolean {
  const attempt = attempts[index]
  if (!attempt) return false
  if (attempt.gates.some((gate) => gate.state === "changes-requested")) return true
  const first = (stage: string) => attempts.findIndex((each) => each.stageId === stage)
  const to = first(attempt.transitionTaken?.to ?? "")
  return to >= 0 && to <= first(attempt.stageId)
}

/** How often a run's work went back. */
export const roundsBack = (attempts: readonly StageAttemptRecord[]): number =>
  attempts.filter((_, index) => sentBack(attempts, index)).length

const OPEN: Partial<Record<StageAttemptRecord["status"], RoundResult>> = {
  queued: "running",
  running: "running",
  "waiting-human": "waiting",
  "blocked-recovery": "blocked",
  incomplete: "blocked",
  skipped: "skipped",
  "not-needed": "skipped",
  cancelled: "cancelled",
  failed: "failed",
}

export function resultOf(attempts: readonly StageAttemptRecord[], index: number): RoundResult {
  const attempt = attempts[index] as StageAttemptRecord
  if (attempt.gates.some((gate) => gate.state === "changes-requested")) return "changes-requested"
  if (sentBack(attempts, index)) return "failed"
  return OPEN[attempt.status] ?? "passed"
}

const NOT_DONE = new Set<RoundResult>(["failed", "changes-requested", "blocked"])

/** The reason of a round that went back or stopped; null for one that went on. */
export const roundReason = (
  attempts: readonly StageAttemptRecord[],
  index: number,
): Reason | null =>
  NOT_DONE.has(resultOf(attempts, index)) ? reasonOf(attempts[index] as StageAttemptRecord) : null

/** A reason in one line: the sentence, its place, and how much else there was. */
export function reasonLine(reason: Reason | null): string {
  if (!reason) return ""
  const beside = [reason.at, reason.more ? `and ${reason.more} more` : ""].filter(Boolean)
  return beside.length > 0 ? `${reason.why} (${beside.join(", ")})` : reason.why
}

export const attemptMs = ({ durationMs, startedAt, endedAt }: StageAttemptRecord): number =>
  durationMs ?? (endedAt === null || endedAt === undefined ? 0 : endedAt - startedAt)

export const runRounds = (attempts: readonly StageAttemptRecord[]): RunRound[] =>
  attempts.map((attempt, index) => ({
    stage: attempt.stageId,
    result: resultOf(attempts, index),
    why: reasonLine(roundReason(attempts, index)),
    sent_to: sentBack(attempts, index) ? (attempt.transitionTaken?.to ?? null) : null,
    minutes: Math.round(attemptMs(attempt) / 60_000),
  }))

/**
 * What sent the work to the stage's latest attempt: the attempt just before it, when it sent the work
 * there. Null for a first round.
 */
export function backFrom(attempts: readonly StageAttemptRecord[], stageId: string) {
  const at = attempts.findLastIndex((each) => each.stageId === stageId)
  const sender = attempts[at - 1]
  if (!sender || sender.transitionTaken?.to !== stageId || !sentBack(attempts, at - 1)) return null
  return {
    from: sender.stageLabel,
    at: sender.endedAt ?? sender.startedAt,
    reason: roundReason(attempts, at - 1),
  }
}

export type RunVersion = Pick<FactoryRunRow, "filesDigest">

/** The factory's own files as the run started on them, short enough to type; null before 16.1.1. */
export const versionOf = ({ filesDigest }: RunVersion): string | null =>
  filesDigest?.replace(/^sha256:/, "").slice(0, 12) ?? null
