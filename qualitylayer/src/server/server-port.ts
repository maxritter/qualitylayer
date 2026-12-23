// The server's port: which one it tries first, what it says of the one it got, and the two routes
// of Settings › About's Server group. `GET /api/server` is read when the page opens (never on a
// timer); `POST /api/server/restart` moves the server to the port the setting names. Both follow
// the guard of every ordinary App write: loopback, the page's own origin, and the key or a paired
// browser. The pure parts (what a port is, the words) are core/server-port.ts.

import { existsSync } from "node:fs"
import { release } from "node:os"
import { readConfig } from "../core/config.ts"
import { DEFAULT_CONFIG } from "../core/config-values.ts"
import { firstPort, type Screen, screenOf } from "../core/platform.ts"
import { PORT_ENV, parsePort, type ServerPortView } from "../core/server-port.ts"
import type { Ctx, Result } from "../ctx.ts"
import { type GuardConfig, refuse } from "./guard.ts"

/** The first port a server tries, with what chose it. */
export type WantedPort = { port: number; from: ServerPortView["from"]; ignored: string | null }

/**
 * `serve --port` or QUALITYLAYER_PORT for one process, else the setting (WSL starts past the Windows App's range
 * while the setting is the default). A value that is not a port is ignored and named.
 */
export function wantedPort(input: {
  /** The port `serve --port` named. */
  flag?: number | undefined
  setting: number
  env: string | undefined
  screen: Screen
  defaultPort: number
}): WantedPort {
  if (input.flag !== undefined) return { port: input.flag, from: "flag", ignored: null }
  const text = input.env?.trim() ?? ""
  const fromEnv = parsePort(text)
  if (fromEnv !== null) return { port: fromEnv, from: "environment", ignored: null }
  return {
    port: firstPort(input.setting, input.screen, input.defaultPort),
    from: "setting",
    ignored: text === "" ? null : text,
  }
}

/** What the server says of itself once it listens on `port`. */
export function viewOf(wanted: WantedPort, port: number): ServerPortView {
  return { port, wanted: wanted.port, from: wanted.from, ignored: wanted.ignored }
}

/** What the routes need of the running server: how it stands, and how to start it again. */
export type ServerLifecycle = {
  view: () => ServerPortView
  /** Starts a replacement on the setting's port and ends this server; the port it now has and the one it wanted. */
  restart: () => Promise<Result<{ port: number; url: string; wanted: number }>>
}

const headers = { "cache-control": "no-store" }

/** The two routes; null for any other request or when the server has no lifecycle to offer. */
export async function serverPortRoute(
  guard: GuardConfig,
  request: Request,
  lifecycle: ServerLifecycle | undefined,
): Promise<Response | null> {
  if (lifecycle === undefined) return null
  const { pathname } = new URL(request.url)
  const read = pathname === "/api/server" && request.method === "GET"
  const restart = pathname === "/api/server/restart" && request.method === "POST"
  if (!read && !restart) return null
  const refusal = refuse(request, guard, true)
  if (refusal !== null) return new Response(refusal.reason, { status: refusal.status })
  if (read) return Response.json({ ok: true, ...lifecycle.view() }, { headers })
  const result = await lifecycle.restart()
  return result.ok
    ? Response.json({ ok: true, ...result.data }, { headers })
    : Response.json({ ok: false, error: result.error }, { status: 500, headers })
}

/**
 * What a server started now would try first, from this process's setting and environment, and the
 * setting itself. For `app status` when no server runs.
 */
export async function plannedPort(ctx: Ctx): Promise<WantedPort & { setting: number }> {
  const setting = (await readConfig(ctx)).cockpit.port
  const wanted = wantedPort({
    setting,
    env: ctx.env.get(PORT_ENV),
    screen: screenOf({
      os: process.platform,
      release: release(),
      env: ctx.env,
      exists: existsSync,
    }),
    defaultPort: DEFAULT_CONFIG.cockpit.port,
  })
  return { ...wanted, setting }
}
