// The routes of Share and Open shared. A share holds a password and the address that takes a page
// over, so the App's own browser reads and makes it, never one that only watches.

import { exportName } from "../core/export/prepare.ts"
import type { ExportFile } from "../core/export/types.ts"
import { sha256 } from "../core/share/digest.ts"
import { vetReceived } from "../core/share/disarm.ts"
import { onForeignPage } from "../core/share/foreign.ts"
import { withoutKeys } from "../core/share/keys.ts"
import { shareRefused } from "../core/share/refusal.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import { body, json } from "./http-result.ts"
import { openSharedCall } from "./open-shared-routes.ts"
import { ArtifactBodyError } from "./request-body.ts"
import { type FileAsk, sharedFile, sharePage, shareState } from "./share.ts"
import { accountRoute } from "./share-account-routes.ts"
import type { ShareTarget } from "./share-page.ts"
import { targetOfFile, targetOfStop } from "./share-target.ts"

export type ShareCall = { ctx: Ctx; request: Request; mayChange: boolean; onOpened: () => void }

/**
 * `artifacts/<file>/share[/file|/received]` of a task or a project, and `share/<step>[/file|/received]`
 * of a task.
 */
const SHARE =
  /^\/api\/(tasks|projects)\/([^/]+)\/(?:artifacts\/([^/]+)\/share|share\/([a-z0-9-]+))(?:\/(file|received))?$/

const OPENING = /^\/api\/shared\/(preview|open|page|file)$/

async function targetOf(ctx: Ctx, path: RegExpExecArray): Promise<Result<ShareTarget>> {
  const [, scope, id = "", file, step = ""] = path
  if (file !== undefined)
    return targetOfFile(ctx, scope === "tasks" ? "task" : "project", id, decodeURIComponent(file))
  if (scope !== "tasks") return err({ code: "bad_args", message: "Only a task has steps." })
  const found = await locate(ctx, decodeURIComponent(id))
  return found.ok ? targetOfStop(ctx, found.data.task, step) : found
}

/** The HTML export that carries its source, as the App hands any export to the browser. */
async function exportedFile(
  ctx: Ctx,
  target: ShareTarget,
  choice: FileAsk,
): Promise<Result<ExportFile>> {
  const page = await sharedFile(ctx, target, { ...choice, asks: true })
  if (!page.ok) return page
  const { html, title, warning } = page.data
  return ok({
    name: `${exportName(title)}.html`,
    type: "text/html;charset=utf-8",
    base64: Buffer.from(html).toString("base64"),
    ...(warning ? { warning } : {}),
  })
}

const isDays = (value: unknown): value is number | null | undefined =>
  value === undefined || value === null || typeof value === "number"

/** What came with a page and how long its newest link works, from its record: the page is not gathered. */
async function recorded(ctx: Ctx, { repoId, page }: ShareTarget) {
  // The page is shown now: what an earlier version of QualityLayer let into its folder goes first.
  const record = await vetReceived(ctx, { repoId, page })
  const link = record?.links.find(({ deleting }) => !deleting)
  const { at, comments, renamed, unsure, beside } = record?.received ?? {}
  return {
    received: at === undefined ? null : { at, comments: comments ?? [] },
    live: link ? { ends: link.ends } : null,
    ...(renamed ? { renamed } : {}),
    ...(unsure ? { unsure } : {}),
    ...(beside ? { beside } : {}),
  }
}

async function shareRead(ctx: Ctx, target: ShareTarget, part?: string): Promise<Response | null> {
  if (part === "received") return json(ok(await recorded(ctx, target)))
  return part === undefined ? json(await shareState(ctx, target)) : null
}

async function shareMade(
  { ctx, request }: ShareCall,
  target: ShareTarget,
  part?: string,
): Promise<Response | null> {
  if (part === "received") return null
  const { password, comments, commentsMark, days, confirm } = await body(request)
  if (!isDays(days)) return json(err({ code: "bad_args", message: "Say the days as a number." }))
  const choice = {
    comments: comments !== false,
    ...(typeof confirm === "string" ? { confirm } : {}),
    ...(typeof commentsMark === "string" ? { commentsMark } : {}),
  }
  if (part === "file") return json(await exportedFile(ctx, target, choice))
  const asked = {
    ...choice,
    ...(typeof password === "string" ? { password } : {}),
    ...(days === undefined ? {} : { days }),
  }
  return json(await sharePage(ctx, target, asked))
}

async function shareCall(call: ShareCall, path: RegExpExecArray): Promise<Response | null> {
  const target = await targetOf(call.ctx, path)
  if (!target.ok) return json(target)
  const [part, { method }] = [path[5], call.request]
  if (method === "GET") return shareRead(call.ctx, target.data, part)
  return method === "POST" ? shareMade(call, target.data, part) : null
}

const EXPORT_CHECK = "/api/export/check"
const isPage = (value: unknown): value is { title: string; html: string } => {
  const page = value as { title?: unknown; html?: unknown } | null
  return typeof page?.title === "string" && typeof page.html === "string"
}

/** The Share card asks before it exports in any form: whether a likely key is in what it is about to write. */
async function exportCheck(request: Request): Promise<Result<unknown>> {
  const { pages, markdown = "", confirm } = await body(request)
  if (!Array.isArray(pages) || !pages.every(isPage) || typeof markdown !== "string")
    return err({ code: "bad_args", message: "Name the pages to check." })
  const found = await onForeignPage("keys", [
    ...pages.flatMap(({ title, html }) => [
      { place: "title" as const, text: title },
      pages.length === 1
        ? { place: "page" as const, text: html }
        : { place: "part" as const, name: title, text: html },
    ]),
    { place: "text", text: markdown },
  ])
  if (!found.ok) return found
  const clear = withoutKeys(found.data, {
    asks: sha256(JSON.stringify([pages.map(({ title, html }) => [title, html]), markdown])),
    confirm: typeof confirm === "string" ? confirm : undefined,
  })
  return clear.ok ? ok({}) : clear
}

type Answer = () => Promise<Response | null>

/** What answers this address; null for one that is none of ours. */
function answerFor(call: ShareCall, url: URL): Answer | null {
  const account = accountRoute(call.request.method, url.pathname)
  if (account) return async () => json(await account({ ...call, url }))
  if (url.pathname === EXPORT_CHECK && call.request.method === "POST")
    return async () => json(await exportCheck(call.request))
  const share = SHARE.exec(url.pathname)
  if (share) return () => shareCall(call, share)
  const opening = OPENING.exec(url.pathname)
  return opening && (() => openSharedCall(call, opening[1], url))
}

export async function shareRoute(call: ShareCall, url: URL): Promise<Response | null> {
  const answer = answerFor(call, url)
  if (answer === null) return null
  if (!call.mayChange) return new Response("This browser may only watch", { status: 403 })
  return answer().catch((cause: unknown) => {
    if (cause instanceof URIError)
      return json(err({ code: "bad_args", message: "malformed URL encoding" }))
    if (!(cause instanceof ArtifactBodyError)) throw cause
    return json(shareRefused("too_large", "This page is larger than QualityLayer opens."))
  })
}
