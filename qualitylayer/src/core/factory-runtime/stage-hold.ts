// A factory's own stages: the ones the Standard Plan, build and Verify pages and verbs do not own.
// Their projection onto a Standard step (`stepProjection`) only places them on the track; it never
// makes them that step. The CLI, the server and the App read the run through these helpers so a
// factory's own stage is never taken for the approved Plan's build. Types only: the App imports it.

import type {
  FactoryGateDef,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"

type AttemptGate = StageAttemptRecord["gates"][number]

/** Whether the Standard Plan, build or Verify page and verbs run this stage. */
export function standardSurface(stage: Pick<FactoryStageDef, "surface">): boolean {
  return stage.surface === "plan" || stage.surface === "build" || stage.surface === "verify"
}

/**
 * Whether the Standard Plan or Verify gate decides this gate: the Plan stage's approval, and the
 * final approval or publication on Verify. Every other gate is decided on its stage's own page.
 */
export function standardDecides(
  stage: Pick<FactoryStageDef, "surface" | "gates">,
  gate: Pick<AttemptGate, "gateId" | "kind">,
): boolean {
  if (stage.surface === "plan") return gate.kind === "approve"
  if (stage.surface === "verify")
    return gate.kind === "publish" || stage.gates[gate.gateId]?.final === true
  return false
}

/** The name of the factory's own stage a task summary stands on; null on the Plan, build or Verify. */
export function ownStageName(
  factory: { surface?: FactoryStageDef["surface"]; stageLabel?: string } | undefined,
): string | null {
  if (!factory?.surface || standardSurface({ surface: factory.surface })) return null
  return factory.stageLabel ?? null
}

/** The stage an agent's start prompt names: a factory's own stage is no approved Plan to build. */
export function promptStageOf(task: {
  stage: string
  factory?: Parameters<typeof ownStageName>[0]
}): string {
  return ownStageName(task.factory) === null ? task.stage : "factory-stage"
}

function activeOf(run: ResolvedFactoryRun) {
  const attempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  const stage = attempt ? run.pinnedSpec.blueprint.stages[attempt.stageId] : undefined
  return attempt && stage ? { attempt, stage } : null
}

export type StageGateHold = {
  stage: FactoryStageDef
  attempt: StageAttemptRecord
  gate: AttemptGate
  /** The gate as the factory defines it: its prompt and the decision it asks for. */
  def: FactoryGateDef | undefined
}

/** The person's decision the run waits on that its stage's own page takes; null for any other state. */
export function stageGateHold(run: ResolvedFactoryRun | null | undefined): StageGateHold | null {
  if (!run || run.status !== "waiting-human") return null
  const active = activeOf(run)
  const gate = active?.attempt.gates.find((g) => g.state === "pending")
  if (!active || !gate || standardDecides(active.stage, gate)) return null
  return { ...active, gate, def: active.stage.gates[gate.gateId] }
}

export type StageBlocked = {
  stage: FactoryStageDef
  attempt: StageAttemptRecord
  /** What the stage's last round ended with: the way back it could not take any more; null at a time or attempt limit. */
  fact: "suite.failed" | "reviews.blocking" | null
  /** The stage a further fix round goes back to; the stage itself when there is only running it again. */
  back: string
}

/** A round that stopped at its stage's `guardrails` and waits for the person. */
export function pausedAtLimit(
  attempt: Pick<StageAttemptRecord, "status" | "reason" | "gates">,
): boolean {
  return (
    attempt.status === "waiting-human" &&
    Boolean(attempt.reason) &&
    !attempt.gates.some((gate) => gate.state === "pending")
  )
}

/** A stage that used up its fix rounds and now waits for the person; null for any other state. */
export function stageBlocked(run: ResolvedFactoryRun | null | undefined): StageBlocked | null {
  const active = run ? activeOf(run) : null
  if (!run || !active || run.status === "running" || run.status === "cancelled") return null
  if (pausedAtLimit(active.attempt)) return { ...active, fact: null, back: active.stage.id }
  if (active.attempt.status !== "blocked-recovery") return null
  const failed = active.attempt.checkRecords?.filter((record) => record.outcome === "failed") ?? []
  const fact = failed.some((record) => record.point !== "review")
    ? "suite.failed"
    : "reviews.blocking"
  const back = active.stage.to.find((edge) => edge.fact === fact)?.stage
  return back === undefined ? null : { ...active, fact, back }
}

/** A factory's own stage at work now (not the Plan, the build or Verify); null otherwise. */
export function ownStageRunning(
  run: ResolvedFactoryRun | null | undefined,
): { stage: FactoryStageDef; attempt: StageAttemptRecord } | null {
  if (!run || (run.status !== "running" && run.status !== "starting")) return null
  const active = activeOf(run)
  if (!active || active.attempt.status !== "running" || standardSurface(active.stage)) return null
  return active
}

/** Whether a factory's own stage holds the task now: at work, or waiting on its own gate. */
export function ownStageActive(run: ResolvedFactoryRun | null | undefined): boolean {
  return stageGateHold(run) !== null || stageBlocked(run) !== null || ownStageRunning(run) !== null
}

/**
 * Whether a factory's own stage holds the task before its Plan or its build began (Bugfix's
 * Reproduce): that page shows no approval and no build yet, whatever step the task stands on.
 */
export function pageAhead(
  run: ResolvedFactoryRun | null | undefined,
  surface: "plan" | "build",
): boolean {
  return ownStageActive(run) && !run?.attempts.some((attempt) => attempt.surface === surface)
}

/** What the person said when they last sent this stage back, for the round that redoes it. */
export function lastStageRemark(run: ResolvedFactoryRun, stageId: string): string | null {
  for (const attempt of [...run.attempts].reverse()) {
    if (attempt.stageId !== stageId) continue
    const sent = attempt.gates.find((g) => g.state === "changes-requested" && g.remark)
    if (sent?.remark) return sent.remark
  }
  return null
}
