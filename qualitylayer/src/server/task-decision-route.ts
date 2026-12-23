import { outsideState, sendFromApp } from "../core/integrations/approval-app.ts"
import { WorkflowStateBusy } from "../core/lock-busy.ts"
import { readReviewCandidates, selectReviewCandidate } from "../core/review-candidate.ts"
import { publishStep, publishStepOf } from "../core/ship/publish.ts"
import { publishFacts } from "../core/ship/publish-facts.ts"
import { advance } from "../core/task/machine.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import type { GateKey, ResolvedFactoryRun } from "../factory-contracts.ts"
import { locate } from "./api.ts"
import { refuseArchived } from "./api-projects.ts"
import { errJson, okJson } from "./factory-helpers.ts"
import { factoryPublishLeft } from "./factory-publish-route.ts"
import { body, json } from "./http-result.ts"
import { readArtifactBody } from "./request-body.ts"
import { wakeTaskSession } from "./task-wake.ts"

async function reviewCandidate(ctx: Ctx, task: Task, request: Request) {
  if (request.method === "GET") return json(ok(await readReviewCandidates(ctx, task)))
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  const bytes = await readArtifactBody(request, 16 * 1024)
  let input: unknown
  try {
    input = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return json(err({ code: "bad_args", message: "The review choice must be valid JSON." }))
  }
  return json(await selectReviewCandidate(ctx, task, input))
}

async function factoryGateDecision(ctx: Ctx, task: Task, request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  const raw = await body(request)
  const expectedRevision = typeof raw.expectedRevision === "number" ? raw.expectedRevision : -1
  const inputId = typeof raw.inputId === "string" ? raw.inputId : ""
  const decision = raw.decision
  const gateKey = raw.gateKey as GateKey | undefined
  if (
    expectedRevision < 0 ||
    !inputId ||
    !gateKey ||
    (decision !== "approved" && decision !== "changes-requested")
  ) {
    return errJson(
      400,
      "bad_args",
      "expectedRevision, inputId, gateKey, and decision are required.",
    )
  }
  const res = await advance(ctx, task, {
    expectedRevision,
    inputId,
    event: {
      type: "gate.decided",
      gateKey,
      decision,
      decidedBy: "app",
      ...(typeof raw.remark === "string" ? { remark: raw.remark } : {}),
    },
  })
  if (!res.ok) {
    const status = res.code === "conflict" ? 409 : res.code === "not_found" ? 404 : 400
    return errJson(status, res.code, res.message, {
      ...(res.currentRevision !== undefined ? { currentRevision: res.currentRevision } : {}),
    })
  }
  if (res.applied && !res.duplicate) await wakeForStageGate(ctx, task, res.run, gateKey, raw)
  return okJson({ applied: res.applied, duplicate: res.duplicate, run: res.run })
}

/** The person lets a stage that used up its fix rounds go on: run it again, or fix once more. */
async function factoryRecover(ctx: Ctx, task: Task, request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  const { expectedRevision, inputId, attemptId, action } = await body(request)
  if (
    typeof expectedRevision !== "number" ||
    typeof inputId !== "string" ||
    typeof attemptId !== "string" ||
    (action !== "retry-stage" && action !== "back")
  )
    return errJson(400, "bad_args", "expectedRevision, inputId, attemptId and action are required.")
  const res = await advance(ctx, task, {
    expectedRevision,
    inputId,
    event: { type: "recovery.resolve", attemptId, action },
  })
  if (!res.ok) return errJson(res.code === "conflict" ? 409 : 400, res.code, res.message)
  const stageId = res.run.attempts.find((each) => each.attemptId === attemptId)?.stageId
  if (res.applied && !res.duplicate && stageId)
    await wakeTaskSession(ctx, task, {
      kind: "factory-gate",
      runId: res.run.runId,
      stageId,
      gateId: "recovery",
      decision: "changes-requested",
      remark: action === "back" ? "Fix it once more." : "Run it again.",
    })
  return okJson({ applied: res.applied, duplicate: res.duplicate, run: res.run })
}

/** A decision at a gate other than the final approval wakes the task's agent to go on. */
async function wakeForStageGate(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  gateKey: GateKey,
  raw: Record<string, unknown>,
): Promise<void> {
  const stageId = run.attempts.find((a) => a.attemptId === gateKey.attemptId)?.stageId
  const gate = stageId ? run.pinnedSpec.blueprint.stages[stageId]?.gates[gateKey.gateId] : undefined
  if (!stageId || !gate || gate.final) return
  await wakeTaskSession(ctx, task, {
    kind: "factory-gate",
    runId: run.runId,
    stageId,
    gateId: gateKey.gateId,
    decision: raw.decision === "approved" ? "approved" : "changes-requested",
    ...(typeof raw.remark === "string" && raw.remark.trim() ? { remark: raw.remark.trim() } : {}),
  })
}

/** The Create pull request sheet: GET what it shows, POST one step (`commit`, `push`, `create`) of its click. */
async function publish(ctx: Ctx, task: Task, request: Request): Promise<Response | null> {
  if (request.method === "GET") return json(await publishFacts(ctx, task))
  if (request.method !== "POST") return null
  const open = await refuseArchived(ctx, task, "creating its pull request")
  if (!open.ok) return json(open)
  const input = await body(request)
  const step = publishStepOf(input.step)
  if (step === null)
    return json(err({ code: "bad_args", message: "expected { step: commit | push | create }" }))
  try {
    const result = await publishStep(ctx, task, step, input)
    return json(result.ok ? ok({ result: result.data }) : result)
  } catch (cause) {
    if (!(cause instanceof WorkflowStateBusy)) throw cause
    return json(err({ code: "held", message: "This pull request is being created already." }))
  }
}

const DECISION_ROUTES: Record<
  string,
  (ctx: Ctx, task: Task, request: Request) => Promise<Response | null>
> = {
  "review-candidate": reviewCandidate,
  "factory-gate": factoryGateDecision,
  "factory-publish": factoryPublishLeft,
  publish,
  "factory-recover": factoryRecover,
  "outside-approval": outsideApproval,
}

export async function taskDecisionRoute(
  ctx: Ctx,
  id: string,
  parts: string[],
  request: Request,
  mayChoose: boolean,
) {
  const route = parts[3]
  const handler = parts.length === 4 && route ? DECISION_ROUTES[route] : undefined
  if (!handler) return null
  if (!mayChoose && (route !== "outside-approval" || request.method === "POST")) {
    return new Response("This browser may only watch", { status: 403 })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return json(found)
  return handler(ctx, found.data.task, request)
}

async function outsideApproval(ctx: Ctx, task: Task, request: Request) {
  if (request.method === "GET") return json(ok(await outsideState(ctx, task)))
  if (request.method === "POST") return json(await sendFromApp(ctx, task, await body(request)))
  return null
}
