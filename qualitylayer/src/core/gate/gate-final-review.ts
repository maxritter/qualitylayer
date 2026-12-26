import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { ownStageActive } from "../factory-runtime/stage-hold.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"
import { dropWakes } from "../run/pending-wake.ts"
import { closingReadyPath, shipStatePath } from "../ship/closing-record.ts"
import { isArchived } from "../task/archive.ts"
import { appendEvent, patchReadme, readEvents, type Task } from "../task/store.ts"
import { readAssignment, verificationContextRevision } from "../verification.ts"
import { buildFinalGate } from "./final-review-build.ts"
import { approvalPhase, followedUp, freshFinalContext, reviewPhase } from "./gate-phase.ts"
import { FINAL, type GateFile, gateKey, readGate, writeGate } from "./gate-types.ts"
import { lockPath } from "./lock.ts"
import { buildRevision, gateRevision } from "./revision.ts"

/** How long a read of the task waits for the gate lock before it shows the gate as stored. */
const READ_WAIT_MS = 3_000

async function readOptionalReceipt(ctx: Ctx, path: string): Promise<unknown> {
  if (!(await ctx.fs.exists(path))) return null
  const text = await ctx.fs.readFile(path)
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { unparsed: text }
  }
}

/** Preserve obsolete final authority before clearing its closing receipts; caller owns gate.lock. */
async function retireFinalReviewUnlocked(ctx: Ctx, task: Task, retired: GateFile): Promise<void> {
  const key = gateKey(retired)
  const archived = (await readEvents(ctx, task)).some(
    (event) => event.event === "gate_superseded" && event.gate === key,
  )
  if (!archived) {
    const [closing, shipped, pending] = await Promise.all([
      readOptionalReceipt(ctx, closingReadyPath(task)),
      readOptionalReceipt(ctx, shipStatePath(task)),
      readOptionalReceipt(ctx, join(task.runtimeDir, "closing-pending")),
    ])
    await appendEvent(ctx, task, {
      event: "gate_superseded",
      target: FINAL,
      gate: key,
      approvedReview: retired,
      ...(closing !== null ? { closingRecord: closing } : {}),
      ...(shipped !== null ? { shippingRecord: shipped } : {}),
      ...(pending !== null ? { pendingClosingRecord: pending } : {}),
    })
  }
  await ctx.fs.remove(closingReadyPath(task))
  await ctx.fs.remove(shipStatePath(task))
  const pending = join(task.runtimeDir, "closing-pending")
  if (
    (await reviewPhase(ctx, task)) !== "review" &&
    (await ctx.fs.exists(pending)) &&
    (await ctx.fs.readFile(pending)).trim() === retired.id
  )
    await ctx.fs.remove(pending)
}

function preservedFinalGate(previous: GateFile | null): boolean {
  if (previous?.decision === "changes") return true
  return Boolean(
    previous?.decision === "approved" && previous.finalReview?.code && previous.finalReview.basis,
  )
}

async function readFinalRevision(
  ctx: Ctx,
  task: Task,
  previous: GateFile | null,
): Promise<{ reading: Ctx; revision: string }> {
  let reading = ctx
  let revision = await gateRevision(reading, task, FINAL)
  if (previous?.finalReview && previous.revision !== revision) {
    reading = freshFinalContext(ctx)
    revision = await gateRevision(reading, task, FINAL)
  }
  return { reading, revision }
}

/**
 * Whether a settled approval is over, so the person is asked again: only a follow-up ends it. One cut
 * off before the task closed is applied as it is (`pendingDecision`).
 */
async function approvalOver(ctx: Ctx, task: Task, approved: GateFile): Promise<boolean> {
  if (!(await followedUp(ctx, task, approved))) return false
  return !ownStageActive(await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null))
}

async function canRefreshFinalReview(
  ctx: Ctx,
  task: Task,
  stored: GateFile | null,
): Promise<boolean> {
  if ((await reviewPhase(ctx, task)) !== "review") return false
  const approved = stored?.target === FINAL && stored.settled && stored.decision === "approved"
  if (approved && !(await approvalOver(ctx, task, stored))) return false
  const handed = await readAssignment(ctx, task)
  if (handed === null || handed.result === "pass") return true
  const events = await readEvents(ctx, task)
  const lastResult = events.findLast((event) => event.event === "verify_result")
  return lastResult?.passed === true && lastResult.fast_path === "small_deterministic"
}

function shouldReusePrevious(previous: GateFile | null, sameReview: boolean): boolean {
  if (sameReview && previous?.finalReview?.code && previous.finalReview.basis) return true
  return previous?.decision === "approved" && !sameReview
}

/** The review is the person's: said once, when the change stands proven as it is. */
async function announceReview(ctx: Ctx, task: Task): Promise<void> {
  await appendEvent(ctx, task, { event: "verify_ready", round: Math.max(task.iterations, 1) })
  // What they asked for last time was taken up.
  await dropWakes(ctx, task, "review-ready", ({ kind }) => kind === "gate-changes")
}

/** The Review that stands goes on: its recheck is over, or it is reused. Null when it has to be written. */
async function standingReview(
  ctx: Ctx,
  task: Task,
  previous: GateFile | null,
  sameReview: boolean,
): Promise<GateFile | null> {
  if (sameReview && previous?.rechecking && (await approvalPhase(ctx, task)) === "review") {
    const { rechecking: _over, ...ready } = previous
    await writeGate(ctx, task, ready)
    await announceReview(ctx, task)
    return ready
  }
  return shouldReusePrevious(previous, sameReview) ? previous : null
}

export async function ensureFinalReviewUnlocked(ctx: Ctx, task: Task): Promise<GateFile | null> {
  const stored = await readGate(ctx, task)
  if (!(await canRefreshFinalReview(ctx, task, stored))) return stored
  const previous = stored?.target === FINAL && !stored.settled ? stored : null
  if (preservedFinalGate(previous)) return previous
  const { reading, revision } = await readFinalRevision(ctx, task, previous)
  const sameReview = Boolean(previous?.finalReview && previous.revision === revision)
  const standing = await standingReview(ctx, task, previous, sameReview)
  if (standing !== null) return standing
  const code = await buildRevision(reading, task)
  const basis = await verificationContextRevision(reading, task)
  if (sameReview && previous !== null) {
    const migrated: GateFile = { ...previous, finalReview: { schema: 1, code, basis } }
    await writeGate(ctx, task, migrated)
    return migrated
  }
  if (revision !== (await gateRevision(reading, task, FINAL)))
    throw new Error("The owned change moved while Review was read. Refresh Review.")
  const changed = previous?.finalReview !== undefined && previous.revision !== revision
  const retired = stored?.target === FINAL && stored.settled ? stored : null
  if (retired?.decision === "approved") await retireFinalReviewUnlocked(ctx, task, retired)
  const rechecking = (await approvalPhase(ctx, task)) !== "review"
  const built = await buildFinalGate({
    ctx,
    task,
    previous,
    retired,
    revision,
    code,
    basis,
    changed,
  })
  const gate: GateFile = rechecking ? { ...built, rechecking: true } : built
  await writeGate(ctx, task, gate)
  if (!rechecking && (!previous || changed)) await announceReview(ctx, task)
  await patchReadme(ctx, task, {
    gate: FINAL,
    ...(retired?.decision === "approved" ? { status: "verify" } : {}),
  })
  return gate
}

/** Recover an existing review for the owner without requiring its original agent to reopen it. */
export async function ensureFinalReview(ctx: Ctx, task: Task): Promise<GateFile | null> {
  if (task.stage !== "verify" || (await isArchived(ctx, task))) return readGate(ctx, task)
  try {
    return await ctx.fs.withLock(lockPath(task), () => ensureFinalReviewUnlocked(ctx, task), {
      waitMs: READ_WAIT_MS,
    })
  } catch (cause) {
    if (!(cause instanceof WorkflowStateBusy)) throw cause
    return readGate(ctx, task)
  }
}
