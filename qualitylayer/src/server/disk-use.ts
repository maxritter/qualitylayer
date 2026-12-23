// The Disk use row of Settings › About: `GET /api/disk-use` measures the QualityLayer home when the
// page asks (one walk, never a timer), and `POST /api/disk-use/reveal` shows the home in the file
// manager, as Open and Reveal do on a task's files. Both follow the guard of every ordinary App
// write: loopback, the page's own origin, and the key or a paired browser.

import { homedir } from "node:os"
import { homeWords, measureFolder } from "../core/disk-use.ts"
import type { Ctx } from "../ctx.ts"
import { type GuardConfig, refuse } from "./guard.ts"
import { type Opener, openFile, systemOpener } from "./open-file.ts"

const headers = { "cache-control": "no-store" }

/** The two disk-use routes; null for any other request. `opener` is replaced by a test. */
export async function diskUseRoute(
  ctx: Ctx,
  guard: GuardConfig,
  request: Request,
  opener: Opener = systemOpener(ctx.env),
): Promise<Response | null> {
  const { pathname } = new URL(request.url)
  const measure = pathname === "/api/disk-use" && request.method === "GET"
  const reveal = pathname === "/api/disk-use/reveal" && request.method === "POST"
  if (!measure && !reveal) return null
  const refusal = refuse(request, guard, true)
  if (refusal !== null) return new Response(refusal.reason, { status: refusal.status })
  if (measure) {
    const size = await measureFolder(ctx.home)
    return Response.json({ ok: true, ...size, path: homeWords(ctx.home, homedir()) }, { headers })
  }
  const result = await openFile("folder", ctx.home, opener.platform, opener.run)
  return result.ok
    ? Response.json({ ok: true }, { headers })
    : Response.json({ ok: false, error: result.error }, { status: 500, headers })
}
