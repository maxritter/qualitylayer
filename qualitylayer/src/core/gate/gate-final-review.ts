import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { agentSession } from "../agents/detect.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { ownStageActive } from "../factory-runtime/stage-hold.ts"
import { currentBranch } from "../git/repo.ts"
import { outsideBuild, planningRun } from "../handoff/outside.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"
import { dropWakes } from "../run/pending-wake.ts"
import { listRuns } from "../run/registry.ts"
import { closingReadyPath, shipStatePath } from "../ship/closing-record.ts"
import { pushTarget } from "../ship/push-target.ts"
import { isArchived } from "../task/archive.ts"
import { appendEvent, patchReadme, readEvents, type Task } from "../task/store.ts"
import { readAssignment, verificationContextRevision } from "../verification.ts"
import { approvalPhase, freshFinalContext, headNow, reviewPhase } from "./gate-phase.ts"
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

async function finalBuildSession(ctx: Ctx, task: Task): Promise<string | null> {
  const current = agentSession(ctx.env)
  if (current) return current
  const outside = await outsideBuild(ctx, task)
  if (outside?.sessionId) return outside.sessionId
  const id = `${task.repoId}~${task.slug}`
  return (
    listRuns(ctx.home)
      .filter(
        (run) =>
          !planningRun(run) &&
          (run.taskRuntimeDir === task.runtimeDir ||
            run.task === id ||
            (run.purpose.kind === "task" && [task.slug, id].includes(run.purpose.task))),
      )
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.nativeSession ?? null
  )
}

function preservedFinalGate(previous: GateFile | null): boolean {
  if (previous?.decision === "changes") return true
  return Boolean(
    previous?.decision === "approved" && previous.finalReview?.code && previous.finalReview.basis,
  )
}

/** Which branch an approval that opens the pull request would send now, and where. */
async function pushPlaceOf(ctx: Ctx, task: Task): Promise<NonNullable<GateFile["pushTo"]>> {
  const { id, to } = await pushTarget(ctx, task.repoRoot)
  return { id, to, branch: await currentBranch(ctx, task.repoRoot) }
}

/**
 * The approval question is about to be asked: it names where a push goes now, and stands on the commit
 * the checkout is at now. Once either moved it is another question, with an id of its own: an answer to
 * the earlier one still approves the change, and opens nothing (server/api-ship-open.ts).
 */
export async function withPushPlace(ctx: Ctx, task: Task, gate: GateFile): Promise<GateFile> {
  const pushTo = await pushPlaceOf(ctx, task)
  const head = (await headNow(ctx, task)) ?? gate.head
  const place = gate.pushTo
  const samePlace = place?.id === pushTo.id && place.branch === pushTo.branch
  if (gate.decision !== "pending" || (samePlace && head === gate.head)) return gate
  const before = gateKey(gate)
  const named: GateFile = {
    ...gate,
    id: randomUUID(),
    pushTo,
    ...(head !== undefined ? { head } : {}),
    earlier: [...new Set([...(gate.earlier ?? []), before])],
    earlierOpened: { ...gate.earlierOpened, [before]: gate.opened },
    ...(gate.head !== undefined
      ? { earlierHeads: { ...gate.earlierHeads, [before]: gate.head } }
      : {}),
    ...(place !== undefined
      ? { earlierPlaces: { ...gate.earlierPlaces, [before]: place.id } }
      : {}),
  }
  await writeGate(ctx, task, named)
  return named
}

async function buildFinalGate(input: {
  ctx: Ctx
  task: Task
  previous: GateFile | null
  retired: GateFile | null
  revision: string
  code: string
  basis: string
  changed: boolean
}): Promise<GateFile> {
  const { ctx, task, previous, retired, revision, code, basis, changed } = input
  const before = previous ?? retired
  const id = changed ? randomUUID() : (previous?.id ?? randomUUID())
  const earlier = before
    ? [...new Set([...(before.earlier ?? []), gateKey(before)])].filter((known) => known !== id)
    : []
  const head = !changed && previous?.head !== undefined ? previous.head : await headNow(ctx, task)
  const earlierHeads = {
    ...before?.earlierHeads,
    ...(before?.head !== undefined && gateKey(before) !== id
      ? { [gateKey(before)]: before.head }
      : {}),
  }
  const earlierOpened = {
    ...before?.earlierOpened,
    ...(before !== null && gateKey(before) !== id ? { [gateKey(before)]: before.opened } : {}),
  }
  const earlierPlaces = {
    ...before?.earlierPlaces,
    ...(before?.pushTo !== undefined && gateKey(before) !== id
      ? { [gateKey(before)]: before.pushTo.id }
      : {}),
  }
  // Kept while the person has this Review: `gate open final` names a new place when it asks again.
  const pushTo = previous?.pushTo ?? (await pushPlaceOf(ctx, task))
  return {
    id,
    revision,
    finalReview: { schema: 1, code, basis },
    pushTo,
    target: FINAL,
    opened: changed ? ctx.clock.now() : (previous?.opened ?? ctx.clock.now()),
    decision: "pending",
    session: previous?.session ?? (await finalBuildSession(ctx, task)),
    ...(earlier.length > 0 ? { earlier } : {}),
    ...(head !== null ? { head } : {}),
    ...(Object.keys(earlierHeads).length > 0 ? { earlierHeads } : {}),
    ...(Object.keys(earlierOpened).length > 0 ? { earlierOpened } : {}),
    ...(Object.keys(earlierPlaces).length > 0 ? { earlierPlaces } : {}),
  }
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

async function canRefreshFinalReview(
  ctx: Ctx,
  task: Task,
  stored: GateFile | null,
): Promise<boolean> {
  const live = await reviewPhase(ctx, task)
  if (stored?.target === FINAL && stored.settled && live === "shipped") return false
  if (live !== "review") return false
  // The factory goes on after the approved review (a staged pull request): the approval stands.
  if (stored?.target === FINAL && stored.settled && stored.decision === "approved") {
    const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
    if (ownStageActive(run)) return false
  }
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

export async function ensureFinalReviewUnlocked(ctx: Ctx, task: Task): Promise<GateFile | null> {
  const stored = await readGate(ctx, task)
  if (!(await canRefreshFinalReview(ctx, task, stored))) return stored
  const previous = stored?.target === FINAL && !stored.settled ? stored : null
  if (preservedFinalGate(previous)) return previous
  const { reading, revision } = await readFinalRevision(ctx, task, previous)
  const sameReview = Boolean(previous?.finalReview && previous.revision === revision)
  if (sameReview && previous?.rechecking && (await approvalPhase(ctx, task)) === "review") {
    const { rechecking: _over, ...ready } = previous
    await writeGate(ctx, task, ready)
    await announceReview(ctx, task)
    return ready
  }
  if (shouldReusePrevious(previous, sameReview)) return previous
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
