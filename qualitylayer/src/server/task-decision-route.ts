import { createForgePullRequest } from "../core/factory-runtime/forge-adapter.ts"
import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { branchError, prDescription, prRules } from "../core/factory-runtime/pull-request.ts"
import { validateFactoryPublishPreflight } from "../core/factory-runtime/reducer.ts"
import { currentBranch } from "../core/git/repo.ts"
import { outsideState, sendFromApp, targetOf } from "../core/integrations/approval-app.ts"
import { readReviewCandidates, selectReviewCandidate } from "../core/review-candidate.ts"
import { advance } from "../core/task/machine.ts"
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
  return okJson({ applied: res.applied, duplicate: res.duplicate, run: res.run })
}

type PublishRequest = {
  expectedRevision: number
  inputId: string
  attemptId: string
  gateId: string
  approvedHeadDigest: string
  outcome: "done" | "declined"
  createdPrUrl?: string
  raw: Record<string, unknown>
}

function parsePublishRequest(raw: Record<string, unknown>): PublishRequest | null {
  const expectedRevision = typeof raw.expectedRevision === "number" ? raw.expectedRevision : -1
  const inputId = typeof raw.inputId === "string" ? raw.inputId : ""
  const attemptId = typeof raw.attemptId === "string" ? raw.attemptId : ""
  const gateId = typeof raw.gateId === "string" ? raw.gateId : ""
  const approvedHeadDigest =
    typeof raw.approvedHeadDigest === "string" ? raw.approvedHeadDigest : ""
  const outcome = raw.outcome === "done" || raw.outcome === "declined" ? raw.outcome : null
  const missing =
    expectedRevision < 0 || !inputId || !attemptId || !gateId || !approvedHeadDigest || !outcome
  if (missing) return null
  return {
    expectedRevision,
    inputId,
    attemptId,
    gateId,
    approvedHeadDigest,
    outcome,
    createdPrUrl: typeof raw.prUrl === "string" ? raw.prUrl : undefined,
    raw,
  }
}

function shouldCreatePr(req: PublishRequest): boolean {
  if (req.outcome !== "done" || req.createdPrUrl) return false
  const { raw } = req
  return (
    raw.createPr === true ||
    ["sourceBranch", "targetBranch", "headBranch", "baseBranch", "title", "body"].some(
      (k) => typeof raw[k] === "string",
    )
  )
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function reducerErrorResponse(res: {
  code: string
  message: string
  currentRevision?: number
}): Response {
  const status = res.code === "conflict" ? 409 : res.code === "not_found" ? 404 : 400
  return errJson(status, res.code, res.message, {
    ...(res.currentRevision !== undefined ? { currentRevision: res.currentRevision } : {}),
  })
}

async function createPrForPublish(
  ctx: Ctx,
  task: Task,
  req: PublishRequest,
): Promise<{ ok: true; url: string } | { ok: false; response: Response }> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const prPolicy = run?.pinnedSpec.pr
  const forge = req.raw.forge === "bitbucket" ? "bitbucket" : (prPolicy?.forge ?? "github")
  const baseBranch = nonEmptyString(req.raw.targetBranch) ?? ""
  const headBranch = nonEmptyString(req.raw.sourceBranch) ?? ""
  const title = typeof req.raw.title === "string" ? req.raw.title.trim() : task.title
  const prBody = typeof req.raw.body === "string" ? req.raw.body : await prDescription(ctx, task)
  const reviewers = Array.isArray(req.raw.reviewers)
    ? req.raw.reviewers.filter((r): r is string => nonEmptyString(r) !== null)
    : (prPolicy?.reviewers?.assign ?? [])
  const targetAttempt = run?.attempts.find((a) => a.attemptId === req.attemptId)
  const approvedHeadSha =
    targetAttempt?.candidate &&
    req.approvedHeadDigest === targetAttempt.candidate.combinedDigest &&
    targetAttempt.candidate.headSha
      ? targetAttempt.candidate.headSha
      : req.approvedHeadDigest
  const assetBranch = nonEmptyString(req.raw.assetBranch)
  const prRes = await createForgePullRequest(ctx, {
    repoRoot: task.repoRoot,
    forge,
    baseBranch,
    headBranch,
    approvedHeadSha,
    title,
    body: prBody,
    draft: req.raw.draft !== undefined ? req.raw.draft === true : (prRules(run)?.draft ?? true),
    reviewers,
    ...(assetBranch ? { assetBranch } : {}),
  })
  if (!prRes.ok) {
    return {
      ok: false,
      response: errJson(prRes.code === "head-mismatch" ? 409 : 400, prRes.code, prRes.message),
    }
  }
  return { ok: true, url: prRes.url }
}

async function factoryPublishConfirm(ctx: Ctx, task: Task, request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  const parsed = parsePublishRequest(await body(request))
  if (!parsed) {
    return errJson(
      400,
      "bad_args",
      "expectedRevision, inputId, attemptId, gateId, approvedHeadDigest, and outcome are required.",
    )
  }

  if (shouldCreatePr(parsed)) {
    const run = await readTaskFactoryRun(ctx, task.runtimeDir)
    const target = run?.pinnedSpec.pr?.target
    const base =
      nonEmptyString(parsed.raw.targetBranch) ??
      nonEmptyString(parsed.raw.baseBranch) ??
      (typeof target === "string"
        ? target
        : target
          ? nonEmptyString(run?.parameters[target.param]?.value)
          : undefined) ??
      run?.pinnedSpec.baseBranch ??
      "main"
    const head =
      nonEmptyString(parsed.raw.sourceBranch) ??
      nonEmptyString(parsed.raw.headBranch) ??
      task.branch ??
      (await currentBranch(ctx, task.repoRoot)) ??
      ""
    const invalid = branchError(head, base)
    if (invalid) return errJson(400, "bad_args", invalid)
    parsed.raw.sourceBranch = head
    parsed.raw.targetBranch = base
  }
  let createdPrUrl = parsed.createdPrUrl
  const publishEvent = {
    type: "publish.confirm" as const,
    attemptId: parsed.attemptId,
    gateId: parsed.gateId,
    approvedHeadDigest: parsed.approvedHeadDigest,
    outcome: parsed.outcome,
    decidedBy: "app" as const,
    ...(createdPrUrl ? { prUrl: createdPrUrl } : {}),
  }

  // Validate revision, duplicate inputId, active attempt, final local approval, and candidate
  // digest BEFORE any external forge call so rejected or duplicate requests never create orphan PRs.
  const preflight = await validateFactoryPublishPreflight(ctx, task.runtimeDir, {
    expectedRevision: parsed.expectedRevision,
    inputId: parsed.inputId,
    event: publishEvent,
  })
  if (!preflight.ok) return reducerErrorResponse(preflight)
  if (preflight.duplicate) {
    return okJson({ applied: false, duplicate: true, run: preflight.run })
  }

  if (shouldCreatePr(parsed)) {
    const pr = await createPrForPublish(ctx, task, parsed)
    if (!pr.ok) return pr.response
    createdPrUrl = pr.url
  }

  const res = await advance(ctx, task, {
    expectedRevision: parsed.expectedRevision,
    inputId: parsed.inputId,
    event: {
      ...publishEvent,
      ...(createdPrUrl ? { prUrl: createdPrUrl } : {}),
    },
  })
  if (!res.ok) return reducerErrorResponse(res)
  return okJson({
    applied: res.applied,
    duplicate: res.duplicate,
    run: res.run,
    ...(createdPrUrl ? { prUrl: createdPrUrl } : {}),
  })
}

const DECISION_ROUTES: Record<
  string,
  (ctx: Ctx, task: Task, request: Request) => Promise<Response | null>
> = {
  "review-candidate": reviewCandidate,
  "factory-gate": factoryGateDecision,
  "factory-publish": factoryPublishConfirm,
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
  if (request.method === "GET")
    return json(
      ok(await outsideState(ctx, task, targetOf(new URL(request.url).searchParams.get("target")))),
    )
  if (request.method === "POST")
    return json(await sendFromApp(ctx, task, targetOf((await body(request)).target)))
  return null
}
