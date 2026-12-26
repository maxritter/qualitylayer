// HTTP routes and runtime wiring for scheduled build starts (#267).

import { isNativeAgent } from "../core/agents/ids.ts"
import { ownValue } from "../core/own-value.ts"
import {
  BuildScheduler,
  MAX_SCHEDULE_AHEAD_MS,
  type ScheduledBuild,
} from "../core/run/build-schedule.ts"
import type { StartRequest } from "../core/run/contracts.ts"
import { listRuns } from "../core/run/registry.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api.ts"
import { assertBuildWaits, buildStartedElsewhere } from "./build-waits.ts"
import { type GuardConfig, hasKeyHeader } from "./guard.ts"
import { parseRunStart } from "./run-start-request.ts"
import type { RunAttachments } from "./runs.ts"
import { commandMayStart } from "./runs-routes-chat.ts"
import type { Hub } from "./watch.ts"

const MAX_BODY_BYTES = 16_384

export function buildScheduler(
  ctx: Ctx,
  runs: Pick<RunAttachments, "startScheduled">,
  changed: () => void,
): BuildScheduler {
  return new BuildScheduler(ctx, {
    isRunning: (taskId) =>
      listRuns(ctx.home).some(
        (r) =>
          r.status === "running" &&
          r.purpose.kind === "task" &&
          r.purpose.task === taskId &&
          r.purpose.phase !== "planning",
      ),
    buildStarted: (taskId) => buildStartedElsewhere(ctx, taskId),
    start: (entry) => runs.startScheduled(entry.request),
    changed,
  })
}

export function startBuildScheduler(scheduler: BuildScheduler, _hub: Hub): () => void {
  void scheduler.start().catch(() => {})
  return () => scheduler.dispose()
}

function reply(result: Result<unknown>): Response {
  const headers = { "cache-control": "no-store" }
  return result.ok
    ? Response.json({ ok: true, ...(result.data as object) }, { headers })
    : Response.json(
        { ok: false, error: result.error },
        { status: result.error.code === "bad_args" ? 400 : 500, headers },
      )
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return {}
  try {
    const value: unknown = await request.json()
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function validStartAt(ctx: Ctx, value: unknown): Result<number> {
  if (typeof value !== "number" || !Number.isFinite(value))
    return err({ code: "bad_args", message: "Choose a valid start date and time." })
  const now = ctx.clock.now()
  if (value < now - 60_000)
    return err({ code: "bad_args", message: "Start time must be in the future." })
  if (value > now + MAX_SCHEDULE_AHEAD_MS)
    return err({ code: "bad_args", message: "Builds can be scheduled up to 30 days ahead." })
  return ok(Math.round(value))
}

function validWorks(value: unknown): "checkout" | "branch" | "worktree" {
  return value === "branch" || value === "worktree" ? value : "checkout"
}

async function handleScheduleCreate(
  ctx: Ctx,
  scheduler: BuildScheduler,
  body: Record<string, unknown>,
  changedBy?: "command",
): Promise<Result<unknown>> {
  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId) return err({ code: "bad_args", message: "taskId is required." })
  const startAt = validStartAt(ctx, body.startAt)
  if (!startAt.ok) return startAt
  const req = body.request as Partial<StartRequest> | undefined
  if (!req || typeof req !== "object" || typeof req.agent !== "string" || !isNativeAgent(req.agent))
    return err({ code: "bad_args", message: "Choose a supported App agent to schedule a build." })
  const located = await locate(ctx, taskId)
  if (!located.ok) return err({ code: "bad_args", message: located.error.message })
  const { task } = located.data
  const entry: ScheduledBuild = {
    taskId,
    taskSlug: task.slug,
    taskTitle: task.title,
    repoId: task.repoId,
    repoRoot: task.repoRoot,
    agent: req.agent,
    model: typeof body.model === "string" ? body.model : (req.settings?.model ?? ""),
    effort: typeof body.effort === "string" ? body.effort : (req.settings?.effort ?? "high"),
    ...(typeof body.workers === "string" ? { workers: body.workers } : {}),
    works: validWorks(req.works),
    ...(typeof req.branch === "string" ? { branch: req.branch } : {}),
    ...(typeof req.worktreePath === "string" ? { worktreePath: req.worktreePath } : {}),
    startAt: startAt.data,
    createdAt: ctx.clock.now(),
    state: "scheduled",
    changedBy,
    request: {
      ...req,
      agent: req.agent,
      purpose: { kind: "task", task: taskId },
      idempotencyKey: `scheduled:${taskId}:${startAt.data}`,
    } as StartRequest,
  }
  const schedule = await scheduler.schedule(entry)
  return ok({ schedule })
}

async function handleScheduleReschedule(
  ctx: Ctx,
  scheduler: BuildScheduler,
  taskId: string,
  rawStartAt: unknown,
  changedBy?: "command",
): Promise<Result<unknown>> {
  const startAt = validStartAt(ctx, rawStartAt)
  if (!startAt.ok) return startAt
  const schedule = await scheduler.reschedule(taskId, startAt.data, changedBy)
  return schedule
    ? ok({ schedule })
    : err({ code: "bad_args", message: "No scheduled build found for this task." })
}

async function handleScheduleStartNow(
  scheduler: BuildScheduler,
  taskId: string,
  reason?: string,
): Promise<Result<unknown>> {
  const schedule = await scheduler.startNow(taskId, reason)
  return schedule
    ? ok({ schedule })
    : err({ code: "bad_args", message: "No scheduled build found for this task." })
}

async function handleScheduleMutation(
  ctx: Ctx,
  pathname: string,
  scheduler: BuildScheduler,
  body: Record<string, unknown>,
  changedBy?: "command",
): Promise<Result<unknown>> {
  if (pathname === "/api/schedules") return handleScheduleCreate(ctx, scheduler, body)
  const taskId = typeof body.taskId === "string" ? body.taskId.trim() : ""
  if (!taskId) return err({ code: "bad_args", message: "taskId is required." })
  const handlers: Record<string, () => Promise<Result<unknown>>> = {
    "/api/schedules/cancel": async () =>
      ok({ cancelled: await scheduler.cancel(taskId, changedBy && "Cancelled by command") }),
    "/api/schedules/start-now": () =>
      handleScheduleStartNow(scheduler, taskId, changedBy && "Started by command"),
    "/api/schedules/reschedule": () =>
      handleScheduleReschedule(ctx, scheduler, taskId, body.startAt, changedBy),
  }
  const run = handlers[pathname]
  return run ? run() : err({ code: "bad_args", message: "Unknown schedule action." })
}

const SCHEDULE_POST_PATHS = new Set([
  "/api/schedules",
  "/api/schedules/cancel",
  "/api/schedules/reschedule",
  "/api/schedules/start-now",
])

export async function schedulesRoute(
  ctx: Ctx,
  request: Request,
  scheduler: BuildScheduler,
  keyPaired: boolean,
): Promise<Response | null> {
  const url = new URL(request.url)
  if (request.method === "GET" && url.pathname === "/api/schedules") {
    return reply(ok({ schedules: scheduler.list() }))
  }
  if (request.method !== "POST" || !SCHEDULE_POST_PATHS.has(url.pathname)) return null
  if (!keyPaired) {
    return new Response("Only the App and browsers it opened may manage scheduled builds.", {
      status: 403,
    })
  }
  return reply(await handleScheduleMutation(ctx, url.pathname, scheduler, await readJson(request)))
}

const COMMAND_FIELDS: Record<string, readonly string[]> = {
  create: ["taskId", "startAt", "model", "effort", "workers", "request", "replaces"],
  cancel: ["taskId"],
  "start-now": ["taskId"],
  reschedule: ["taskId", "startAt"],
}

/** The request a `build schedule` names, held to what the command line may start now. */
async function commandCreate(ctx: Ctx, scheduler: BuildScheduler, body: Record<string, unknown>) {
  const request = parseRunStart(body.request)
  const { purpose } = request
  if (!commandMayStart(request) || purpose.kind !== "task" || purpose.phase !== undefined)
    return err({ code: "bad_args", message: "Only an approved Plan's build can be scheduled." })
  if (purpose.task !== body.taskId)
    return err({ code: "bad_args", message: "The build belongs to another task." })
  const replaces = scheduler.forTask(purpose.task) !== null
  if (replaces && body.replaces !== true)
    return err({ code: "bad_args", message: "This task has a scheduled build already." })
  await assertBuildWaits(ctx, purpose.task)
  return handleScheduleCreate(ctx, scheduler, { ...body, request }, "command")
}

/** `POST /api/schedules/command/<action>`: `build schedule` and its verbs, with this computer's key alone. */
export async function schedulesCommandRoute(
  ctx: Ctx,
  request: Request,
  scheduler: BuildScheduler,
  guard: GuardConfig,
): Promise<Response | null> {
  const action = /^\/api\/schedules\/command\/([a-z-]+)$/.exec(new URL(request.url).pathname)?.[1]
  if (action === undefined || request.method !== "POST") return null
  if (!hasKeyHeader(request, guard))
    return new Response("Only this computer's command line asks here.", { status: 403 })
  const body = await readJson(request)
  const fields = ownValue(COMMAND_FIELDS, action)
  if (!fields || Object.keys(body).some((key) => !fields.includes(key)))
    return reply(err({ code: "bad_args", message: "Unknown schedule action." }))
  try {
    return reply(
      action === "create"
        ? await commandCreate(ctx, scheduler, body)
        : await handleScheduleMutation(ctx, `/api/schedules/${action}`, scheduler, body, "command"),
    )
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "The build could not be scheduled."
    return reply(err({ code: "bad_args", message }))
  }
}
