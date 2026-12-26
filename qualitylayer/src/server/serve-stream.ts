import { readConfig, type Theme } from "../core/config.ts"
import { appPointer } from "../core/install/where.ts"
import type { Ctx } from "../ctx.ts"
import { FAVICON } from "../ui/brand/mark.ts"
import { type EventAccess, watchEventSession } from "./event-socket.ts"
import { sessionOf } from "./guard.ts"
import { MACHINE_FRAME_SOURCES } from "./machines/store.ts"
import { type Sessions, sessionCookie } from "./sessions.ts"
import { createStaticAssets } from "./static-assets.ts"
import { routeChunks } from "./ui/route-chunks.generated.js"
import {
  UI_CSS_PATH,
  UI_DIFFS_PATH,
  UI_DIFFS_WORKER_PATH,
  UI_FRAGMENTS_PATH,
  UI_JS_PATH,
  UI_MERMAID_PATH,
  UI_TERMINAL_FONTS,
  UI_TERMINAL_PATH,
  UI_TOUR_PATH,
} from "./ui-assets.ts"
import type { Hub } from "./watch.ts"

const SHELL_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  `frame-src blob: data: ${MACHINE_FRAME_SOURCES}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  // The session cookie reaches this page from any local port, so no page may show it in a frame.
  "frame-ancestors 'none'",
].join("; ")

const indexHtml = (theme: Theme, app: boolean) => `<!doctype html>
<html lang="en"${app ? ' data-app="1"' : ""}${theme === "system" ? "" : ` data-theme="${theme}" class="${theme === "dark" ? "dark" : ""}"`}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>QualityLayer</title>
<link rel="icon" href="${FAVICON}">
<link rel="stylesheet" href="/app.css">
</head>
<body>
<div id="root"></div>
<script type="module" src="/app.js"></script>
</body>
</html>
`

const asset = createStaticAssets().serve

const STATIC_ASSET_ROUTES: Record<string, [path: string, type: string]> = {
  "/app.js": [UI_JS_PATH, "text/javascript; charset=utf-8"],
  "/mermaid.js": [UI_MERMAID_PATH, "text/javascript; charset=utf-8"],
  "/fragments.js": [UI_FRAGMENTS_PATH, "text/javascript; charset=utf-8"],
  "/terminal.js": [UI_TERMINAL_PATH, "text/javascript; charset=utf-8"],
  "/diffs.js": [UI_DIFFS_PATH, "text/javascript; charset=utf-8"],
  "/diffs-worker.js": [UI_DIFFS_WORKER_PATH, "text/javascript; charset=utf-8"],
  "/app.css": [UI_CSS_PATH, "text/css; charset=utf-8"],
  "/tour.js": [UI_TOUR_PATH, "text/javascript; charset=utf-8"],
}

/** A saved local link opens its destination; authentication stays with the session cookie. */
async function pairBrowser(request: Request, sessions: Sessions, token: string): Promise<Response> {
  const code = new URL(request.url).pathname.slice("/pair/".length)
  const redeemed = sessions.redeem(code)
  if (redeemed === null) {
    return new Response(null, {
      status: 302,
      headers: {
        location: "/?in=browser",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    })
  }
  const held = sessionOf(request, token)
  const query = new URL(request.url).searchParams
  const inApp = query.get("in") === "app"
  const id = await sessions.reuse(
    held,
    redeemed.keyPaired,
    inApp || redeemed.remember ? "interactive" : "cli",
  )
  const updated = query.get("updated")
  const forward = updated !== null && /^[0-9A-Za-z.+-]{1,40}$/.test(updated) ? updated : null
  const location = inApp
    ? `/?in=app${forward !== null ? `&updated=${forward}` : ""}`
    : query.get("in") === "browser"
      ? "/?in=browser"
      : "/"
  return new Response(null, {
    status: 302,
    headers: {
      location,
      "set-cookie": sessionCookie(id, redeemed.remember, token),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  })
}

export async function serveStaticShell(
  ctx: Ctx,
  request: Request,
  path: string,
  sessions: Sessions,
  token: string,
): Promise<Response> {
  if (path.startsWith("/pair/") && request.method === "GET")
    return pairBrowser(request, sessions, token)
  const chunk = routeChunks.get(path)
  if (chunk) return asset(request, chunk, "text/javascript; charset=utf-8")
  const fixed = STATIC_ASSET_ROUTES[path]
  if (fixed !== undefined) return asset(request, fixed[0], fixed[1])
  if (path.startsWith("/terminal-fonts/")) {
    const font = UI_TERMINAL_FONTS.get(path.slice("/terminal-fonts/".length))
    return font === undefined
      ? new Response("not found", { status: 404 })
      : asset(request, font, "font/woff2")
  }
  const app = await ctx.fs.exists(appPointer(ctx))
  return new Response(indexHtml((await readConfig(ctx)).theme, app), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": SHELL_CSP,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  })
}

export const SSE_BUFFER_BYTES = 64 * 1024

type StreamState = {
  closed: boolean
  unsubscribe: () => void
  keepAlive: ReturnType<typeof setInterval> | undefined
  authority: ReturnType<typeof watchEventSession> | undefined
}

function closeStreamState(
  state: StreamState,
  controller: ReadableStreamDefaultController<Uint8Array>,
  request: Request,
  aborted: () => void,
) {
  if (state.closed) return
  state.closed = true
  state.unsubscribe()
  state.authority?.stop()
  clearInterval(state.keepAlive)
  request.signal.removeEventListener("abort", aborted)
  try {
    controller.close()
  } catch {
    /* A cancelled reader is already closed. */
  }
}

function enqueueStreamBytes(
  state: StreamState,
  controller: ReadableStreamDefaultController<Uint8Array>,
  finish: () => void,
  bytes: Uint8Array,
) {
  if (state.closed || (state.authority !== undefined && !state.authority.valid())) return
  if (bytes.byteLength > (controller.desiredSize ?? 0)) {
    finish()
    return
  }
  try {
    controller.enqueue(bytes)
  } catch {
    finish()
  }
}

function startEventStream<E extends { type: string }>(
  state: StreamState,
  controller: ReadableStreamDefaultController<Uint8Array>,
  request: Request,
  hub: Hub<E>,
  hooks: { finish: () => void; browser?: { access: EventAccess; session: string | null } },
) {
  const encoder = new TextEncoder()
  const enqueue = (bytes: Uint8Array) => enqueueStreamBytes(state, controller, hooks.finish, bytes)
  const send = (event: unknown) => enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
  state.unsubscribe = hub.subscribe(send, hooks.finish)
  const aborted = () => hooks.finish()
  request.signal.addEventListener("abort", aborted, { once: true })
  if (request.signal.aborted) {
    hooks.finish()
    return aborted
  }
  if (hooks.browser) {
    state.authority = watchEventSession(hooks.browser.access, hooks.browser.session, hooks.finish)
    if (state.closed) {
      state.authority.stop()
      return aborted
    }
  }
  send({ type: "hello" })
  if (!state.closed)
    state.keepAlive = setInterval(() => enqueue(encoder.encode(": keep-alive\n\n")), 25_000)
  return aborted
}

export function eventStreamResponse<E extends { type: string }>(
  request: Request,
  hub: Hub<E>,
  browser?: { access: EventAccess; session: string | null },
): Response {
  const state: StreamState = {
    closed: false,
    unsubscribe: () => {},
    keepAlive: undefined,
    authority: undefined,
  }
  let finish = () => {}
  const readable = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        let aborted = () => {}
        finish = () => closeStreamState(state, controller, request, aborted)
        aborted = startEventStream(state, controller, request, hub, { finish, browser })
      },
      cancel() {
        finish()
      },
    },
    { highWaterMark: SSE_BUFFER_BYTES, size: (bytes) => bytes?.byteLength ?? 0 },
  )
  return new Response(readable, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    },
  })
}
