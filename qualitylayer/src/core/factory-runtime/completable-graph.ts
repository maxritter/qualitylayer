// What must hold of a factory's graph before it runs: it can finish, and only past the person's approval.

import type { FactoryGateDef, FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"
import { unwatchedCycle } from "../factory/graph.ts"

function isFinalNonSkippableGate(gate: FactoryGateDef): boolean {
  return gate.kind === "approve" && gate.final === true && gate.skipWhen === undefined
}

/** Edges that send the change back: they do not keep a stage from completing the run. */
const LOOPBACK_FACTS = new Set<string | undefined>([
  "gate.changes-requested",
  "suite.failed",
  "reviews.blocking",
])

/** No edge leads this stage onward: the run is complete after it. */
export const completesRun = (stage: Pick<FactoryStageDef, "id" | "to">): boolean =>
  stage.to.every((edge) => edge.stage === stage.id || LOOPBACK_FACTS.has(edge.fact))

const noFinalApproval = (stageId: string): string =>
  `Completing path ending at "${stageId}" does not cross a non-skippable final: true approval gate.`

/** One search through the graph: a stage is looked at once before and once after a final approval. */
type Walk = { stages: FactorySpec["blueprint"]["stages"]; visited: Set<string> }

function firstProblem(walk: Walk, stageIds: readonly string[], approved: boolean): string | null {
  for (const stageId of stageIds) {
    const problem = pathProblem(walk, stageId, approved)
    if (problem !== null) return problem
  }
  return null
}

/** DFS: no completing path from this stage skips a non-skippable final approval gate. */
function pathProblem(walk: Walk, stageId: string, approvedBefore: boolean): string | null {
  const stateKey = `${stageId}:${approvedBefore ? "1" : "0"}`
  if (walk.visited.has(stateKey)) return null
  walk.visited.add(stateKey)
  if (stageId === "end") return approvedBefore ? null : noFinalApproval(stageId)

  const stage = walk.stages[stageId]
  if (!stage) return `Unknown stage "${stageId}" in blueprint graph.`
  const approved = approvedBefore || Object.values(stage.gates).some(isFinalNonSkippableGate)
  const onward = stage.to.filter((edge) => edge.stage !== stageId)
  if (completesRun({ id: stageId, to: stage.to }) && !approved) return noFinalApproval(stageId)
  return firstProblem(
    walk,
    onward.map((edge) => edge.stage),
    approved,
  )
}

/**
 * Prove static execution invariants on a `FactorySpec`:
 * 1. Every completing path of a `task` or `review` factory crosses a non-skippable `final: true`
 *    human approval gate (including when custom stage components are used), unless it runs in the background.
 * 2. In a factory nobody watches, every automatic cycle has a finite return budget (`loop.maxRounds >= 1`).
 */
export function assertCompletableGraph(
  spec: FactorySpec,
): { ok: true } | { ok: false; message: string } {
  const stages = spec.blueprint.stages
  const order =
    spec.blueprint.stageOrder.length > 0 ? spec.blueprint.stageOrder : Object.keys(stages)
  if (order.length === 0) return { ok: false, message: "Factory blueprint declares no stages." }

  const cycle = unwatchedCycle(spec)
  if (cycle) return { ok: false, message: cycle }

  if (spec.kind === "automation" || spec.background) return { ok: true }

  const starts =
    spec.blueprint.start.length > 0 ? spec.blueprint.start.map((e) => e.stage) : order.slice(0, 1)
  const problem = firstProblem({ stages, visited: new Set() }, starts, false)
  return problem === null ? { ok: true } : { ok: false, message: problem }
}
