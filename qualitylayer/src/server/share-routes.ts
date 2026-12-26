// The routes of Share and Open shared. A share holds a password and the address that takes a page
// over, so the App's own browser reads and makes it, never one that only watches.

import { exportName } from "../core/export/prepare.ts"
import type { ExportFile } from "../core/export/types.ts"
import { shareRefused } from "../core/share/refusal.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import { body, json } from "./http-result.ts"
import { openSharedCall } from "./open-shared-routes.ts"
import { ArtifactBodyError } from "./request-body.ts"
import { sharedFile, sharePage, shareState } from "./share.ts"
import type { ShareChoice, ShareTarget } from "./share-page.ts"
import { targetOfFile, targetOfStop } from "./share-target.ts"

export type ShareCall = { ctx: Ctx; request: Request; mayChange: boolean; onOpened: () => void }

/** `artifacts/<file>/share[/file]` of a task or a project, and `share/<step>[/file]` of a task. */
const SHARE =
  /^\/api\/(tasks|projects)\/([^/]+)\/(?:artifacts\/([^/]+)\/share|share\/([a-z0-9-]+))(\/file)?$/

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
  choice: ShareChoice,
): Promise<Result<ExportFile>> {
  const page = await sharedFile(ctx, target, choice)
  if (!page.ok) return page
  const { html, title, warning } = page.data
  return ok({
    name: `${exportName(title)}.html`,
    type: "text/html;charset=utf-8",
    base64: Buffer.from(html).toString("base64"),
    ...(warning ? { warning } : {}),
  })
}

async function shareCall(
  { ctx, request }: ShareCall,
  path: RegExpExecArray,
): Promise<Response | null> {
  const target = await targetOf(ctx, path)
  if (!target.ok) return json(target)
  const asFile = path[5] !== undefined
  if (request.method === "GET" && !asFile) return json(await shareState(ctx, target.data))
  if (request.method !== "POST") return null
  const { password, comments } = await body(request)
  const choice = { comments: comments !== false }
  if (asFile) return json(await exportedFile(ctx, target.data, choice))
  return json(
    await sharePage(ctx, target.data, {
      ...choice,
      ...(typeof password === "string" ? { password } : {}),
    }),
  )
}

export async function shareRoute(call: ShareCall, url: URL): Promise<Response | null> {
  const share = SHARE.exec(url.pathname)
  const opening = OPENING.exec(url.pathname)
  if (share === null && opening === null) return null
  if (!call.mayChange) return new Response("This browser may only watch", { status: 403 })
  try {
    return share ? await shareCall(call, share) : await openSharedCall(call, opening?.[1], url)
  } catch (cause) {
    if (cause instanceof URIError)
      return json(err({ code: "bad_args", message: "malformed URL encoding" }))
    if (!(cause instanceof ArtifactBodyError)) throw cause
    return json(shareRefused("too_large", "This page is larger than QualityLayer opens."))
  }
}
