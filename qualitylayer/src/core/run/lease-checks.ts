import type { Ctx } from "../../ctx.ts"
import { UNFINISHED_START } from "./abandoned-checks.ts"
import type { FactoryPurpose, RunRecord } from "./contracts.ts"
import type { RunLease } from "./lease.ts"
import { activeRun, readRun } from "./registry.ts"

/** One agent at a time works on a factory's draft. */
export const factoryLeaseKey = (purpose: FactoryPurpose): string =>
  `factory:${purpose.project}:${purpose.checkout}:${purpose.factory}`

export function runTaskLeaseKey(run: Pick<RunRecord, "task" | "purpose">): string | undefined {
  if (run.purpose.kind === "factory") return factoryLeaseKey(run.purpose)
  return run.purpose.kind === "artifact"
    ? `artifact:${run.purpose.scope}:${run.purpose.id}:${run.purpose.file}`
    : (run.task ?? (run.purpose.kind === "task" ? run.purpose.task : undefined))
}

export function stillHeld(ctx: Ctx, lease: RunLease): boolean {
  const run = readRun(ctx.home, lease.run)
  if (!run || run.generation !== lease.generation) return true
  return activeRun(ctx.home, run)
}

/** Older records kept branch:true for the session's lifetime, after Git had already switched. */
export function branchChangePending(ctx: Ctx, lease: RunLease): boolean {
  if (!lease.branch) return false
  const run = readRun(ctx.home, lease.run)
  if (!run || run.generation !== lease.generation) return true
  return !["branch-made", "launch-written", "host-started", "ready"].includes(run.startPhase)
}

/** The agent that holds a lease as a person knows it: by its task's words, never by a run's id. */
export function leaseHolder(lease: RunLease): string {
  const words = /^(?:artifact|factory):/.test(lease.task ?? "")
    ? ""
    : (lease.task?.split("~").at(-1) ?? "").replace(/^\d{4}-\d\d-\d\d-/, "").replaceAll("-", " ")
  return words ? `The agent on “${words}”` : "Another agent"
}

export function checkoutConflict(ctx: Ctx, lease: RunLease): string {
  const error = readRun(ctx.home, lease.run)?.error
  return error?.startsWith(UNFINISHED_START)
    ? error
    : `${leaseHolder(lease)} still uses this folder, so its branch cannot change. Stop that agent first, or start in a new worktree.`
}

function plannerMatchesTask(planner: RunRecord, taskKey: string): boolean {
  if (planner.purpose.kind === "new-task") return planner.task === taskKey
  if (planner.purpose.kind !== "task" || planner.purpose.phase !== "planning") return false
  return (
    planner.purpose.task === taskKey && (!planner.task || planner.task === planner.purpose.task)
  )
}

function pairSharesCheckout(builder: RunRecord, planner: RunRecord): boolean {
  if (builder.worktreePath)
    return builder.worktreePath === builder.cwd && builder.sourceCheckout === planner.cwd
  return (
    builder.cwd === planner.cwd &&
    (!builder.sourceCheckout || builder.sourceCheckout === planner.cwd)
  )
}

export function planningPair(builder: RunRecord, planner: RunRecord): boolean {
  if (builder.purpose.kind !== "task" || builder.purpose.phase === "planning") return false
  if (builder.task && builder.task !== builder.purpose.task) return false
  return plannerMatchesTask(planner, builder.purpose.task) && pairSharesCheckout(builder, planner)
}

function leaseMatchesRun(lease: RunLease, run: RunRecord | null): run is RunRecord {
  if (!run) return false
  return (
    run.generation === lease.generation &&
    lease.checkout === run.cwd &&
    lease.task === runTaskLeaseKey(run)
  )
}

export function handedOff(ctx: Ctx, left: RunLease, right: RunLease): boolean {
  const builderLease = left.planningHandoff ? left : right
  const plannerLease = builderLease === left ? right : left
  const handoff = builderLease.planningHandoff
  if (
    !handoff ||
    handoff.run !== plannerLease.run ||
    handoff.generation !== plannerLease.generation
  )
    return false
  const builder = readRun(ctx.home, builderLease.run)
  const planner = readRun(ctx.home, plannerLease.run)
  if (!leaseMatchesRun(builderLease, builder) || !leaseMatchesRun(plannerLease, planner))
    return false
  const branchPending = branchChangePending(ctx, left) || branchChangePending(ctx, right)
  return planningPair(builder, planner) && (!branchPending || handoff.branchAcknowledged)
}

export function assertNoLeaseConflicts(ctx: Ctx, claim: RunLease, others: RunLease[]): void {
  for (const other of others) {
    if (claim.session && claim.session === other.session)
      throw new Error(
        `${leaseHolder(other)} has this conversation open. Continue there, or stop that agent first.`,
      )
    if (handedOff(ctx, claim, other)) continue
    if (claim.task && claim.task === other.task)
      throw new Error(
        `${leaseHolder(other)} already holds this ${/^(artifact|factory):/.exec(claim.task)?.[1] ?? "task"}. Open it, or stop that agent first.`,
      )
    if (claim.checkout === other.checkout && (claim.branch || branchChangePending(ctx, other)))
      throw new Error(checkoutConflict(ctx, other))
  }
}
