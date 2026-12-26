import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { hasReviewCandidate, selectedReviewCandidate } from "../review-candidate.ts"
import { appendEvent, readmeFrontmatter, type Task } from "../task/store.ts"
import { readAssignment } from "../verification.ts"
import { decidedPage } from "./decided-page.ts"
import { ensureFinalReviewUnlocked } from "./gate-final-review.ts"
import { approvalPhase, headNow, reviewPhase } from "./gate-phase.ts"
import { checkOutsideCommit } from "./gate-record-guards.ts"
import { recordGateRound } from "./gate-record-round.ts"
import {
  answersTo,
  FINAL,
  type GateFile,
  gateKey,
  NOT_THIS_REVIEW,
  PLAN_TARGET,
  type Recorded,
  type RecordOptions,
  readGate,
  sourceOf,
} from "./gate-types.ts"

/** Which earlier opening the approving page showed, when it was not the gate's own. */
export function approvedOnOf(
  gate: GateFile,
  decision: "approved" | "changes",
  options: RecordOptions,
): Pick<GateFile, "approvedOn" | "shownHead"> {
  if (decision !== "approved" || gate.target !== FINAL) return {}
  const named = options.gateId
  const earlier = named !== undefined && named !== gateKey(gate)
  const shown = earlier ? gate.earlierHeads?.[named] : gate.head
  return {
    ...(earlier ? { approvedOn: named } : {}),
    ...(shown !== undefined ? { shownHead: shown } : {}),
  }
}

/**
 * The commit the checkout is on when the person approves the final Review: what their approval
 * covers; for a review given outside, the commit that review names. The closing record binds the
 * approval to it, whenever the approval is applied; a commit made after it is a change since.
 */
export async function approvedHeadOf(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  decision: "approved" | "changes",
  { outside }: RecordOptions,
): Promise<Pick<GateFile, "approvedHead">> {
  if (decision !== "approved" || gate.target !== FINAL) return {}
  const head = outside?.revision ?? (await headNow(ctx, task))
  return head !== null ? { approvedHead: head } : {}
}

async function candidateApprovalCheckout(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  options: RecordOptions,
): Promise<string | null> {
  if (options.gateId !== undefined && options.gateId !== gate.id) return null
  if (options.revision !== undefined && options.revision !== gate.revision) return null
  const selected = await selectedReviewCandidate(ctx, task).catch(() => null)
  if (!selected) return null
  const assignment = await readAssignment(ctx, task)
  if (assignment?.recovery !== selected.id || assignment.result !== "pass") return null
  return gate.finalReview?.code === assignment.revision ? selected.choice.checkout : null
}

function isDuplicateApproval(
  gate: GateFile | null,
  decision: "approved" | "changes",
  options: RecordOptions,
): gate is GateFile {
  if (gate === null || gate.decision !== "approved" || decision !== "approved") return false
  if (gate.target !== FINAL && gate.target !== PLAN_TARGET) return false
  if (options.gateId === undefined || options.gateId !== gate.id) return false
  return options.revision === undefined || options.revision === gate.revision
}

function isMatchingPendingFinalApproval(
  gate: GateFile | null,
  settled: boolean,
  decision: "approved" | "changes",
  options: RecordOptions,
): gate is GateFile {
  if (gate?.target !== FINAL || gate.decision !== "pending" || decision !== "approved") return false
  if ((gate.settled === true) !== settled) return false
  return options.gateId === undefined || answersTo(gate, options.gateId)
}

export function checkGateIdentity(
  gate: GateFile,
  personsFinal: boolean,
  options: RecordOptions,
): Result<"already_approved" | "continue"> {
  if (personsFinal && options.gateId !== undefined && !answersTo(gate, options.gateId))
    return err({ code: "no_gate", message: NOT_THIS_REVIEW })
  if (personsFinal && gate.decision === "approved") return ok("already_approved")
  if (!personsFinal && options.gateId !== undefined && options.gateId !== gateKey(gate))
    return err({
      code: "no_gate",
      message: "that review is no longer open; use its current gate id",
    })
  if (personsFinal && gate.decision === "pending" && !gate.finalReview)
    return err({ code: "review_pending", message: "The Review is still being written." })
  return ok("continue")
}

async function approveDuringRecheck(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  stage: string,
  options: RecordOptions,
): Promise<Result<Recorded>> {
  const fits = await checkOutsideCommit(ctx, task, options)
  if (!fits.ok) return fits
  const { settled: _invalidated, ...review } = gate
  const by = options.by ?? "chat"
  const page = await decidedPage(ctx, task, gate, "approved", options)
  if (!page.ok) return page
  await recordGateRound(ctx, task, {
    ...review,
    decision: "approved",
    decided: ctx.clock.now(),
    by,
    approvedDuring: stage,
    ...(page.data === undefined ? {} : { page: page.data }),
    ...(options.ship !== undefined ? { ship: options.ship } : {}),
    ...sourceOf(options),
    ...approvedOnOf(gate, "approved", options),
    ...(await approvedHeadOf(ctx, task, gate, "approved", options)),
  })
  await appendEvent(ctx, task, {
    event: "gate_decided",
    target: FINAL,
    decision: "approved",
    by,
    during: stage,
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
  })
  return ok({ target: FINAL, decision: "approved" })
}

async function resolveFinalRecheckGate(
  ctx: Ctx,
  task: Task,
  gate: GateFile | null,
  decision: "approved" | "changes",
  options: RecordOptions,
): Promise<{ done: Result<Recorded> } | { gate: GateFile | null }> {
  if (isMatchingPendingFinalApproval(gate, true, decision, options)) {
    const stage = String((await readmeFrontmatter(ctx, task)).stage)
    const phase = await reviewPhase(ctx, task)
    if (phase === "recheck")
      return { done: await approveDuringRecheck(ctx, task, gate, stage, options) }
    if (phase === "review") {
      const reopened =
        (await ensureFinalReviewUnlocked(ctx, { ...task, stage: "verify" }).catch(() => null)) ??
        gate
      return { gate: reopened }
    }
  }
  if (isMatchingPendingFinalApproval(gate, false, decision, options)) {
    const stage = String((await readmeFrontmatter(ctx, task)).stage)
    if ((await approvalPhase(ctx, task)) === "recheck")
      return { done: await approveDuringRecheck(ctx, task, gate, stage, options) }
  }
  return { gate }
}

export async function resolveRecordableGate(
  ctx: Ctx,
  task: Task,
  decision: "approved" | "changes",
  options: RecordOptions,
): Promise<{ done: Result<Recorded> } | { task: Task; gate: GateFile }> {
  let activeTask = task
  let gate = await readGate(ctx, activeTask)
  if (
    gate?.target === FINAL &&
    decision === "approved" &&
    (await hasReviewCandidate(ctx, activeTask))
  ) {
    const checkout = await candidateApprovalCheckout(ctx, activeTask, gate, options)
    if (!checkout) {
      return {
        done: err({
          code: "no_gate",
          message: "Open the finished review of the selected candidate before approving.",
        }),
      }
    }
    activeTask = { ...activeTask, repoRoot: checkout }
  }
  if (isDuplicateApproval(gate, decision, options))
    return { done: ok({ target: gate.target, decision: "approved" }) }
  const rechecked = await resolveFinalRecheckGate(ctx, activeTask, gate, decision, options)
  if ("done" in rechecked) return rechecked
  gate = rechecked.gate
  if (gate === null || gate.settled === true)
    return { done: err({ code: "no_gate", message: "nothing is open for approval on this task" }) }
  return { task: activeTask, gate }
}
