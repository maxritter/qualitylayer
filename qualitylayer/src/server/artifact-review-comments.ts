import {
  recordArtifactRequest,
  reviewThreads,
  setArtifactRequestState,
} from "../core/artifact/review-comments.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import type { Ctx } from "../ctx.ts"
import { spotOf } from "./artifacts.ts"
import { ArtifactBodyError, readArtifactInput } from "./request-body.ts"

export const failFeedback = (message: string, status = 400) =>
  Response.json({ ok: false, error: { code: "bad_args", message } }, { status })

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const digest = /^[a-f0-9]{64}$/

function readReviewRequest(body: Record<string, unknown>) {
  const { id, revision, remark, edits, delivered } = body
  const spot = spotOf(body.spot)
  if (body.action !== "add" || !spot) throw new Error("Choose a spot on the artifact page.")
  if (typeof id !== "string" || !uuid.test(id)) throw new Error("This request has no comment ID.")
  if (typeof revision !== "string" || !digest.test(revision))
    throw new Error("Refresh the artifact before commenting.")
  if (typeof remark !== "string" || !remark.trim())
    throw new Error("Write a comment before sending.")
  if (delivered !== undefined && typeof delivered !== "boolean")
    throw new Error("Name how the request goes to the agent.")
  return {
    id,
    revision,
    remark,
    spot,
    delivered: delivered === true,
    edits: typeof edits === "string" ? edits : undefined,
  }
}

async function changeReview(ctx: Ctx, home: ArtifactHome, file: string, request: Request) {
  const { body, files } = await readArtifactInput(request, "comment", 120_000)
  if (body.action !== "state")
    return recordArtifactRequest(ctx, home, file, readReviewRequest(body), files)
  if (typeof body.id !== "string" || typeof body.open !== "boolean" || files.length)
    throw new Error("Name the comment to resolve or reopen.")
  return setArtifactRequestState(ctx, home, file, body.id, body.open)
}

export async function reviewCommentsRoute(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  request: Request,
) {
  try {
    if (request.method === "GET")
      return Response.json({ ok: true, threads: await reviewThreads(ctx, home, file) })
    if (request.method !== "POST") return failFeedback("Unsupported comment action.", 405)
    return Response.json({ ok: true, thread: await changeReview(ctx, home, file, request) })
  } catch (cause) {
    return failFeedback(
      cause instanceof Error ? cause.message : "The comment could not be saved.",
      cause instanceof ArtifactBodyError ? cause.status : 400,
    )
  }
}
