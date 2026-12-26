import { join } from "node:path"
import { readComments } from "../core/gate/comments.ts"
import { attachmentDir } from "../core/interaction-docs/attachments.ts"
import { readRecord, recordIndex } from "../core/interaction-docs/records.ts"
import { readThreads } from "../core/interaction-docs/threads.ts"
import { ownValue } from "../core/own-value.ts"
import type { Task } from "../core/task/store.ts"
import { asComment, readTeamComments } from "../core/team/comments.ts"
import type { Ctx } from "../ctx.ts"
import type { PublicationReadReason } from "../publication-fs.ts"

export type DocumentReadFailure = {
  kind: "document_read_refused"
  reason: PublicationReadReason
  commentSaved: false
  recovery?: {
    kind: "new_general_comment"
    doc: string
    clear: readonly string[]
    requiresExplicitSend: true
  }
}

export const failDocs = (message: string, status = 400, detail?: DocumentReadFailure) =>
  Response.json({ ok: false, error: { code: "bad_args", message, ...detail } }, { status })

async function readDocsRecord(ctx: Ctx, task: Task, request: Request): Promise<Response> {
  try {
    return Response.json({
      ok: true,
      text: await readRecord(ctx, task, new URL(request.url).searchParams.get("path") ?? ""),
    })
  } catch {
    return failDocs("This record is missing or outside the task.", 404)
  }
}

export async function serveCommentAttachment(
  ctx: Ctx,
  file: { path: string; name: string; type: string },
  missingMessage: string,
): Promise<Response> {
  if (ctx.fs.readBytes === undefined) return failDocs(missingMessage, 404)
  try {
    const bytes = await ctx.fs.readBytes(file.path)
    const contentType = file.type === "text/plain" ? "text/plain; charset=utf-8" : file.type
    const disposition = file.type.startsWith("image/") ? "inline" : "attachment"
    return new Response(new Blob([new Uint8Array(bytes)]), {
      headers: {
        "content-type": contentType,
        "content-disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, max-age=3600",
      },
    })
  } catch {
    return failDocs(missingMessage, 404)
  }
}

async function readDocsAttachment(ctx: Ctx, task: Task, request: Request): Promise<Response> {
  const url = new URL(request.url)
  const wanted = url.searchParams.get("comment")
  // Own comments, then a teammate's: its files were fetched into the same kind of folder.
  const comment = [
    ...(await readComments(ctx, task)),
    ...(await readTeamComments(ctx, task)).map(asComment),
  ].find((c) => c.id === wanted)
  const file = comment?.files?.find((f) => f.name === url.searchParams.get("name"))
  // The comments file is the person's own, but a path in it is still only read from its folder.
  const validPath =
    comment !== undefined &&
    file !== undefined &&
    file.path === join(attachmentDir(task, comment.id), file.name)
  if (!validPath) return failDocs("This file is no longer attached.", 404)
  return serveCommentAttachment(ctx, file, "This file is no longer attached.")
}

const DOCS_GET_HANDLERS: Record<
  string,
  (ctx: Ctx, task: Task, request: Request) => Promise<Response>
> = {
  files: async (ctx, task) => Response.json({ ok: true, documents: await recordIndex(ctx, task) }),
  record: readDocsRecord,
  threads: async (ctx, task) => Response.json({ ok: true, threads: await readThreads(ctx, task) }),
  attachment: readDocsAttachment,
}

export async function docsGetRoute(
  ctx: Ctx,
  task: Task,
  action: string | undefined,
  request: Request,
): Promise<Response | null> {
  if (request.method !== "GET" || action === undefined) return null
  const handler = ownValue(DOCS_GET_HANDLERS, action)
  return handler ? handler(ctx, task, request) : null
}
