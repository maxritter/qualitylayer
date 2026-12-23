import { COMMENTABLE_FILES } from "../core/docs/names.ts"
import {
  addBuildComment,
  answerKind,
  BUILD_KINDS,
  BUILD_DOC as BUILD_VIEW,
  buildAnchor,
  type Comment,
  type DiffAnchor,
  diffAnchor,
  readComments,
  reviewAsk,
} from "../core/gate/comments.ts"
import { readGate } from "../core/gate/gate.ts"
import { flattenItems } from "../core/items.ts"
import { taskItems } from "../core/task/items.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { saveDocumentDrafts, waitingStop } from "./api-comments-stop.ts"
import { answerQuestions } from "./api-detail-helpers.ts"
import { locate } from "./api-projects.ts"
import type { CommentsBody } from "./api-types.ts"
import { type WakeOutcome, wakeTaskSession } from "./task-wake.ts"
import { ownsWorkflowAnchor, workflowProjection } from "./workflow-review.ts"

const knownDoc = (doc: string): boolean =>
  doc === "final" || doc === BUILD_VIEW || COMMENTABLE_FILES.includes(doc)

function sameDiffAnchor(previous: DiffAnchor | undefined, anchor: DiffAnchor): boolean {
  if (!previous) return false
  return (
    previous.file === anchor.file &&
    previous.side === anchor.side &&
    previous.line === anchor.line &&
    previous.stamp === anchor.stamp
  )
}

async function validateFinalAnchors(
  ctx: Ctx,
  task: Task,
  raw: Record<string, unknown>[],
): Promise<Result<null>> {
  const anchored = raw.filter(
    (c) => c.anchor !== undefined && typeof c.remark === "string" && c.remark.trim() !== "",
  )
  if (anchored.length === 0) return ok(null)
  const current = new Map((await readComments(ctx, task)).map((c) => [c.id, c]))
  const scoped = await workflowProjection(ctx, task, { metadata: true, untraced: true })
  for (const draft of anchored) {
    const anchor = diffAnchor(draft.anchor)
    if (!anchor) {
      return err({
        code: "bad_args",
        message: "This line comment has no valid file version. Refresh the change.",
      })
    }
    const previous = typeof draft.id === "string" ? current.get(draft.id)?.anchor : undefined
    if (sameDiffAnchor(previous, anchor)) continue
    if (!scoped.ok) return scoped
    if (!ownsWorkflowAnchor(scoped.data, anchor)) {
      return err({
        code: "bad_args",
        message: "This line is not available in this workflow’s change. Refresh the change.",
      })
    }
  }
  return ok(null)
}

async function loadItemQuotes(
  ctx: Ctx,
  task: Task,
  raw: Record<string, unknown>[],
): Promise<Map<string, string>> {
  const named = raw.some((c) => typeof c.item === "string" && c.item !== "" && !c.quote)
  if (!named) return new Map<string, string>()
  const items = flattenItems(await taskItems(ctx, task, await readGate(ctx, task)))
  return new Map(items.map((item) => [item.id, item.what]))
}

function buildFinalAnchorFields(doc: string, c: Record<string, unknown>) {
  const anchor = doc === "final" ? diffAnchor(c.anchor) : undefined
  if (anchor === undefined) return {}
  const ask = reviewAsk(c.ask)
  return {
    anchor,
    ...(ask !== undefined ? { ask } : {}),
    ...(ask === "replace" && typeof c.replace === "string"
      ? { replace: c.replace.slice(0, 8000) }
      : {}),
  }
}

function mapDraftComment(doc: string, c: Record<string, unknown>, known: Map<string, string>) {
  const item = typeof c.item === "string" && c.item !== "" ? c.item.slice(0, 200) : undefined
  const kind = item !== undefined ? answerKind(c.kind) : undefined
  const quote = typeof c.quote === "string" ? c.quote.slice(0, 2000) : ""
  return {
    id: typeof c.id === "string" ? c.id : undefined,
    ...(typeof c.section === "string" ? { section: c.section.slice(0, 200) } : {}),
    ...(typeof c.before === "string" ? { before: c.before.slice(0, 2000) } : {}),
    ...(typeof c.after === "string" ? { after: c.after.slice(0, 2000) } : {}),
    quote: quote === "" && item !== undefined ? (known.get(item) ?? "").slice(0, 2000) : quote,
    remark: typeof c.remark === "string" ? c.remark.slice(0, 8000) : "",
    ...buildFinalAnchorFields(doc, c),
    ...(item !== undefined ? { item } : {}),
    ...(item !== undefined && typeof c.pin === "string" && c.pin !== ""
      ? { pin: c.pin.slice(0, 300) }
      : {}),
    ...(kind !== undefined ? { kind } : {}),
    ...(kind !== undefined && typeof c.seen === "string" ? { seen: c.seen.slice(0, 64) } : {}),
  }
}

export async function putComments(
  ctx: Ctx,
  id: string,
  body: CommentsBody,
): Promise<Result<{ comments: Comment[] }>> {
  if (typeof body.doc !== "string" || !Array.isArray(body.comments)) {
    return err({
      code: "bad_args",
      message: "expected { doc, comments: [{ id?, quote, remark }] }",
    })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const stop = await waitingStop(ctx, found.data.task)
  if (!knownDoc(body.doc) && !(stop && body.doc === `stage:${stop.id}`)) {
    return err({ code: "bad_args", message: `the task has no document "${body.doc}"` })
  }
  const raw = body.comments.filter(
    (c): c is Record<string, unknown> => typeof c === "object" && c !== null,
  )
  if (body.doc === "final") {
    const valid = await validateFinalAnchors(ctx, found.data.task, raw)
    if (!valid.ok) return valid
  }
  const known = await loadItemQuotes(ctx, found.data.task, raw)
  const doc = body.doc
  const drafts = raw.map((c) => mapDraftComment(doc, c, known))
  const saved = await saveDocumentDrafts(ctx, found.data.task, stop, doc, drafts)
  await answerQuestions(ctx, found.data.task, saved)
  return ok({ comments: saved })
}

/**
 * A comment on an item of the build, stored until an agent takes it. One on a line of the code also
 * reaches the agent now: an idle session is woken, a busy one hears of it at its next turn.
 */
export async function postBuildComment(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
): Promise<Result<{ comment: Comment; wake?: WakeOutcome }>> {
  const anchor = buildAnchor(body)
  const remark = typeof body.remark === "string" ? body.remark.trim().slice(0, 8000) : ""
  if (anchor === undefined || remark === "") {
    return err({
      code: "bad_args",
      message: `expected { kind: ${BUILD_KINDS.join(" | ")}, id, quote?, line?, end?, side?, remark, hold? }`,
    })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const stop = anchor.kind === "diff" ? await waitingStop(ctx, task) : null
  const comment = await addBuildComment(ctx, task, anchor, remark, stop?.id)
  // At a stop it goes back with the decision, which wakes the agent itself.
  if (stop || body.hold === true || anchor.kind !== "diff") return ok({ comment })
  const wake = await wakeTaskSession(ctx, task, {
    kind: "feedback-batch",
    step: "implement",
    commentIds: [comment.id],
    count: 1,
    summary: `${anchor.id}${anchor.line === undefined ? "" : `:${anchor.line}`}`,
  })
  return ok({ comment, wake })
}
