import { createForgePullRequest } from "../core/factory-runtime/forge-adapter.ts"
import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import {
  advanceFactoryRun,
  validateFactoryPublishPreflight,
} from "../core/factory-runtime/reducer.ts"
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

  let createdPrUrl = typeof raw.prUrl === "string" ? raw.prUrl : undefined
  const publishEvent = {
    type: "publish.confirm" as const,
    attemptId,
    gateId,
    approvedHeadDigest,
    outcome: outcome as "done" | "declined",
    decidedBy: "app" as const,
    ...(createdPrUrl ? { prUrl: createdPrUrl } : {}),
  }

  // Validate revision, duplicate inputId, active attempt, final local approval, and candidate
  // digest BEFORE any external forge call so rejected or duplicate requests never create orphan PRs.
  const preflight = await validateFactoryPublishPreflight(ctx, task.runtimeDir, {
    expectedRevision,
    inputId,
    event: publishEvent,
  })
  if (!preflight.ok) {
    const status = preflight.code === "conflict" ? 409 : preflight.code === "not_found" ? 404 : 400
    return errJson(status, preflight.code, preflight.message, {
      ...(preflight.currentRevision !== undefined
        ? { currentRevision: preflight.currentRevision }
        : {}),
    })
  }
  if (preflight.duplicate) {
    return okJson({ applied: false, duplicate: true, run: preflight.run })
  }

  const wantsPrCreate =
    raw.createPr === true ||
    typeof raw.sourceBranch === "string" ||
    typeof raw.targetBranch === "string" ||
    typeof raw.headBranch === "string" ||
    typeof raw.baseBranch === "string" ||
    typeof raw.title === "string" ||
    typeof raw.body === "string"
  if (outcome === "done" && wantsPrCreate && !createdPrUrl) {
    const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
    const prPolicy = run?.pinnedSpec.pr
    const forge = raw.forge === "bitbucket" ? "bitbucket" : (prPolicy?.forge ?? "github")
    const baseBranch =
      typeof raw.targetBranch === "string" && raw.targetBranch.trim()
        ? raw.targetBranch.trim()
        : typeof raw.baseBranch === "string" && raw.baseBranch.trim()
          ? raw.baseBranch.trim()
          : (run?.pinnedSpec.baseBranch ?? "main")
    const headBranch =
      typeof raw.sourceBranch === "string" && raw.sourceBranch.trim()
        ? raw.sourceBranch.trim()
        : typeof raw.headBranch === "string" && raw.headBranch.trim()
          ? raw.headBranch.trim()
          : (task.branch ?? "")
    const title = typeof raw.title === "string" ? raw.title.trim() : task.title
    const prBody = typeof raw.body === "string" ? raw.body : ""
    const reviewers = Array.isArray(raw.reviewers)
      ? raw.reviewers.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
      : (prPolicy?.reviewers?.assign ?? [])
    const targetAttempt = run?.attempts.find((a) => a.attemptId === attemptId)
    const approvedHeadSha =
      targetAttempt?.candidate &&
      approvedHeadDigest === targetAttempt.candidate.combinedDigest &&
      targetAttempt.candidate.headSha
        ? targetAttempt.candidate.headSha
        : approvedHeadDigest
    const prRes = await createForgePullRequest(ctx, {
      repoRoot: task.repoRoot,
      forge,
      baseBranch,
      headBranch,
      approvedHeadSha,
      title,
      body: prBody,
      draft: raw.draft !== undefined ? raw.draft === true : (prPolicy?.draft ?? true),
      reviewers,
      ...(typeof raw.assetBranch === "string" && raw.assetBranch.trim()
        ? { assetBranch: raw.assetBranch.trim() }
        : {}),
    })
    if (!prRes.ok) {
      const status = prRes.code === "head-mismatch" ? 409 : 400
      return errJson(status, prRes.code, prRes.message)
    }
    createdPrUrl = prRes.url
  }

  const res = await advanceFactoryRun(ctx, task.runtimeDir, {
    expectedRevision,
    inputId,
    event: {
      ...publishEvent,
      ...(createdPrUrl ? { prUrl: createdPrUrl } : {}),
    },
  })
  if (!res.ok) {
    const status = res.code === "conflict" ? 409 : res.code === "not_found" ? 404 : 400
    return errJson(status, res.code, res.message, {
      ...(res.currentRevision !== undefined ? { currentRevision: res.currentRevision } : {}),
    })
  }
  return okJson({
    applied: res.applied,
    duplicate: res.duplicate,
    run: res.run,
    ...(createdPrUrl ? { prUrl: createdPrUrl } : {}),
  })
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
