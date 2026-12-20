import { advanceFactoryRun } from "../core/factory-runtime/reducer.ts"
import { outsideState, sendFromApp, targetOf } from "../core/integrations/approval-app.ts"
import { readReviewCandidates, selectReviewCandidate } from "../core/review-candidate.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import type { GateKey } from "../factory-contracts.ts"
import { locate } from "./api.ts"
import { errJson, okJson } from "./factory-helpers.ts"
import { body, json } from "./http-result.ts"
import { readArtifactBody } from "./request-body.ts"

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
  const res = await advanceFactoryRun(ctx, task.runtimeDir, {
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
  return okJson({ applied: res.applied, duplicate: res.duplicate, run: res.run })
}

async function factoryPublishConfirm(ctx: Ctx, task: Task, request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  const raw = await body(request)
  const expectedRevision = typeof raw.expectedRevision === "number" ? raw.expectedRevision : -1
  const inputId = typeof raw.inputId === "string" ? raw.inputId : ""
  const attemptId = typeof raw.attemptId === "string" ? raw.attemptId : ""
  const gateId = typeof raw.gateId === "string" ? raw.gateId : ""
  const approvedHeadDigest =
    typeof raw.approvedHeadDigest === "string" ? raw.approvedHeadDigest : ""
  const outcome = raw.outcome === "done" || raw.outcome === "declined" ? raw.outcome : null
  if (
    expectedRevision < 0 ||
    !inputId ||
    !attemptId ||
    !gateId ||
    !approvedHeadDigest ||
    !outcome
  ) {
    return errJson(
      400,
      "bad_args",
      "expectedRevision, inputId, attemptId, gateId, approvedHeadDigest, and outcome are required.",
    )
  }
  const res = await advanceFactoryRun(ctx, task.runtimeDir, {
    expectedRevision,
    inputId,
    event: {
      type: "publish.confirm",
      attemptId,
      gateId,
      approvedHeadDigest,
      outcome,
      decidedBy: "app",
      ...(typeof raw.prUrl === "string" ? { prUrl: raw.prUrl } : {}),
    },
  })
  if (!res.ok) {
    const status = res.code === "conflict" ? 409 : res.code === "not_found" ? 404 : 400
    return errJson(status, res.code, res.message, {
      ...(res.currentRevision !== undefined ? { currentRevision: res.currentRevision } : {}),
    })
  }
  return okJson({ applied: res.applied, duplicate: res.duplicate, run: res.run })
}

export async function taskDecisionRoute(
  ctx: Ctx,
  id: string,
  parts: string[],
  request: Request,
  mayChoose: boolean,
) {
  const route = parts[3]
  const handled =
    route === "review-candidate" ||
    route === "outside-approval" ||
    route === "factory-gate" ||
    route === "factory-publish"
  if (parts.length !== 4 || !handled) return null
  if (!mayChoose && (route !== "outside-approval" || request.method === "POST"))
    return new Response("This browser may only watch", { status: 403 })
  const found = await locate(ctx, id)
  if (!found.ok) return json(found)
  const { task } = found.data
  if (route === "review-candidate") return reviewCandidate(ctx, task, request)
  if (route === "factory-gate") return factoryGateDecision(ctx, task, request)
  if (route === "factory-publish") return factoryPublishConfirm(ctx, task, request)
  return outsideApproval(ctx, task, request)
}

async function outsideApproval(ctx: Ctx, task: Task, request: Request) {
  if (request.method === "GET")
    return json(
      ok(await outsideState(ctx, task, targetOf(new URL(request.url).searchParams.get("target")))),
    )
  if (request.method === "POST")
    return json(await sendFromApp(ctx, task, targetOf((await body(request)).target)))
  return null
}
