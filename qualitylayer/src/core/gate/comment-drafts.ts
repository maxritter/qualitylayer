import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isArtifactDoc } from "../artifact/format.ts"
import { refuseLegacyAnnotationWrite } from "../task/answer-migration.ts"
import { savePointAgreements } from "../task/point-confirmations.ts"
import type { Task } from "../task/store.ts"
import {
  type Comment,
  type CommentInput,
  newId,
  readComments,
  writeComments,
} from "./comment-types.ts"

/** Only replace this document’s drafts, never what is settled. Page and build marks have their own save paths. */
function isKeptBeforeDrafts(c: Comment, doc: string, stop?: string): boolean {
  if (c.stop && c.stop !== stop) return true
  if (c.delivered === true || c.immediate || c.doc !== doc) return true
  if (c.answer !== undefined || c.resolved !== undefined) return true
  return c.build !== undefined || isArtifactDoc(c.doc)
}

function optionalDraftFields(draft: CommentInput, isAnswer: boolean): Partial<Comment> {
  const anchorFields: Partial<Comment> =
    draft.anchor === undefined
      ? {}
      : {
          anchor: draft.anchor,
          ...(draft.ask !== undefined ? { ask: draft.ask } : {}),
          ...(draft.ask === "replace" && draft.replace !== undefined
            ? { replace: draft.replace }
            : {}),
        }
  return {
    ...(draft.before !== undefined ? { before: draft.before } : {}),
    ...(draft.after !== undefined ? { after: draft.after } : {}),
    ...(draft.section !== undefined ? { section: draft.section } : {}),
    ...anchorFields,
    ...(draft.item !== undefined && draft.item !== "" ? { item: draft.item } : {}),
    ...(draft.pin !== undefined && draft.pin !== "" ? { pin: draft.pin } : {}),
    ...(isAnswer ? { kind: draft.kind } : {}),
    ...(isAnswer && draft.seen !== undefined ? { seen: draft.seen } : {}),
  }
}

function buildDraftComment(
  ctx: Ctx,
  doc: string,
  draft: CommentInput,
  existing: Comment[],
  options: { isAnswer: boolean; stop?: string },
): Comment {
  const { isAnswer, stop } = options
  return {
    id: draft.id !== undefined && draft.id !== "" ? draft.id : newId(ctx, existing),
    doc,
    quote: draft.quote ?? "",
    remark: draft.remark,
    created: ctx.clock.now(),
    // A question on a line is answered at once: it never waits for the decision.
    ...(stop && !isAnswer && !(draft.anchor && draft.ask === "question") ? { stop } : {}),
    ...optionalDraftFields(draft, isAnswer),
  }
}

/** Replace the undelivered drafts of one document (the Cockpit's debounced save). */
export async function putDrafts(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  doc: string,
  drafts: CommentInput[],
  stop?: string,
): Promise<Comment[]> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), () =>
    putDraftsUnlocked(ctx, task, doc, drafts, stop),
  )
}

async function putDraftsUnlocked(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  doc: string,
  drafts: CommentInput[],
  stop?: string,
): Promise<Comment[]> {
  const current = await readComments(ctx, task)
  const kept = current.filter((c) => isKeptBeforeDrafts(c, doc, stop))
  const next = [...kept]
  const retained = new Set(kept.map((c) => c.id))
  const accepted: CommentInput[] = []
  // One draft answer per item: a later one replaces an earlier one, in the place of the first.
  const answered = new Map<string, number>()
  for (const draft of drafts) {
    if (draft.id !== undefined && retained.has(draft.id)) continue
    const isAnswer = draft.item !== undefined && draft.item !== "" && draft.kind !== undefined
    if (draft.remark.trim() === "" && !isAnswer) continue
    accepted.push(draft)
    const comment = buildDraftComment(ctx, doc, draft, next, { isAnswer, stop })
    retained.add(comment.id)
    const same = isAnswer && draft.item !== undefined ? answered.get(draft.item) : undefined
    if (same !== undefined) {
      next[same] = comment
      continue
    }
    if (isAnswer && draft.item !== undefined) answered.set(draft.item, next.length)
    next.push(comment)
  }
  await writeComments(ctx, task, next)
  await savePointAgreements(ctx, task, doc, current, accepted)
  return next
}

export async function addComment(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  input: CommentInput & { doc: string; via?: Comment["via"] },
): Promise<Comment> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    await refuseLegacyAnnotationWrite(ctx, task)
    const current = await readComments(ctx, task)
    const comment: Comment = {
      id: newId(ctx, current),
      doc: input.doc,
      quote: input.quote ?? "",
      ...(input.before !== undefined ? { before: input.before } : {}),
      ...(input.after !== undefined ? { after: input.after } : {}),
      ...(input.section !== undefined ? { section: input.section } : {}),
      remark: input.remark,
      ...(input.via !== undefined ? { via: input.via } : {}),
      created: ctx.clock.now(),
    }
    await writeComments(ctx, task, [...current, comment])
    return comment
  })
}
