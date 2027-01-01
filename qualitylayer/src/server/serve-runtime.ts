import {
  hasEnabledInboundAutomations,
  startInboundFactoryScheduler,
} from "../core/factory-runtime/inbound-scheduler.ts"
import { startRetention } from "../core/retention.ts"
import { PORT_ENV, PORT_TRIES } from "../core/server-port.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { startIdleDeadline } from "./agent-sessions.ts"
import * as api from "./api.ts"
import { automationsWaiting, startAutomations } from "./automations.ts"
import { startBuildScheduler } from "./build-schedule.ts"
import { environmentRuns, startEnvironmentWatch } from "./environment-watch.ts"
import { type AppSocketData, eventSockets, isAgentSocket, isEventSocket } from "./event-socket.ts"
import type { cachingGit } from "./git-cache.ts"
import type { GuardConfig } from "./guard.ts"
import { startKeepAwake } from "./keep-awake.ts"
import { startLimitResume } from "./limit-resume.ts"
import { startLimitTurns } from "./limits.ts"
import { clearLock, cockpitUrl, startServer } from "./lock.ts"
import { hostedSessionRunning, mayStop } from "./machines/idle-rule.ts"
import type { Machines } from "./machines/manager.ts"
import { servedSince } from "./machines/served.ts"
import { watchOrphan } from "./orphan.ts"
import { pullRequestWatched, startPullRequestPoll } from "./pull-request-poll.ts"
import { wakeDeps } from "./pull-request-wake.ts"
import { type Pace, startResourceGuard } from "./resource-guard.ts"
import type { createHandler } from "./serve.ts"
import { handleUpgradeResponse } from "./serve-upgrade.ts"
import type { ServerLifecycle, WantedPort } from "./server-port.ts"
import { viewOf } from "./server-port.ts"
import type { Sessions } from "./sessions.ts"
import { startUpdateWatch } from "./update.ts"
import type { Hub } from "./watch.ts"

/** Start an optional helper: its stop function, or one that does nothing when it cannot start. */
export function attempt(start: () => () => void): () => void {
  try {
    return start()
  } catch {
    return () => {}
  }
}

export function createServerLifecycle(
  ctx: Ctx,
  guard: GuardConfig,
  wanted: WantedPort,
  hooks: { getServer: () => Bun.Server<AppSocketData> | null; endServing: () => void },
): ServerLifecycle {
  let restarting = false
  return {
    view: () => viewOf(wanted, guard.port),
    restart: async () => {
      const current = hooks.getServer()
      if (restarting || current === null)
        return err({ code: "bad_args", message: "The server is already restarting." })
      restarting = true
      await clearLock(ctx, process.pid)
      void current.stop()
      const replacement = await startServer(ctx, undefined, 20_000)
      setTimeout(() => hooks.endServing(), 100)
      return replacement === null
        ? err({
            code: "bad_args",
            message: "The server did not start again. Open the QualityLayer App to start it.",
          })
        : ok({
            port: replacement.port,
            url: cockpitUrl(replacement),
            wanted: replacement.wanted ?? replacement.port,
          })
    },
  }
}

export type BindServerDeps = {
  ctx: Ctx
  guard: GuardConfig
  hub: Hub
  sessions: Sessions
  pace: Pace
  handler: ReturnType<typeof createHandler>
  requestFailed: (ctx: Ctx, error: unknown) => Response
}

function createWebsocketHandlers(
  eventSocket: ReturnType<typeof eventSockets>,
  runs: BindServerDeps["handler"]["runs"],
): Bun.WebSocketHandler<AppSocketData> {
  return {
    open: (ws) => {
      if (isEventSocket(ws)) eventSocket.open(ws)
      else if (isAgentSocket(ws)) void runs.open(ws)
    },
    message: (ws, message) => {
      if (isEventSocket(ws)) eventSocket.message(ws)
      else if (isAgentSocket(ws)) void runs.message(ws, message)
    },
    close: (ws) => {
      if (isEventSocket(ws)) eventSocket.close(ws)
      else if (isAgentSocket(ws)) runs.close(ws)
    },
    drain: (ws) => {
      if (isAgentSocket(ws)) runs.drain(ws)
    },
    maxPayloadLength: 256 * 1024,
    backpressureLimit: 1024 * 1024,
    closeOnBackpressureLimit: true,
  }
}

function createServerFetch(deps: BindServerDeps) {
  return async (request: Request, bun: Bun.Server<AppSocketData>) => {
    const response = await deps.handler(request)
    return handleUpgradeResponse(
      { ctx: deps.ctx, guard: deps.guard, pace: deps.pace, runs: deps.handler.runs },
      request,
      bun,
      response,
    )
  }
}

export function bindBunServer(
  deps: BindServerDeps,
  first: number,
): Bun.Server<AppSocketData> | null {
  const eventSocket = eventSockets(deps.hub, {
    sessions: deps.sessions,
    now: () => deps.ctx.clock.now(),
  })
  const websocket = createWebsocketHandlers(eventSocket, deps.handler.runs)
  const fetch = createServerFetch(deps)
  for (let port = first; port < first + PORT_TRIES; port++) {
    try {
      const server = Bun.serve<AppSocketData>({
        hostname: "127.0.0.1",
        port,
        idleTimeout: 0,
        fetch,
        websocket,
        error: (error) => deps.requestFailed(deps.ctx, error),
      })
      deps.guard.port = server.port ?? port
      return server
    } catch {
      // try next port
    }
  }
  return null
}

export function noFreePortError(first: number) {
  return {
    ok: false as const,
    error: {
      code: "bad_args" as const,
      message: `no free port from ${first} to ${first + PORT_TRIES - 1}. Choose another with qualitylayer settings set cockpit.port <port>, or ${PORT_ENV}=<port> for one start.`,
    },
  }
}

export function startBackgroundServices(deps: {
  ctx: Ctx
  git: ReturnType<typeof cachingGit>
  hub: Hub
  pace: Pace
  handler: ReturnType<typeof createHandler>
  machines: Machines
}): () => void {
  const stoppers = [
    attempt(() => startResourceGuard(deps.ctx, deps.git, deps.pace)),
    attempt(() =>
      startPullRequestPoll(
        deps.ctx,
        deps.hub,
        deps.pace,
        wakeDeps(deps.ctx, (run) => deps.handler.runs.resumeDetached(run)),
      ),
    ),
    attempt(() => startLimitResume(deps.handler.resume, deps.hub)),
    attempt(() => startBuildScheduler(deps.handler.schedules, deps.hub)),
    attempt(() => startLimitTurns(deps.ctx, deps.hub)),
    attempt(() => startIdleDeadline(deps.handler.idleStop, deps.hub)),
    attempt(() => startKeepAwake(deps.ctx, deps.hub)),
    attempt(() => startUpdateWatch(deps.ctx, deps.hub)),
    attempt(() => startEnvironmentWatch(deps.ctx, deps.hub)),
    attempt(() => startRetention(deps.ctx)),
    attempt(() => startAutomations(deps.ctx)),
    attempt(() =>
      startInboundFactoryScheduler(deps.ctx, {
        onActiveTick: async () => {
          const { dispatchInboundAutomationTask, tickAllEnabledInboundAutomations } = await import(
            "../core/factory-runtime/inbound-scheduler.ts"
          )
          await tickAllEnabledInboundAutomations(deps.ctx, (event) =>
            dispatchInboundAutomationTask(deps.ctx, event),
          )
        },
      }),
    ),
  ]
  void deps.machines.start()
  return () => {
    for (const stop of stoppers) stop()
  }
}

export async function waitForServerStop(deps: {
  ctx: Ctx
  hub: Hub
  handler: ReturnType<typeof createHandler>
  idleMinutes: number
  onRegisterEnd: (stop: () => void) => void
}): Promise<void> {
  let idle: ReturnType<typeof setInterval> | undefined
  let stopOrphanWatch = () => {}
  await new Promise<void>((resolve) => {
    const stop = () => resolve()
    deps.onRegisterEnd(stop)
    const every = Number(deps.ctx.env.get("QUALITYLAYER_ORPHAN_CHECK_MS"))
    watchOrphan(deps.ctx, stop, Number.isFinite(every) && every > 0 ? every : undefined).then(
      (end) => {
        stopOrphanWatch = end
      },
      () => {},
    )
    process.once("SIGTERM", stop)
    process.once("SIGINT", stop)
    const idleMs = Math.max(1, deps.idleMinutes) * 60_000
    idle = setInterval(async () => {
      try {
        if (environmentRuns()) return
        const shouldStop = await mayStop({
          pages: () => deps.hub.size,
          terminals: () => deps.handler.runs.size,
          sinceActivityMs: () => Date.now() - deps.hub.lastActivity,
          idleMs,
          openGate: () => api.anyOpenGate(deps.ctx),
          automationWaiting: () => automationsWaiting(deps.ctx),
          inboundAutomationActive: () => hasEnabledInboundAutomations(deps.ctx),
          served: () => servedSince(deps.ctx.home) !== null,
          sessionRunning: () => hostedSessionRunning(deps.ctx.home),
          resumePlanned: () =>
            deps.handler.resume.scheduled().length > 0 ||
            deps.handler.schedules.scheduledCount() > 0,
          pullRequestWatched,
        })
        if (shouldStop) resolve()
      } catch {
        // transient I/O errors are retried at the next tick
      }
    }, 30_000)
  })
  clearInterval(idle)
  stopOrphanWatch()
}

export async function stopBunServerGracefully(server: Bun.Server<AppSocketData>): Promise<void> {
  let grace: ReturnType<typeof setTimeout> | undefined
  try {
    const drained = await Promise.race([
      server.stop().then(() => true),
      new Promise<boolean>((resolve) => {
        grace = setTimeout(() => resolve(false), 1000)
      }),
    ])
    if (!drained) await server.stop(true)
  } finally {
    clearTimeout(grace)
  }
}
