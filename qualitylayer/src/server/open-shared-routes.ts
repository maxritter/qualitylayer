// The routes of Open shared: a link or a file is read and shown first, then opened as the person
// chose. Reading and opening are two calls, and only the second one writes.

import { SHARE_PAGE_MAX_BYTES } from "../core/share/limits.ts"
import { readLink } from "../core/share/read-link.ts"
import { shareRefused } from "../core/share/refusal.ts"
import type { OpenedShare, ShareOver } from "../core/share/types.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { withBridge } from "./artifact-bridge.ts"
import { body, json } from "./http-result.ts"
import { openShared, placeIn, previewShared, readShared } from "./open-shared.ts"
import { readArtifactBody } from "./request-body.ts"
import { keepReading, openedOnce, readingOf } from "./share-readings.ts"
import type { ShareCall } from "./share-routes.ts"

/** The page of a link, or the file that came as the request's body. */
async function readRequest({ ctx, request }: ShareCall): Promise<Result<string>> {
  if (request.headers.get("content-type")?.startsWith("text/html")) {
    const bytes = await readArtifactBody(request, SHARE_PAGE_MAX_BYTES)
    return ok(new TextDecoder().decode(bytes))
  }
  const { link, password } = await body(request)
  if (typeof link !== "string") return shareRefused("not_a_link", "Paste a link or choose a file.")
  return readLink(ctx, link, typeof password === "string" ? password : undefined)
}

async function preview(call: ShareCall): Promise<Response> {
  const html = await readRequest(call)
  if (!html.ok) return json(html)
  const read = await readShared(html.data)
  if (!read.ok) return json(read)
  const ticket = keepReading(call.ctx, html.data)
  return json(ok({ ticket, ...(await previewShared(call.ctx, read.data)) }))
}

const gone = () =>
  shareRefused(
    "expired",
    "This page was read a while ago. Paste the link or choose the file again.",
  )

function overOf(value: unknown): ShareOver | undefined {
  const { artifact, task, plan, page } = (value ?? {}) as Record<string, unknown>
  if (typeof plan === "string") return { plan }
  if (typeof page === "string" && typeof task === "string") return { page, task }
  if (typeof artifact !== "string") return undefined
  return { artifact, ...(typeof task === "string" ? { task } : {}) }
}

async function open({ ctx, request, onOpened }: ShareCall): Promise<Result<OpenedShare>> {
  const asked = await body(request)
  const ticket = String(asked.ticket)
  const html = readingOf(ctx, ticket)
  if (html === null) return gone()
  if ((asked.as !== "plan" && asked.as !== "page") || typeof asked.project !== "string")
    return err({ code: "bad_args", message: "Choose what it becomes and in which project." })
  const { as, project } = asked
  const over = overOf(asked.over)
  const opened = await openedOnce(ticket, [project, as, over], async () => {
    const place = await placeIn(ctx, project)
    if (!place.ok) return place
    const read = await readShared(html)
    return read.ok
      ? openShared(ctx, place.data, read.data, { as, ...(over ? { over } : {}) })
      : read
  })
  if (opened.ok) onOpened()
  return opened
}

/** The page as the App's closed frame shows it, before anything is stored. */
async function shownPage(ctx: Ctx, url: URL): Promise<Result<{ html: string }>> {
  const html = readingOf(ctx, url.searchParams.get("ticket") ?? "")
  if (html === null) return gone()
  const read = await readShared(html)
  return read.ok ? ok({ html: withBridge(read.data.page) }) : read
}

/** The page as it came, with its data: New task takes a shared plan along as a file. */
function wholePage(ctx: Ctx, url: URL): Result<{ html: string }> {
  const html = readingOf(ctx, url.searchParams.get("ticket") ?? "")
  return html === null ? gone() : ok({ html })
}

/** `/api/shared/<action>`: look at a link or a file, show its page, take it along, open it. */
export async function openSharedCall(call: ShareCall, action: string | undefined, url: URL) {
  const { method } = call.request
  if (action === "page") return method === "GET" ? json(await shownPage(call.ctx, url)) : null
  if (action === "file") return method === "GET" ? json(wholePage(call.ctx, url)) : null
  if (method !== "POST") return null
  return action === "preview" ? preview(call) : json(await open(call))
}
