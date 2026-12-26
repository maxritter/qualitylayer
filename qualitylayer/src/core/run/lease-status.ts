import { randomUUID } from "node:crypto"
import { existsSync, lstatSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { RUN_LEASES_MAX_BYTES } from "../home-caps.ts"
import type { ProcessIdentity, RunRecord } from "./contracts.ts"
import { wakeableTurnBoundary } from "./idle.ts"
import { leadCaller } from "./lead-process.ts"
import type { LeasePatch, RunLease } from "./lease.ts"
import { branchChangePending, leaseHolder, planningPair, stillHeld } from "./lease-checks.ts"
import { leaseFile, readLeases } from "./lease-file.ts"
import { replaceRunRecord } from "./record-rename.ts"
import { identityState, readHost, readRun } from "./registry.ts"
import { settleDeadHost } from "./settle.ts"

export async function withLeaseLock<T>(
  ctx: Ctx,
  action: (rows: RunLease[]) => Promise<T>,
  create = true,
): Promise<T> {
  if (create) await ctx.fs.mkdir(join(ctx.home, "runs"), { mode: 0o700 })
  return ctx.fs.withLock(
    join(ctx.home, "runs", "leases.lock"),
    async () => action(await readLeases(ctx)),
    { createParent: create },
  )
}

/** Recheck dead hosts without signalling or resuming their agents. Live hosts stay untouched. */
export async function repairDeadLeases(ctx: Ctx, checkout: string): Promise<void> {
  for (const lease of await readLeases(ctx)) {
    if (lease.checkout !== checkout) continue
    const run = readRun(ctx.home, lease.run)
    if (!run || run.generation !== lease.generation) continue
    const host = readHost(ctx.home, run.id)
    if (host && host.generation !== run.generation) continue
    await settleDeadHost(ctx.home, run.id, run.generation, false)
  }
}

export function writeLeasesSync(path: string, leases: RunLease[]): void {
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("unsafe run lease file")
  const text = JSON.stringify(leases)
  if (Buffer.byteLength(text) > RUN_LEASES_MAX_BYTES)
    throw new Error("run leases exceed their byte bound")
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" })
    replaceRunRecord(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

function canRebindNativeSession(
  ctx: Ctx,
  current: RunRecord,
  resume?: { previousSession: string; lead: ProcessIdentity },
): boolean {
  if (!resume || !current.lead || current.purpose.kind !== "task") return false
  const sameLead =
    current.lead.pid === resume.lead.pid &&
    current.lead.nativeStart === resume.lead.nativeStart &&
    current.lead.processStart === resume.lead.processStart &&
    current.lead.pidDomain === resume.lead.pidDomain
  const matchingPrev = resume.previousSession === current.nativeSession && sameLead
  return (
    matchingPrev &&
    identityState(current.lead) === "live" &&
    Boolean(leadCaller(ctx.home, current, process.pid)?.direct)
  )
}

export function validateRefreshPatch(
  ctx: Ctx,
  current: RunRecord,
  patch: LeasePatch,
  resume?: { previousSession: string; lead: ProcessIdentity },
): void {
  if (!["validated", "starting", "running"].includes(current.status))
    throw new Error("Only an active generation can claim binding leases")
  if (
    current.nativeSession &&
    patch.nativeSession &&
    current.nativeSession !== patch.nativeSession &&
    !canRebindNativeSession(ctx, current, resume)
  )
    throw new Error("This run is already bound to another native session")
  if (current.task && patch.task && current.task !== patch.task)
    throw new Error("This run is already bound to another task")
}

export function attachPlanningHandoff(
  ctx: Ctx,
  record: RunRecord,
  claim: RunLease,
  others: RunLease[],
  options: { approvedPlanningHandoff?: boolean; startAnyway?: boolean },
): void {
  if (!options.approvedPlanningHandoff || record.purpose.kind !== "task") return
  const plannerLease = others.find((lease) => {
    const planner = readRun(ctx.home, lease.run)
    return planner && planner.generation === lease.generation && planningPair(record, planner)
  })
  if (!plannerLease) return
  const planner = readRun(ctx.home, plannerLease.run)
  const plannerIdle =
    planner !== null &&
    planner.generation === plannerLease.generation &&
    wakeableTurnBoundary(planner) !== undefined
  if (
    (claim.branch || branchChangePending(ctx, plannerLease)) &&
    !options.startAnyway &&
    !plannerIdle
  )
    throw new Error(
      `${leaseHolder(plannerLease)} is still planning in this folder. Choose Start anyway before changing its branch.`,
    )
  claim.planningHandoff = {
    run: plannerLease.run,
    generation: plannerLease.generation,
    branchAcknowledged: options.startAnyway === true || plannerIdle,
  }
}

/** Report checkout holders even when their tasks have finished; repair never stops a live run. */
export async function checkoutLeaseStatus(ctx: Ctx, checkout: string, repair = false) {
  if (repair) {
    await repairDeadLeases(ctx, checkout)
    await withLeaseLock(ctx, async (rows) => {
      const kept = rows.filter((lease) => lease.checkout !== checkout || stillHeld(ctx, lease))
      if (kept.length !== rows.length)
        await ctx.fs.atomicWrite(leaseFile(ctx), JSON.stringify(kept))
    })
  }
  const holders = (await readLeases(ctx))
    .filter((lease) => lease.checkout === checkout && stillHeld(ctx, lease))
    .map((lease) => {
      const run = readRun(ctx.home, lease.run)
      const needsAttention =
        !run ||
        run.generation !== lease.generation ||
        ["stopped", "failed"].includes(run.status) ||
        run.cleanup?.complete === false
      const holder = `Checkout lease held by run ${lease.run}${lease.task ? ` (task ${lease.task})` : ""}`
      return {
        run: lease.run,
        generation: lease.generation,
        task: lease.task ?? null,
        status: run?.status ?? "missing",
        needs_attention: needsAttention,
        message: needsAttention
          ? `${holder}; its generation or process cleanup is not verified. Inspect its run and host records; Stop requires verified process ownership.`
          : `${holder}. Finish or stop that run before changing this checkout's branch.`,
      }
    })
  return { holders, issues: holders.filter((holder) => holder.needs_attention) }
}
