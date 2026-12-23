// The person's decisions on a factory's gates: which ones count, and how they are recorded. The
// workflow engine gets the run with the decision on it and never makes one (engine-check.ts).

import type {
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import type { ReducerEvent, ReducerResult } from "../engine-client/contract.ts"
import { collectStages } from "./stage-map.ts"

/** The run with a decision on it, or why it does not count. */
type Settled = Extract<ReducerResult, { ok: false }> | { ok: true; run: ResolvedFactoryRun }

/** The run with the active attempt's gates changed. */
const withGates = (
  run: ResolvedFactoryRun,
  attempt: StageAttemptRecord,
  gates: StageAttemptRecord["gates"],
): Settled => ({
  ok: true,
  run: {
    ...run,
    attempts: run.attempts.map((a) => (a.attemptId === attempt.attemptId ? { ...a, gates } : a)),
  },
})

/** The run with the person's decision on its gate, or why the decision does not count. */
export function settleDecision(
  run: ResolvedFactoryRun,
  event: Extract<ReducerEvent, { type: "gate.decided" | "publish.confirm" }>,
  now: number,
): Settled {
  const attempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  const stage = attempt ? collectStages(run.pinnedSpec).get(attempt.stageId)?.stage : undefined
  if (!attempt || !stage)
    return {
      ok: false,
      code: "rejected",
      message: "No active executing stage attempt to advance.",
    }
  if (attempt.reason && run.status === "failed")
    return { ok: false, code: "rejected", message: attempt.reason }
  return event.type === "gate.decided"
    ? settleGate(run, stage, attempt, event, now)
    : settlePublish(run, stage, attempt, event, now)
}

export type Refusal = Extract<ReducerResult, { ok: false }>
type Decision = Extract<ReducerEvent, { type: "gate.decided" }>

const rejected = (message: string): Refusal => ({ ok: false, code: "rejected", message })

/** Why this key opens no gate of the attempt: another attempt's, an unknown or settled gate, a stale one. */
function keyRefusal(
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
  attempt: StageAttemptRecord,
  { gateKey }: Decision,
): Refusal | null {
  if (gateKey.runId !== run.runId || gateKey.attemptId !== attempt.attemptId)
    return rejected("GateKey does not match active attempt.")
  const gate = attempt.gates.find((g) => g.gateId === gateKey.gateId)
  if (!gate || !stage.gates[gateKey.gateId]) return rejected(`Unknown gate "${gateKey.gateId}".`)
  if (gate.state !== "pending")
    return rejected(`Gate "${gateKey.gateId}" is already settled (${gate.state}).`)
  return gate.revisionDigest === gateKey.revisionDigest
    ? null
    : {
        ok: false,
        code: "conflict",
        message: "Gate revision digest is stale; reload before deciding.",
        currentRevision: run.revision,
      }
}

/** Why the gate cannot be decided now: the change moved on, an earlier gate waits, or it publishes. */
function gateRefusal(
  run: ResolvedFactoryRun,
  stage: FactoryStageDef,
  { candidate, gates }: StageAttemptRecord,
  { gateKey, decision }: Decision,
): Refusal | null {
  const judged = gateKey.candidateDigest
  if (judged !== null && candidate !== null && judged !== candidate.combinedDigest)
    return {
      ok: false,
      code: "conflict",
      message: "Candidate tree changed since gate opened; re-verify before deciding.",
      currentRevision: run.revision,
    }
  // Enforce ordered gates: earlier gates in `gateOrder` must settle first.
  const first = gates.find((g) => g.state === "pending")
  if (first && first.gateId !== gateKey.gateId)
    return rejected(`Gate "${first.gateId}" must be decided before "${gateKey.gateId}".`)
  // Never allow `kind: "approve"` to trigger `pr.create` directly; `publish` gates are decided separately!
  return stage.gates[gateKey.gateId]?.kind === "publish" && decision === "approved"
    ? rejected(
        "Publish gates (pr.create) must use explicit publish.confirm, separate from Approve.",
      )
    : null
}

function settleGate(
  run: ResolvedFactoryRun,
  currentStage: FactoryStageDef,
  currentAttempt: StageAttemptRecord,
  event: Decision,
  now: number,
): Settled {
  // Hard invariant: passive chat `"approve..."` auto-decisions are strictly disabled for factory gates!
  if (event.decidedBy === "chat")
    return rejected(
      "Passive chat approvals are disabled on factory gates. Decide explicitly in the App or CLI.",
    )
  const refused =
    keyRefusal(run, currentStage, currentAttempt, event) ??
    gateRefusal(run, currentStage, currentAttempt, event)
  if (refused !== null) return refused

  const { gateKey } = event
  const final = currentStage.gates[gateKey.gateId]?.final
  const decidedBy: "app" | "cli" | "parameter" = event.decidedBy
  // A local-only final approval declines the pull request that would follow it.
  const keepsLocal = event.localOnly && final && event.decision === "approved"
  const updatedGates = currentAttempt.gates.map((g) =>
    keepsLocal && g.kind === "publish" && g.state === "pending"
      ? { ...g, state: "declined" as const, decidedAt: now, decidedBy }
      : g.gateId === gateKey.gateId
        ? {
            ...g,
            state: event.decision,
            decidedAt: now,
            decidedBy,
            ...(event.decision === "changes-requested" && event.remark?.trim()
              ? { remark: event.remark.trim() }
              : {}),
          }
        : g,
  )
  return withGates(run, currentAttempt, updatedGates)
}

function settlePublish(
  run: ResolvedFactoryRun,
  currentStage: FactoryStageDef,
  currentAttempt: StageAttemptRecord,
  event: Extract<ReducerEvent, { type: "publish.confirm" }>,
  now: number,
): Settled {
  if (event.attemptId !== currentAttempt.attemptId) {
    return { ok: false, code: "rejected", message: "Publish confirmation attempt id mismatch." }
  }
  const gateEntry = currentAttempt.gates.find((g) => g.gateId === event.gateId)
  const gateDef = currentStage.gates[event.gateId]
  if (!gateEntry || !gateDef || gateDef.kind !== "publish") {
    return {
      ok: false,
      code: "rejected",
      message: `Gate "${event.gateId}" is not a publish gate.`,
    }
  }
  const finalApprove = currentAttempt.gates.find(
    (g) => currentStage.gates[g.gateId]?.kind === "approve" && currentStage.gates[g.gateId]?.final,
  )
  if (finalApprove && finalApprove.state !== "approved") {
    return {
      ok: false,
      code: "rejected",
      message: "Approve the change locally before pushing and creating a pull request.",
    }
  }
  if (
    currentAttempt.candidate !== null &&
    event.approvedHeadDigest !== currentAttempt.candidate.combinedDigest &&
    event.approvedHeadDigest !== currentAttempt.candidate.headSha
  ) {
    return {
      ok: false,
      code: "conflict",
      message: "Working tree changed after approval; re-approve before publishing.",
      currentRevision: run.revision,
    }
  }
  const updatedGates = currentAttempt.gates.map((g) =>
    g.gateId === event.gateId
      ? { ...g, state: event.outcome, decidedAt: now, decidedBy: event.decidedBy }
      : g,
  )
  return withGates(run, currentAttempt, updatedGates)
}
