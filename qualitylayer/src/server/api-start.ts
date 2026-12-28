import { AGENT_OWN } from "../core/agents/model-values.ts"
import { folderDoc } from "../core/docs/names.ts"
import { type GateFile, readGate, settle } from "../core/gate/gate.ts"
import { revisionMatches } from "../core/gate/revision.ts"
import { dropRoute, parseStart, recordRoute, recordStart } from "../core/handoff/start.ts"
import { keyOf } from "../core/task/binding.ts"
import { patchReadme, type Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { postGate } from "./api-gates.ts"
import { locate } from "./api-projects.ts"
import { refuseApprovedThere } from "./one-place.ts"

async function approvedNow(ctx: Ctx, task: Task, gateId: string): Promise<boolean> {
  const settled = await readGate(ctx, task)
  return settled?.id === gateId && settled.decision === "approved"
}

function isMatchingOpenPlanGate(gate: GateFile | null, gateId: unknown): gate is GateFile {
  if (gate === null || typeof gateId !== "string") return false
  return (
    gate.target === folderDoc("plan") &&
    gate.decision === "pending" &&
    gate.settled !== true &&
    gate.id === gateId
  )
}

async function resolveBuildHereGate(
  ctx: Ctx,
  task: Task,
  gateId: unknown,
): Promise<Result<{ gateId: string; session: string }>> {
  const elsewhere = await refuseApprovedThere(ctx, task)
  if (!elsewhere.ok) return elsewhere
  const gate = await readGate(ctx, task)
  if (!isMatchingOpenPlanGate(gate, gateId)) {
    return err({
      code: "bad_args",
      message: "Building in that session needs the open Plan approval.",
    })
  }
  if (!gate.id || !gate.session) {
    return err({
      code: "bad_args",
      message: "The planning session names no session id, so it cannot build on your click.",
    })
  }
  return ok({ gateId: gate.id, session: gate.session })
}

export async function postBuildHere(
  ctx: Ctx,
  id: string,
  body: {
    gateId?: unknown
    revision?: unknown
    pageDigest?: unknown
    compact?: unknown
    agent?: unknown
    remark?: unknown
  },
) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const target = await resolveBuildHereGate(ctx, task, body.gateId)
  if (!target.ok) return target
  const { gateId, session } = target.data
  const routed = await recordRoute(ctx, task, {
    agent: typeof body.agent === "string" ? body.agent : "other",
    orchestrator: AGENT_OWN,
    workers: AGENT_OWN,
    effort: AGENT_OWN,
    where: "here",
    session: keyOf(session),
    gate: gateId,
    ...(body.compact === true ? { compact: true } : {}),
  })
  if (!routed.ok) return routed
  const done = await postGate(ctx, id, {
    decision: "approved",
    gateId,
    ...(typeof body.revision === "string" ? { revision: body.revision } : {}),
    pageDigest: body.pageDigest,
    ...(typeof body.remark === "string" ? { remark: body.remark } : {}),
  }).catch(async (cause: unknown) => {
    if (!(await approvedNow(ctx, task, gateId))) await dropRoute(ctx, task, gateId)
    throw cause
  })
  if (!(await approvedNow(ctx, task, gateId))) {
    await dropRoute(ctx, task, gateId)
    return done
  }
  return done.ok ? ok({ ...done.data, start: routed.data }) : done
}

function hasForbiddenRouteKeys(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    ["session", "gate", "compact"].some((key) => key in body)
  )
}

async function settlePlanBeforeStart(ctx: Ctx, id: string, task: Task): Promise<Result<Task>> {
  const gate = await readGate(ctx, task)
  if (gate?.settled !== true) {
    const valid =
      gate !== null &&
      gate.target === folderDoc("plan") &&
      gate.decision === "approved" &&
      (await revisionMatches(ctx, task, gate.target, gate.revision))
    if (!valid) {
      return err({
        code: "bad_args",
        message: "The current Plan must be approved before recording its build start.",
      })
    }
    const settled = await settle(ctx, task, gate, { app: true })
    if (!settled.ok) return settled
    if (settled.data.decision !== "approved") {
      return err({
        code: "bad_args",
        message: "The Plan must be approved before recording its build start.",
      })
    }
  }
  const reloaded = await locate(ctx, id)
  return reloaded.ok ? ok(reloaded.data.task) : reloaded
}

export async function postStart(ctx: Ctx, id: string, body: unknown) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  if (hasForbiddenRouteKeys(body)) {
    return err({
      code: "bad_args",
      message: "A planner's session is named only by Build in that session.",
    })
  }
  const choice = parseStart(body, ctx.clock.now())
  if (!choice.ok) return choice
  let { task } = found.data
  if (task.stage === "plan") {
    const settled = await settlePlanBeforeStart(ctx, id, task)
    if (!settled.ok) return settled
    task = settled.data
  }
  const recorded = await recordStart(ctx, task, choice.data)
  if (recorded.ok && recorded.data.answers !== undefined)
    await patchReadme(ctx, task, { answers: recorded.data.answers, approvals: null }, "build_start")
  return recorded.ok ? ok({ start: recorded.data }) : recorded
}
