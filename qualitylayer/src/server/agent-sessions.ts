// The agent sessions on this computer for Settings › Sessions: `GET /api/agent-sessions` lists them
// with the memory of each one's processes (read when asked, never on a timer), and
// `POST /api/agent-sessions/stop-idle` stops every idle one. The deadline of `sessions.idleStop`
// is armed from the run files the server already watches. The logic is core/run/sessions-view.ts
// and core/run/idle-deadline.ts.

import { basename, sep } from "node:path"
import { readConfig } from "../core/config.ts"
import { FLOW_STEPS, flowStepOf } from "../core/flow.ts"
import { readBuildProgress } from "../core/live/progress.ts"
import { canonicalPath } from "../core/platform.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { IDLE_STOP_MS, IdleDeadline } from "../core/run/idle-deadline.ts"
import { listRuns, readRun } from "../core/run/registry.ts"
import {
  type SessionDescriber,
  sessionsView,
  stopIdleNow,
  stopIfIdle,
} from "../core/run/sessions-view.ts"
import { taskTitle } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { listProjects, locate } from "./api.ts"
import { outsideConversationResponse } from "./conversation.ts"
import type { Hub } from "./watch.ts"

type Described = Awaited<ReturnType<SessionDescriber>>

const taskIdOf = (run: RunRecord): string | null => {
  if (run.task) return run.task
  if (run.purpose.kind === "task") return run.purpose.task
  return run.purpose.kind === "terminal" && run.purpose.context?.kind === "task"
    ? run.purpose.context.task
    : null
}

/** What the session is for, in the words the task rows use. */
function purposeTitle(run: RunRecord): string {
  const { purpose } = run
  if (purpose.kind === "new-task") return taskTitle(purpose.request, purpose.title)
  if (purpose.kind === "artifact") return run.artifactBinding?.title ?? purpose.file
  if (purpose.kind === "factory") return purpose.factory
  return basename(run.cwd)
}

/** The project whose folder holds the session's checkout, for a session that has no task. */
async function projectOfCheckout(ctx: Ctx, run: RunRecord): Promise<Described["project"]> {
  const checkout = canonicalPath(run.sourceCheckout ?? run.cwd)
  const found = (await listProjects(ctx)).find((project) =>
    project.paths.some((path) => {
      const root = canonicalPath(path)
      return checkout === root || checkout.startsWith(root + sep)
    }),
  )
  return found ? { id: found.id, name: found.name } : null
}

/** The workflow step a task stands at, named as the page names it; null outside the three steps (a chat, a finished task). */
export function stepLabel(stage: string): string | null {
  const id = flowStepOf(stage)
  return FLOW_STEPS.find((step) => step.id === id)?.label ?? null
}

export const describeRun =
  (ctx: Ctx): SessionDescriber =>
  async (run) => {
    const taskId = taskIdOf(run)
    if (taskId === null)
      return {
        task: purposeTitle(run),
        taskId: null,
        project: await projectOfCheckout(ctx, run),
        step: null,
      }
    const found = await locate(ctx, taskId)
    if (found.ok)
      return {
        task: found.data.task.title,
        taskId,
        project: { id: found.data.project.id, name: found.data.project.name },
        step: stepLabel(found.data.task.stage),
        // The build's place, read only when the session is working: Implement is the one step that has slices.
        slice: async () => {
          const progress = await readBuildProgress(ctx, found.data.task)
          return progress?.slice == null ? null : { at: progress.slice.at, of: progress.slices }
        },
      }
    return { task: taskId.split("~").at(-1) ?? taskId, taskId, project: null, step: null }
  }

const reply = (body: object, status = 200): Response =>
  Response.json({ ok: status < 400, ...body }, { status, headers: { "cache-control": "no-store" } })

/**
 * The sessions routes; null for any other request. Stopping is the person's own act, so it needs
 * a browser the App opened (`keyPaired`), like the other run controls.
 */
export async function agentSessionsRoute(
  ctx: Ctx,
  request: Request,
  keyPaired: boolean,
): Promise<Response | null> {
  const { pathname } = new URL(request.url)
  const outside = /^\/api\/agent-sessions\/outside\/([^/]+)$/.exec(pathname)
  if (outside && request.method === "GET") {
    const config = await readConfig(ctx)
    return outsideConversationResponse(
      ctx,
      decodeURIComponent(outside[1] as string),
      request,
      keyPaired || config.typeFrom === "anyPaired",
    )
  }
  if (pathname === "/api/agent-sessions" && request.method === "GET")
    return reply(await sessionsView(ctx, describeRun(ctx)))
  if (pathname !== "/api/agent-sessions/stop-idle" || request.method !== "POST") return null
  if (!keyPaired)
    return new Response("Only the App and browsers it opened may stop agents.", { status: 403 })
  return reply({ stopped: await stopIdleNow(ctx) })
}

/** The deadline of this server: `changed` tells the page a session was stopped. */
export function idleDeadline(ctx: Ctx, changed: () => void): IdleDeadline {
  return new IdleDeadline({
    readRun: (id) => readRun(ctx.home, id),
    listRuns: () => listRuns(ctx.home),
    period: async () => {
      const setting = (await readConfig(ctx)).sessions.idleStop
      return setting === "never" ? undefined : IDLE_STOP_MS[setting]
    },
    stop: (run) => stopIfIdle(ctx, run),
    now: () => ctx.clock.now(),
    changed,
  })
}

const RUN_OF_PATH = /[\\/]runs[\\/]([^\\/]+)[\\/]/

/** Hear when a run's files change and look at the sessions that are up. Returns what ends both. */
export function startIdleDeadline(deadline: IdleDeadline, hub: Hub): () => void {
  const unobserve = hub.observe((event) => {
    const run =
      event.type === "run-changed" && event.path ? RUN_OF_PATH.exec(event.path)?.[1] : undefined
    if (run !== undefined) deadline.observe(run)
  })
  deadline.start()
  return () => {
    unobserve()
    deadline.dispose()
  }
}
