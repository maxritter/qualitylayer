import { createHash } from "node:crypto"
import { isNativeAgent } from "../core/agents/ids.ts"
import { installedPlanners } from "../core/board/planners.ts"
import { readConfig } from "../core/config.ts"
import { type RepoRef, resolveRepo } from "../core/paths.ts"
import type { StartRequest } from "../core/run/contracts.ts"
import { nativeWorktree } from "../core/run/worktree.ts"
import { createTask, registerProject } from "../core/task/store.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import {
  claimRemoteDispatch,
  type RemoteDispatchRecord,
  readRemoteDispatch,
  updateRemoteDispatch,
} from "./board-remote-store.ts"
import { manageTask } from "./board-tasks.ts"
import { crashLine } from "./crash.ts"
import type { GuardConfig } from "./guard.ts"
import { json } from "./http-result.ts"
import { projectDirectory } from "./projects-folders.ts"
import { readArtifactBody } from "./request-body.ts"
import type { RunAttachments } from "./runs.ts"
import type { Hub } from "./watch.ts"

export type RemoteBoardDeps = {
  ctx: Ctx
  checked: GuardConfig
  hub: Hub
  runs: RunAttachments
}

const MAX_DISPATCH_BODY = 512 * 1024
const MAX_CONTEXT_BYTES = 256 * 1024

export function ctxAt(ctx: Ctx, cwd: string): Ctx {
  return { ...ctx, env: { cwd: () => cwd, get: (k) => ctx.env.get(k) } }
}

async function validateBranchName(ctx: Ctx, cwd: string, branch: string): Promise<string> {
  const trimmed = branch.trim()
  if (!trimmed || trimmed.startsWith("-") || trimmed.length > 200 || /[\0\s]/.test(trimmed)) {
    throw new Error("Choose a valid Git branch name.")
  }
  const checked = await ctx.git.run(cwd, ["check-ref-format", "--branch", trimmed])
  if (checked.code !== 0 || checked.stdout.trim() !== trimmed) {
    throw new Error(`Invalid Git branch name: ${trimmed}`)
  }
  return trimmed
}

type DispatchInput = {
  idempotencyKey: string
  checkout: string
  branch: string
  agent: string
  cardId: string
  title: string
  contextMarkdown: string
  from?: string
  model?: string
  effort?: string
}

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "")

function requiredText(value: unknown, max: number, message: string) {
  const text = trimmed(value)
  if (!text || text.length > max) throw new Error(message)
  return text
}

function optionalText(value: unknown, max: number) {
  const text = trimmed(value)
  return text.length > 0 && text.length <= max ? text : undefined
}

async function installedAgent(ctx: Ctx, value: unknown) {
  const agent = trimmed(value)
  if (!isNativeAgent(agent)) throw new Error("Select a valid planning agent.")
  const [agents, config] = await Promise.all([installedPlanners(ctx), readConfig(ctx)])
  if (!config.agents[agent].enabled || !agents.includes(agent)) {
    throw new Error(`Agent "${agent}" is not installed or enabled on this machine.`)
  }
  return agent
}

async function parseDispatchInput(
  ctx: Ctx,
  request: Request,
): Promise<{
  input: DispatchInput
  repo: RepoRef
}> {
  const bytes = await readArtifactBody(request, MAX_DISPATCH_BODY)
  const raw = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>

  const idempotencyKey = requiredText(raw.idempotencyKey, 128, "Provide a valid idempotencyKey.")
  const rawCheckout = typeof raw.checkout === "string" ? raw.checkout.trim() : ""
  if (!rawCheckout) throw new Error("Choose a repository checkout on this machine.")
  const checkoutDir = await projectDirectory(rawCheckout)
  const repoRes = await resolveRepo(ctxAt(ctx, checkoutDir))
  if (!repoRes.ok) throw new Error(repoRes.error.message)

  const branch = await validateBranchName(
    ctx,
    repoRes.data.root,
    typeof raw.branch === "string" ? raw.branch : "",
  )

  const agent = await installedAgent(ctx, raw.agent)
  const cardId = requiredText(raw.cardId, 64, "Provide a valid cardId.")
  const title = requiredText(raw.title, 200, "Provide a valid card title.")
  const contextMarkdown = typeof raw.contextMarkdown === "string" ? raw.contextMarkdown : ""
  if (Buffer.byteLength(contextMarkdown) > MAX_CONTEXT_BYTES) {
    throw new Error("Board context exceeds the 256 KB transfer limit.")
  }
  const from = optionalText(raw.from, 200)
  const model = optionalText(raw.model, 120)
  const effort = optionalText(raw.effort, 40)

  return {
    input: {
      idempotencyKey,
      checkout: repoRes.data.root,
      branch,
      agent,
      cardId,
      title,
      contextMarkdown,
      from,
      model,
      effort,
    },
    repo: repoRes.data,
  }
}

/**
 * A start that failed leaves nothing on this machine: a retry comes with a new key and makes its own
 * worktree and task, so the failed attempt's would stay behind as a stray task in Plan.
 */
async function removeFailedStart(
  ctx: Ctx,
  checkout: string,
  made: { worktree?: { cwd: string; branch: string }; task?: string },
) {
  if (made.task) await manageTask(ctx, "delete-task", made.task).catch(() => {})
  if (made.worktree) {
    // Best effort: the receipt must still reach "failed" so the laptop offers Retry start.
    try {
      await ctx.git.run(checkout, ["worktree", "remove", "--force", "--", made.worktree.cwd])
      await ctx.git.run(checkout, ["branch", "-D", "--", made.worktree.branch])
    } catch (cause) {
      crashLine(ctx.home, "task", cause)
    }
  }
}

async function runRemoteDispatchJob(
  deps: RemoteBoardDeps,
  repo: RepoRef,
  input: DispatchInput,
): Promise<void> {
  const { ctx, hub, runs } = deps
  const made: { worktree?: { cwd: string; branch: string }; task?: string } = {}
  try {
    // 1. Refresh origin/<branch> without modifying the main checkout
    const remoteExists = await ctx.git.run(repo.root, ["remote", "get-url", "origin"])
    if (remoteExists.code === 0 && remoteExists.stdout.trim().length > 0) {
      const fetched = await ctx.git.run(repo.root, ["fetch", "origin", "--", input.branch])
      if (fetched.code !== 0) {
        throw new Error(
          `Could not fetch origin/${input.branch}: ${fetched.stderr.trim() || "git fetch failed"}`,
        )
      }
    }
    const baseRef = `origin/${input.branch}`
    const refCheck = await ctx.git.run(repo.root, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${baseRef}^{commit}`,
    ])
    if (refCheck.code !== 0) {
      throw new Error(
        `Remote branch ${baseRef} was not found on this machine. Push the branch or choose another branch.`,
      )
    }

    // 2. Create isolated worktree off origin/<branch> (preserves git-crypt and never touches main checkout)
    const runSlug = createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 24)
    const worktree = await nativeWorktree(ctx, repo.root, runSlug, input.title, { baseRef })
    made.worktree = worktree

    // 3. Register the new worktree path immediately so linkedTask, remote-status, and deep links resolve
    const wtCtx = ctxAt(ctx, worktree.cwd)
    const wtRepoRes = await resolveRepo(wtCtx)
    if (!wtRepoRes.ok) throw new Error(wtRepoRes.error.message)
    const wtRepo = wtRepoRes.data
    await registerProject(wtCtx, wtRepo)

    // 4. Create the QualityLayer task inside the new worktree
    const task = await createTask(wtCtx, wtRepo, input.title, {
      title: input.title,
      answers: "app",
      approvals: "app",
      board: { id: input.cardId, ...(input.from ? { from: input.from } : {}) },
    })
    const taskRef = `${task.repoId}~${task.slug}`
    made.task = taskRef

    // 5. Launch planner in the worktree (works: "checkout" since worktree is already isolated)
    const config = await readConfig(ctx)
    if (!isNativeAgent(input.agent)) throw new Error("Invalid planning agent.")
    const defaults = config.planning.defaults[input.agent]
    const request: StartRequest = {
      agent: input.agent,
      purpose: { kind: "task", task: taskRef, phase: "planning" },
      cwd: wtRepo.root,
      idempotencyKey: input.idempotencyKey,
      works: "checkout",
      mode: "plain",
      settings: {
        answers: "app",
        ...(input.agent === "pi"
          ? {}
          : {
              model: input.model ?? defaults.model,
              effort: (input.effort ?? defaults.effort) as typeof defaults.effort,
            }),
      },
    }
    const attachments = input.contextMarkdown
      ? [{ name: "board-context.md", bytes: new TextEncoder().encode(input.contextMarkdown) }]
      : []
    const outcome = await runs.startScheduled(request, attachments)
    if (outcome.status === "failed") {
      await removeFailedStart(ctx, repo.root, made)
      await updateRemoteDispatch(ctx, input.idempotencyKey, {
        status: "failed",
        error: outcome.error || "Planner failed to start.",
      })
      hub.publish({ type: "task-changed" })
      return
    }

    await updateRemoteDispatch(ctx, input.idempotencyKey, {
      status: "started",
      repoId: task.repoId,
      task: taskRef,
      worktreePath: wtRepo.root,
      worktreeBranch: worktree.branch,
      runId: outcome.id,
    })
    hub.publish({ type: "task-changed", path: task.dir })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Could not start remote board task."
    crashLine(ctx.home, "task", cause)
    await removeFailedStart(ctx, repo.root, made)
    await updateRemoteDispatch(ctx, input.idempotencyKey, {
      status: "failed",
      error: message,
    })
    hub.publish({ type: "task-changed" })
  }
}

function jsonStatus(data: object, status: number): Response {
  return Response.json({ ok: true, ...data }, { status, headers: { "cache-control": "no-store" } })
}

export async function handleDispatchPost(
  deps: RemoteBoardDeps,
  request: Request,
): Promise<Response> {
  try {
    const { input, repo } = await parseDispatchInput(deps.ctx, request)
    const claimed = await claimRemoteDispatch(deps.ctx, input.idempotencyKey, {
      checkout: input.checkout,
      branch: input.branch,
      agent: input.agent,
      cardId: input.cardId,
      title: input.title,
    })
    if (claimed.existing) {
      const status = claimed.record.status === "pending" ? 202 : 200
      return jsonStatus(claimed.record, status)
    }
    void runRemoteDispatchJob(deps, repo, input)
    return jsonStatus(claimed.record, 202)
  } catch (cause) {
    return json(
      err({
        code: "bad_args",
        message: cause instanceof Error ? cause.message : "Invalid remote dispatch request.",
      }),
    )
  }
}

export async function handleDispatchGet(ctx: Ctx, url: URL): Promise<Response> {
  const key = url.searchParams.get("key")?.trim() ?? ""
  if (!key) {
    return json(err({ code: "bad_args", message: "Provide a dispatch key to query." }))
  }
  const found: RemoteDispatchRecord | null = await readRemoteDispatch(ctx, key)
  if (!found) {
    return json(err({ code: "no_task", message: "No dispatch receipt found for this key." }))
  }
  return json(ok(found))
}
