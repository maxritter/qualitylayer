import { requestStage } from "../core/factory-runtime/person-request.ts"
import { approvalWouldAskChanges, FINAL, readGate, record, settle } from "../core/gate/gate.ts"
import { planReviewWork } from "../core/review/cross-handles.ts"
import { listRuns } from "../core/run/registry.ts"
import { belongsToTask, stopTaskRuns } from "../core/run/task-stop.ts"
import { applyOverrides } from "../core/scaling.ts"
import { clearShipRecord, type ShipChoice, writeShipRecord } from "../core/ship/choice.ts"
import { seenPageOf } from "../core/stop/decision.ts"
import { deleteTask, isArchived, setArchived } from "../core/task/archive.ts"
import { appendEvent, patchReadme, type Task } from "../core/task/store.ts"
import { intakeOf } from "../core/task-flow.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-projects.ts"
import { openChosenPullRequest } from "./api-ship.ts"
import { refuseApprovedThere } from "./one-place.ts"
import { buildGateWakeArgs, type FreshBuildLauncher, parseHandoverChoice } from "./plan-handover.ts"
import { type HandoverChoice, wakeTaskSession } from "./task-wake.ts"

function taskDisposition(ctx: Ctx, task: Task) {
  const key = `${task.repoId}~${task.slug}`
  return {
    created: task.created,
    runs: listRuns(ctx.home)
      .filter((run) => belongsToTask(run, key))
      .map(({ id, generation }) => ({ id, generation })),
  }
}

export async function putArchived(ctx: Ctx, id: string, body: { archived?: unknown }) {
  if (typeof body.archived !== "boolean") {
    return err({ code: "bad_args", message: "expected { archived: true | false }" })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const disposition = taskDisposition(ctx, found.data.task)
  if (body.archived) {
    const stopped = await stopTaskRuns(
      ctx,
      `${found.data.task.repoId}~${found.data.task.slug}`,
      "archive",
    )
    if (!stopped.ok) return stopped
  }
  await setArchived(ctx, found.data.task, body.archived)
  return ok({ archived: body.archived, disposition })
}

async function checkProfileEligibility(
  ctx: Ctx,
  task: Task,
  profile: "small" | "full",
): Promise<Result<null>> {
  if (task.stage !== "plan") {
    return err({
      code: "bad_args",
      message: "how the task runs is chosen before the Plan is approved",
    })
  }
  if (profile === "small" && (await intakeOf(ctx, task))?.offered !== true) {
    return err({
      code: "bad_args",
      message:
        "the small-change view needs traced scope, no known risk surface, and compatible Plan size and risk records",
    })
  }
  return ok(null)
}

export async function putProfile(ctx: Ctx, id: string, body: { profile?: unknown }) {
  if (body.profile !== "small" && body.profile !== "full")
    return err({ code: "bad_args", message: "expected { profile: small | full }" })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const eligible = await checkProfileEligibility(ctx, task, body.profile)
  if (!eligible.ok) return eligible
  const applied = applyOverrides(task.overrides, [body.profile === "small" ? "+small" : "-small"])
  if (!applied.ok) return applied
  await patchReadme(ctx, task, { overrides: applied.data })
  await appendEvent(ctx, task, { event: "task_overridden", overrides: applied.data })
  return ok({ intake: await intakeOf(ctx, { ...task, overrides: applied.data }) })
}

export async function removeTask(ctx: Ctx, id: string) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const disposition = taskDisposition(ctx, found.data.task)
  if (await isArchived(ctx, found.data.task)) {
    const stopped = await stopTaskRuns(ctx, `${found.data.task.repoId}~${found.data.task.slug}`)
    if (!stopped.ok) return stopped
  }
  const deleted = await deleteTask(ctx, found.data.task)
  return deleted.ok ? ok({ ...deleted.data, disposition }) : deleted
}

function parseShipChoice(raw: unknown): Result<ShipChoice | undefined> {
  if (raw === undefined) return ok(undefined)
  if (raw === "pull-request" || raw === "only" || raw === "commands") return ok(raw)
  return err({
    code: "bad_args",
    message: 'expected ship to be "pull-request", "only" or "commands"',
  })
}

async function isShippingFinalGate(
  ctx: Ctx,
  task: Task,
  decision: "approved" | "changes",
  ship: ShipChoice | undefined,
): Promise<boolean> {
  if (decision !== "approved" || ship === undefined) return false
  const gate = await readGate(ctx, task)
  if (
    gate === null ||
    gate.target !== FINAL ||
    gate.settled === true ||
    gate.decision !== "pending"
  )
    return false
  return !(await approvalWouldAskChanges(ctx, task))
}

async function finishApprovedFinalGate(ctx: Ctx, task: Task) {
  const recorded = await readGate(ctx, task)
  if (recorded && !recorded.settled) {
    await settle(ctx, task, recorded, { app: true })
  }
  return openChosenPullRequest(ctx, task)
}

async function settleApprovedPlanGate(ctx: Ctx, task: Task, force: boolean): Promise<void> {
  const recorded = await readGate(ctx, task)
  if (recorded?.decision === "approved" && !recorded.settled) {
    await settle(ctx, task, recorded, { app: true, force })
  }
}

type FinalizeGateInput = {
  ctx: Ctx
  task: Task
  done: Awaited<ReturnType<typeof record>>
  shipping: boolean
  remark: unknown
  handover?: HandoverChoice
  force?: boolean
  startFresh?: FreshBuildLauncher
}

async function finalizeGateRecord(input: FinalizeGateInput) {
  const { ctx, task, done, shipping, remark, handover, force, startFresh } = input
  const approvedFinal = done.ok && done.data.decision === "approved" && done.data.target === "final"
  if (shipping && !approvedFinal) await clearShipRecord(ctx, task)
  if (!done.ok) return done
  if (approvedFinal) {
    const opened = await finishApprovedFinalGate(ctx, task)
    return opened !== null ? ok({ ...done.data, ...opened }) : done
  }
  const target = done.data.target === "final" ? "final" : "plan"
  if (done.data.decision === "approved" && target === "plan" && handover !== "manual") {
    await settleApprovedPlanGate(ctx, task, force === true)
  }
  const gateId = (await readGate(ctx, task))?.id
  const { trigger, options } = buildGateWakeArgs(done.data.decision, target, {
    remark,
    stage: await requestStage(ctx, task),
    handover,
    gateId,
    startFresh,
  })
  const wake = await wakeTaskSession(ctx, task, trigger, options)
  return ok({ ...done.data, wake })
}

export async function postGate(
  ctx: Ctx,
  id: string,
  body: {
    decision?: unknown
    remark?: unknown
    gateId?: unknown
    revision?: unknown
    /** The version of the stop's page on the person's screen; null when no page was there. */
    pageDigest?: unknown
    without?: unknown
    ship?: unknown
    force?: unknown
    handover?: unknown
  },
  options?: { startFresh?: FreshBuildLauncher },
) {
  if (body.decision !== "approved" && body.decision !== "changes") {
    return err({ code: "bad_args", message: 'expected { decision: "approved" | "changes" }' })
  }
  const shipResult = parseShipChoice(body.ship)
  if (!shipResult.ok) return shipResult
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const elsewhere = await refuseApprovedThere(ctx, task)
  if (!elsewhere.ok) return elsewhere
  const ship = shipResult.data
  const shipping = await isShippingFinalGate(ctx, task, body.decision, ship)
  if (shipping && ship !== undefined) {
    await writeShipRecord(ctx, task, {
      choice: ship,
      ...(ship === "pull-request" ? { state: "opening" as const } : {}),
    })
  }
  const handover = parseHandoverChoice(body.handover)
  // The pick is saved with the decision, so a session outside the App that wakes on it reads both.
  const done = await record(ctx, task, body.decision, {
    gateId: typeof body.gateId === "string" ? body.gateId : undefined,
    revision: typeof body.revision === "string" ? body.revision : undefined,
    page: seenPageOf(body.pageDigest),
    remark: typeof body.remark === "string" ? body.remark : undefined,
    by: "cockpit",
    ...(body.force === true ? { force: true } : {}),
    ...(ship !== undefined ? { ship } : {}),
    ...(handover !== undefined ? { handover } : {}),
  })
  return finalizeGateRecord({
    ctx,
    task,
    done,
    shipping,
    remark: body.remark,
    handover,
    force: body.force === true,
    startFresh: options?.startFresh,
  })
}

/** Wake the task's session to read and fold in completed Plan review findings. */
export async function postWakeReview(ctx: Ctx, id: string) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const work = await planReviewWork(ctx, task)
  const wake = await wakeTaskSession(ctx, task, {
    kind: "review-done",
    point: "plan",
    reviewer: work?.run.name ?? "Reviewer",
    file: work?.file ?? "reviews/plan.md",
    findings: work?.pending.length ?? work?.run.findings ?? 1,
  })
  return ok({ wake })
}
