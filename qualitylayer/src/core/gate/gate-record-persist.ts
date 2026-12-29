import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { DecidedItem, FormalRequestChanges } from "../items.ts"
import { readShipRecord, writeShipRecord } from "../ship/choice.ts"
import type { PageStamp } from "../stop/page-stamp.ts"
import { PLACE_QUESTION_ID } from "../task/place-question.ts"
import { cancelQuestion, openQuestion } from "../task/question.ts"
import { appendEvent, type Task } from "../task/store.ts"
import type { Comment } from "./comments.ts"
import { writeDecided } from "./decided.ts"
import { approvedOnOf, approvedWorkOf } from "./gate-approved.ts"
import { recordGateRound } from "./gate-record-round.ts"
import {
  FINAL,
  type GateFile,
  PLAN_INVALID,
  PLAN_TARGET,
  type Recorded,
  type RecordOptions,
  sourceOf,
} from "./gate-types.ts"
import { snapshotPlan } from "./plan-diff.ts"
import { gateRevision } from "./revision.ts"

function buildRequestChanges(
  gate: GateFile,
  decision: "approved" | "changes",
  options: RecordOptions,
  decidedAt: number,
): FormalRequestChanges | undefined {
  const text = decision === "changes" ? options.remark?.trim() : undefined
  if (!text) return undefined
  return {
    text,
    at: decidedAt,
    by: options.by ?? "chat",
    ...(gate.id !== undefined ? { gate: gate.id } : {}),
    ...(gate.revision !== undefined ? { revision: gate.revision } : {}),
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
  }
}

async function writeDecisionSideRecords(input: {
  ctx: Ctx
  task: Task
  gate: GateFile
  decision: "approved" | "changes"
  options: RecordOptions
  approvedRevision: string | undefined
  decidedAt: number
  handed: number | undefined
  covered: Record<string, DecidedItem> | null
  requestChanges: FormalRequestChanges | undefined
}): Promise<void> {
  const {
    ctx,
    task,
    gate,
    decision,
    options,
    approvedRevision,
    decidedAt,
    handed,
    covered,
    requestChanges,
  } = input
  if (decision === "changes" && gate.target === PLAN_TARGET) await snapshotPlan(ctx, task)
  if (covered !== null || requestChanges) {
    const rev = approvedRevision ?? gate.revision
    await writeDecided(ctx, task, {
      ...(gate.id !== undefined ? { gate: gate.id } : {}),
      ...(rev !== undefined ? { revision: rev } : {}),
      target: gate.target,
      at: decidedAt,
      by: options.by ?? "chat",
      decision,
      items: covered ?? {},
      ...(requestChanges ? { requestChanges } : {}),
    })
  }
  await appendEvent(ctx, task, {
    event: "gate_decided",
    target: gate.target,
    decision,
    by: options.by ?? "chat",
    ...(options.origin !== undefined ? { origin: options.origin } : {}),
    ...(handed !== undefined ? { comments: handed } : {}),
  })
  if (decision === "approved" && gate.target === PLAN_TARGET) {
    // Approved without saying where to answer from now on: the next task asks that again.
    if ((await openQuestion(ctx, task))?.id === PLACE_QUESTION_ID)
      await cancelQuestion(ctx, task, PLACE_QUESTION_ID, { lifted: true })
    await import("../integrations/plan-request.ts")
      .then(({ closePlanRequest }) => closePlanRequest(ctx, task))
      .catch(() => undefined)
  }
}

export async function persistRecordedDecision(input: {
  ctx: Ctx
  task: Task
  gate: GateFile
  decision: "approved" | "changes"
  options: RecordOptions
  approvedRevision: string | undefined
  /** The page the decision covers (decided-page.ts). */
  page: PageStamp | null | undefined
  answers: Comment[]
  covered: Record<string, DecidedItem> | null
  turned: boolean
}): Promise<Result<Recorded>> {
  const { ctx, task, gate, decision, options, approvedRevision, page, answers, covered, turned } =
    input
  if (
    decision === "approved" &&
    gate.target === FINAL &&
    (await readShipRecord(ctx, task)) === null
  )
    await writeShipRecord(ctx, task, { choice: "only" })
  const decidedAt = ctx.clock.now()
  const requestChanges = buildRequestChanges(gate, decision, options, decidedAt)
  if (
    approvedRevision !== undefined &&
    approvedRevision !== (await gateRevision(ctx, task, PLAN_TARGET))
  )
    return err({ code: "review_pending", message: PLAN_INVALID })
  const recorded: GateFile = {
    ...gate,
    ...(page === undefined ? {} : { page }),
    ...(approvedRevision !== undefined ? { revision: approvedRevision } : {}),
    decision,
    decided: decidedAt,
    ...(requestChanges ? { requestChanges } : {}),
    by: options.by ?? "chat",
    ...sourceOf(options),
    ...(decision === "approved" && gate.target === PLAN_TARGET && options.handover !== undefined
      ? { handover: options.handover }
      : {}),
    ...approvedOnOf(gate, decision, options),
    ...(decision === "approved" && gate.target === FINAL
      ? await approvedWorkOf(ctx, task, options)
      : {}),
  }
  const handed = await recordGateRound(ctx, task, recorded, answers)
  await writeDecisionSideRecords({
    ctx,
    task,
    gate,
    decision,
    options,
    approvedRevision,
    decidedAt,
    handed,
    covered,
    requestChanges,
  })
  return ok({
    target: gate.target,
    decision,
    ...(handed !== undefined && handed > 0 ? { sent: handed } : {}),
    ...(turned ? { turned: true as const } : {}),
  })
}
