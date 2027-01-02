import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { appendEvent, readmeFrontmatter, type Task } from "../task/store.ts"
import { decidedPage } from "./decided-page.ts"
import { approvedOnOf, approvedWorkOf } from "./gate-approved.ts"
import { ensureFinalReviewUnlocked } from "./gate-final-review.ts"
import { approvalPhase, reviewPhase } from "./gate-phase.ts"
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
    ...(await approvedWorkOf(ctx, task, options, true)),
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

const OPENED_SINCE =
  "The review changed after the person said this. Ask them to look at its page again, then pass on what they say."

export async function resolveRecordableGate(
  ctx: Ctx,
  task: Task,
  decision: "approved" | "changes",
  options: RecordOptions,
): Promise<{ done: Result<Recorded> } | { task: Task; gate: GateFile }> {
  let gate = await readGate(ctx, task)
  const { saidOn } = options
  if (saidOn && (gate?.id !== saidOn.id || gate?.opened !== saidOn.opened))
    return { done: err({ code: "no_gate", message: OPENED_SINCE }) }
  if (isDuplicateApproval(gate, decision, options))
    return { done: ok({ target: gate.target, decision: "approved" }) }
  const rechecked = await resolveFinalRecheckGate(ctx, task, gate, decision, options)
  if ("done" in rechecked) return rechecked
  gate = rechecked.gate
  if (gate === null || gate.settled === true)
    return { done: err({ code: "no_gate", message: "nothing is open for approval on this task" }) }
  return { task, gate }
}
