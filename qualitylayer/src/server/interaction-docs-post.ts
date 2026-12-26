import { isArtifactDoc } from "../core/artifact/format.ts"
import { requestHelperNow } from "../core/gate/comments.ts"
import type { Incoming } from "../core/interaction-docs/attachments.ts"
import { addThread, readThreads, resolveThread } from "../core/interaction-docs/threads.ts"
import { startAnswering } from "../core/review/answers.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { planStopOf, wakePlanner } from "./api-comments-stop.ts"
import { tellOutsideAgent } from "./comment-wake.ts"
import { failDocs } from "./interaction-docs-read.ts"
import {
  type DocumentReadContext,
  documentReadFailure,
  parseDocsPostInput,
  validateThreadContextFields,
  validateThreadCoreFields,
  verifyTargetDocument,
} from "./interaction-docs-validate.ts"

async function handleDocsHelperOrState(
  ctx: Ctx,
  task: Task,
  action: "helper" | "resolve" | "reopen",
  body: Record<string, unknown>,
): Promise<Response> {
  if (action === "helper") {
    if (typeof body.thread !== "string" || body.thread.length > 200)
      return failDocs("Name the thread to answer.")
    if ((await requestHelperNow(ctx, task, body.thread)) === 0)
      return failDocs("Nothing on this thread waits for an answer.")
    await startAnswering(ctx, task).catch(() => {})
    return Response.json({
      ok: true,
      thread: (await readThreads(ctx, task)).find((t) => t.id === body.thread),
    })
  }
  if (typeof body.thread !== "string" || body.thread.length > 200)
    return failDocs(`Name the thread to ${action}.`)
  const thread = await resolveThread(ctx, task, body.thread, action === "reopen")
  return Response.json({ ok: true, thread })
}

async function handleDocsThreadCreate(
  ctx: Ctx,
  task: Task,
  body: Record<string, unknown>,
  files: Incoming[],
  setValidating: (context: DocumentReadContext | null) => void,
): Promise<Response> {
  const bad = validateThreadContextFields(body) ?? validateThreadCoreFields(body)
  if (bad) return bad
  const doc = body.doc as string
  const artifact = isArtifactDoc(doc) && !doc.startsWith("docs/") && !doc.includes("..")
  setValidating({ doc, artifact, thread: body.thread })
  const targetProblem = await verifyTargetDocument(ctx, task, doc, artifact, body.section)
  if (targetProblem) return targetProblem
  setValidating(null)
  const stop = await planStopOf(ctx, task, doc)
  const added = await addThread(ctx, task, {
    doc,
    ...(stop !== undefined ? { stop } : {}),
    quote: body.quote as string,
    remark: body.remark as string,
    ...(body.for === "person" || body.for === "agent" ? { for: body.for } : {}),
    ...(typeof body.before === "string" ? { before: body.before } : {}),
    ...(typeof body.after === "string" ? { after: body.after } : {}),
    ...(typeof body.section === "string" ? { section: body.section } : {}),
    ...(typeof body.item === "string" ? { item: body.item } : {}),
    ...(typeof body.thread === "string" ? { thread: body.thread } : {}),
    ...(typeof body.pin === "string" ? { pin: body.pin } : {}),
    ...(files.length > 0 ? { files } : {}),
  })
  const fresh = added.comments.at(-1)
  if (fresh !== undefined && stop !== undefined) await wakePlanner(ctx, task, doc, [fresh], [])
  // The backstop: a comment the agent does not read in time goes to a helper (review/answers.ts).
  else if (fresh !== undefined && added.handling !== undefined) {
    await startAnswering(ctx, task).catch(() => {})
    await tellOutsideAgent(ctx, task, [fresh.id], doc)
  }
  return Response.json({ ok: true, thread: added })
}

export async function docsPostRoute(
  ctx: Ctx,
  task: Task,
  action: "thread" | "resolve" | "reopen" | "helper",
  request: Request,
): Promise<Response> {
  let validatingDocument: DocumentReadContext | null = null
  try {
    const parsed = await parseDocsPostInput(action, request)
    if (!parsed.ok) return parsed.response
    if (action !== "thread") return await handleDocsHelperOrState(ctx, task, action, parsed.body)
    return await handleDocsThreadCreate(ctx, task, parsed.body, parsed.files, (context) => {
      validatingDocument = context
    })
  } catch (cause) {
    return failDocs(
      cause instanceof SyntaxError
        ? "The comment is not valid JSON."
        : cause instanceof Error
          ? cause.message
          : "The comment could not be saved.",
      400,
      documentReadFailure(cause, validatingDocument),
    )
  }
}
