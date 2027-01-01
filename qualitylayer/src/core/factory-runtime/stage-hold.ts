// A factory's own stages: the ones the Standard Plan, build and Verify pages and verbs do not own.
// Their projection onto a Standard step (`stepProjection`) only places them on the track; it never
// makes them that step. The CLI, the server and the App read the run through these helpers so a
// factory's own stage is never taken for the approved Plan's build. Types only: the App imports it.

import {
  type FactoryEdgeDef,
  type FactoryGateDef,
  type FactoryStageDef,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
  type StageAttemptRecord,
} from "../../factory-contracts.ts"
import type { FlowStepId } from "../flow.ts"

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

/** The name of the stage a task of any factory but Standard stands on, whatever Standard step it stands for. */
export const factoryStageName = (
  factory: { id?: string; stageLabel?: string } | undefined,
): string | null =>
  factory?.id === undefined || factory.id === STANDARD_FACTORY_ID
    ? null
    : (factory.stageLabel ?? null)

/**
 * What a factory calls its stages in each of the three steps. Before its build begins an agent counts as
 * planning, so without a Plan its first stage stands there.
 */
export function stepNames({
  factoryId,
  pinnedSpec,
}: Pick<ResolvedFactoryRun, "factoryId" | "pinnedSpec">): Partial<Record<FlowStepId, string>> {
  if (factoryId === STANDARD_FACTORY_ID) return {}
  const { stageOrder, stages } = pinnedSpec.blueprint
  const all = stageOrder.flatMap((id) => stages[id] ?? [])
  const planned = all.some(({ stepProjection }) => stepProjection === "plan")
  const names: Partial<Record<FlowStepId, string>> = {}
  for (const [at, { stepProjection, displayName }] of all.entries()) {
    const step = !planned && at === 0 ? "plan" : (stepProjection ?? "verify")
    names[step] = [names[step], displayName].filter(Boolean).join(" · ")
  }
  return names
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
  if (run?.status !== "waiting-human") return null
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
  if (active?.attempt.status !== "running" || standardSurface(active.stage)) return null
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

/** The way back a stage names for a request for changes at this gate; null when it names none. */
export function changesEdge(
  stage: Pick<FactoryStageDef, "to">,
  gateId: string,
): FactoryEdgeDef | null {
  const back = stage.to.filter(
    (edge) => edge.fact === "gate.changes-requested" && edge.stage !== "end",
  )
  return back.find((edge) => edge.gate === gateId) ?? back.find((edge) => !edge.gate) ?? null
}

/**
 * The stage that takes up a request for changes at the final review, where the factory names another
 * one than Verify; null where Verify fixes it itself (Standard) and while no final review is ahead.
 */
export function changesGoTo(run: ResolvedFactoryRun | null | undefined): FactoryStageDef | null {
  const active = run ? activeOf(run) : null
  const gate = active?.attempt.gates.find((g) => g.state === "pending")
  if (!run || !active || !gate || active.stage.surface !== "verify") return null
  const to = changesEdge(active.stage, gate.gateId)?.stage
  return to === undefined || to === active.stage.id
    ? null
    : (run.pinnedSpec.blueprint.stages[to] ?? null)
}

/** The round the person sent back to the stage at work now; null when something else led to it. */
export function sentBackByPerson(run: ResolvedFactoryRun): StageAttemptRecord | null {
  const now = run.attempts.findIndex((a) => a.attemptId === run.executingAttemptId)
  const before = run.attempts
    .slice(0, Math.max(now, 0))
    // A stage without work for this change was only passed on the way.
    .findLast((a) => a.transitionTaken && a.status !== "not-needed" && a.status !== "skipped")
  return before?.transitionTaken?.fact === "gate.changes-requested" ? before : null
}

/** The gate of that round they decided, with their words. */
export const requestOf = (attempt: StageAttemptRecord): AttemptGate | undefined =>
  attempt.gates.find((g) => g.state === "changes-requested")
