import { basename, dirname, join } from "node:path"
import { anchorState } from "../core/artifact/agent-context.ts"
import {
  addArtifactThread,
  artifactThreads,
  setArtifactThreadState,
} from "../core/artifact/feedback.ts"
import { folderArtifactOf, lastingDocOf } from "../core/artifact/format.ts"
import type { commentsHolder } from "../core/artifact/store.ts"
import { readComments, requestHelperNow } from "../core/gate/comments.ts"
import { attachmentDir, type Incoming } from "../core/interaction-docs/attachments.ts"
import { asComment, readTeamComments } from "../core/team/comments.ts"
import type { Ctx } from "../ctx.ts"
import type { CommentThread } from "../interaction/contracts.ts"
import { resolveArtifactAgentContext } from "./artifact-agent.ts"
import type { ArtifactFeedbackAddress } from "./artifact-feedback.ts"
import { packFolderPage } from "./artifact-pack.ts"
import { type Located, spotOf } from "./artifacts.ts"
import { serveCommentAttachment } from "./interaction-docs-read.ts"

export type FeedbackHolder = ReturnType<typeof commentsHolder>

export const failFeedback = (message: string, status = 400) =>
  Response.json({ ok: false, error: { code: "bad_args", message } }, { status })

async function withAnchors(
  ctx: Ctx,
  located: Located,
  file: string,
  threads: CommentThread[],
): Promise<CommentThread[]> {
  const named = threads.some((thread) =>
    thread.comments.some((comment) => comment.spot?.section !== undefined),
  )
  let html: string | null = null
  if (named) {
    try {
      const packed =
        lastingDocOf(file) !== null || folderArtifactOf(file) !== null
          ? await packFolderPage(dirname(located.path), basename(located.path))
          : null
      html = packed?.ok ? packed.data.html : await ctx.fs.readFile(located.path)
    } catch {
      html = null
    }
  }
  return threads.map((thread) => ({
    ...thread,
    comments: thread.comments.map((comment) => ({
      ...comment,
      anchor: html === null ? "ok" : anchorState(html, comment),
    })),
  })) as unknown as CommentThread[]
}

export async function handleThreadsGet(
  ctx: Ctx,
  holder: FeedbackHolder,
  located: Located,
  file: string,
  backstop: () => Promise<void>,
): Promise<Response> {
  const listed = await artifactThreads(ctx, holder, file)
  if (listed.some((thread) => thread.handling && thread.handling.phase !== "answered"))
    await backstop()
  return Response.json({
    ok: true,
    threads: await withAnchors(ctx, located, file, listed),
    capabilities: { agent: true, person: true, attachments: true, team: false },
  })
}

export async function handleAttachmentGet(
  ctx: Ctx,
  holder: FeedbackHolder,
  file: string,
  request: Request,
): Promise<Response> {
  const params = new URL(request.url).searchParams
  const comment = [
    ...(await readComments(ctx, holder)),
    ...(await readTeamComments(ctx, holder).then((rows) => rows.map(asComment))),
  ].find((item) => item.id === params.get("comment") && item.doc === file)
  const attached = comment?.files?.find((item) => item.name === params.get("name"))
  const validPath =
    comment && attached && attached.path === join(attachmentDir(holder, comment.id), attached.name)
  if (!validPath || !ctx.fs.readBytes)
    return failFeedback("This file is not attached to feedback on this artifact.", 404)
  return serveCommentAttachment(ctx, attached, "The attached file is unavailable.")
}

export async function handleHelperPost(
  ctx: Ctx,
  holder: FeedbackHolder,
  file: string,
  body: Record<string, unknown>,
  backstop: () => Promise<void>,
): Promise<Response> {
  if (typeof body.thread !== "string" || body.thread.length > 200)
    return failFeedback("Name this artifact's thread.")
  if ((await requestHelperNow(ctx, holder, body.thread)) === 0)
    return failFeedback("Nothing on this thread waits for an answer.")
  await backstop()
  const thread = (await artifactThreads(ctx, holder, file)).find((one) => one.id === body.thread)
  return thread
    ? Response.json({ ok: true, thread })
    : failFeedback("This feedback thread is not on this artifact. Reload before changing it.")
}

export async function handleThreadStatePost(
  ctx: Ctx,
  holder: FeedbackHolder,
  file: string,
  action: "resolve" | "reopen",
  input: { body: Record<string, unknown>; files: Incoming[] },
): Promise<Response> {
  if (input.files.length)
    return failFeedback("A thread state change does not carry attached files.")
  if (typeof input.body.thread !== "string" || input.body.thread.length > 200)
    return failFeedback("Name this artifact's thread.")
  const thread = await setArtifactThreadState(
    ctx,
    holder,
    file,
    input.body.thread,
    action === "reopen",
  )
  return Response.json({ ok: true, thread })
}

function isValidThreadRemark(body: Record<string, unknown>): boolean {
  if (typeof body.remark !== "string" || !body.remark.trim() || body.remark.length > 10000)
    return false
  if (body.quote !== undefined && (typeof body.quote !== "string" || body.quote.length > 2000))
    return false
  if (body.for !== undefined && body.for !== "agent" && body.for !== "person") return false
  if (body.thread !== undefined && (typeof body.thread !== "string" || body.thread.length > 200))
    return false
  return body.spot === undefined || spotOf(body.spot) !== undefined
}

async function verifyNewThreadRevision(
  ctx: Ctx,
  address: ArtifactFeedbackAddress,
  body: Record<string, unknown>,
): Promise<Response | null> {
  const invalidRevision =
    body.revision !== undefined &&
    (typeof body.revision !== "string" || !/^[a-f0-9]{64}$/.test(body.revision))
  if (invalidRevision) return failFeedback("Invalid artifact source revision.")
  if (body.thread !== undefined) return null
  if (typeof body.revision !== "string")
    return failFeedback("Refresh the artifact before adding feedback.")
  const source = await resolveArtifactAgentContext(ctx, {
    ...address,
    request: "",
    revision: body.revision,
  })
  if (!source.ok) return failFeedback(source.error.message)
  const page = spotOf(body.spot)?.page
  const missingPage = page && !source.data.binding.pages.some((item) => item.endsWith(`/${page}`))
  return missingPage ? failFeedback("This pin names a page outside this artifact.") : null
}

export type CreateThreadContext = {
  ctx: Ctx
  address: ArtifactFeedbackAddress
  holder: FeedbackHolder
  backstop: () => Promise<void>
}

export async function handleCreateThreadPost(
  env: CreateThreadContext,
  body: Record<string, unknown>,
  files: Incoming[],
): Promise<Response> {
  if (!isValidThreadRemark(body))
    return failFeedback(
      "Expected feedback words, a valid recipient and an optional artifact quote or pin.",
    )
  const revisionProblem = await verifyNewThreadRevision(env.ctx, env.address, body)
  if (revisionProblem) return revisionProblem
  const thread = await addArtifactThread(env.ctx, env.holder, env.address.file, {
    remark: body.remark as string,
    quote: typeof body.quote === "string" ? body.quote : undefined,
    for: body.for as "agent" | "person" | undefined,
    thread: body.thread as string | undefined,
    spot: spotOf(body.spot),
    artifactRevision: body.revision as string | undefined,
    files,
  })
  if (thread.handling !== undefined) await env.backstop()
  return Response.json({ ok: true, thread })
}
