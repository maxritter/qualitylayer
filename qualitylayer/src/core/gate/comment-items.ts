import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import { attachmentDir, type Incoming, saveAttachments } from "../interaction-docs/attachments.ts"
import { type AnswerKind, type Item, type ItemAnswer, pointText } from "../items.ts"
import {
  currentAnswerViews,
  currentTaskRecordOwner,
  refuseLegacyAnnotationWrite,
  takeCurrentAnswerViews,
} from "../task/answer-migration.ts"
import { saveCurrentItemAnswer } from "../task/item-answer-store.ts"
import { answerRemark, newItemAnswer } from "../task/item-answers.ts"
import { recordPointAgreement } from "../task/point-confirmations.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import { type Comment, newId, readComments, writeComments } from "./comment-types.ts"

async function saveItemComment(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  comments: Comment[],
  comment: Comment,
  files: Incoming[],
): Promise<Comment> {
  await refuseLegacyAnnotationWrite(ctx, task)
  try {
    const saved = await saveAttachments(ctx, task, comment.id, files)
    const entry = saved.length ? { ...comment, files: saved } : comment
    await writeComments(ctx, task, [...comments, entry])
    return entry
  } catch (cause) {
    if (files.length) await ctx.fs.remove(attachmentDir(task, comment.id))
    throw cause
  }
}

async function saveOwnedItemAnswer(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  owner: NonNullable<Awaited<ReturnType<typeof currentTaskRecordOwner>>>,
  input: { item: Item; answer: ItemAnswer | null; files?: Incoming[]; actionId?: string },
): Promise<Comment | null> {
  const { item, answer, files, actionId } = input
  const record = newItemAnswer(item, answer, ctx.clock.now(), actionId)
  const binding = item.digest ? { item: item.id, doc: record.doc, digest: item.digest } : undefined
  const saved = await saveCurrentItemAnswer(ctx, owner, record, binding, {
    withdraw: answer === null,
    files,
    actionId,
    afterSave: async (accepted) => {
      if (item.digest) {
        await recordPointAgreement(ctx, task, item, {
          agree: answer?.kind === "agree",
          comments: await currentAnswerViews(ctx, owner),
          acceptedAt: accepted.created,
        })
      }
    },
  })
  return saved
    ? ((await currentAnswerViews(ctx, owner)).find((row) => row.id === saved.id) ?? null)
    : null
}

async function writeLegacyItemAnswer(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  item: Item,
  answer: ItemAnswer | null,
  files: Incoming[],
): Promise<Comment | null> {
  const current = await readComments(ctx, task)
  const previous = current.findLast((c) => c.item === item.id && c.kind !== undefined)
  const next = current.filter(
    (c) => c.item !== item.id || c.kind === undefined || c.delivered === true,
  )
  const shouldWrite = Boolean(answer || previous?.delivered)
  const comment: Comment | null = shouldWrite
    ? {
        id: files.length ? `c-${crypto.randomUUID()}` : newId(ctx, current),
        // Verify's items are the final approval's: their comments are on the change.
        doc: item.step === "verify" ? "final" : folderDoc(item.step),
        quote: item.kind === "done" ? pointText(item) : item.what,
        remark: answerRemark(answer),
        created: ctx.clock.now(),
        item: item.id,
        kind: answer?.kind ?? "revisit",
        seen: item.digest,
        immediate: true,
      }
    : null
  const saved = comment ? await saveItemComment(ctx, task, next, comment, files) : null
  if (!comment) await writeComments(ctx, task, next)
  await recordPointAgreement(ctx, task, item, {
    agree: answer?.kind === "agree",
    comments: current,
  })
  return saved
}

/** Save one answer without replacing unrelated drafts. Pickup and resolution reuse comments. */
export async function putItemAnswer(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  item: Item,
  answer: ItemAnswer | null,
  options: { held?: boolean; files?: Incoming[]; actionId?: string } = {},
): Promise<Comment | null> {
  if (options.files?.length && !answer) throw new Error("Attach files when sending an answer.")
  const owner = await currentTaskRecordOwner(ctx, task)
  if (owner) return saveOwnedItemAnswer(ctx, task, owner, { item, answer, ...options })
  const write = () => writeLegacyItemAnswer(ctx, task, item, answer, options.files ?? [])
  return options.held ? write() : ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), write)
}

/** Immediate item answers are independent of the gate. */
export async function takeImmediate(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Comment[]> {
  const owner = await currentTaskRecordOwner(ctx, task)
  if (owner) return takeCurrentAnswerViews(ctx, owner)
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const fresh = current.filter((c) => c.immediate && agentActionable(c))
    if (!fresh.length) return []
    const picked = fresh.map((c) => ({ ...c, delivered: true, pickedAt: ctx.clock.now() }))
    await writeComments(
      ctx,
      task,
      current.map((c) => picked.find((p) => p.id === c.id) ?? c),
    )
    return picked
  })
}

export type ChatAnswerInput = {
  doc: string
  item: string
  kind: AnswerKind
  remark: string
  /** false: said in the chat but not yet heard by the agent; a decision delivers it (default: true). */
  delivered?: boolean
  seen?: string
  originQuestion?: Comment["originQuestion"]
}

/**
 * Answers given in the agent's own window, kept as delivered unless they say otherwise: the agent
 * heard them where they were said, so nothing waits for a decision or a `comments take`.
 */
export async function addAnswers(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  answers: ChatAnswerInput[],
): Promise<void> {
  const owner = await currentTaskRecordOwner(ctx, task)
  if (owner) {
    for (const answer of answers) {
      const record = {
        id: `c-${crypto.randomUUID()}`,
        doc: answer.doc,
        quote: "",
        remark: answer.remark,
        created: ctx.clock.now(),
        item: answer.item,
        kind: answer.kind,
        delivered: false,
        seen: answer.seen,
        ...(answer.originQuestion ? { originQuestion: answer.originQuestion } : {}),
      }
      await saveCurrentItemAnswer(
        ctx,
        owner,
        record,
        answer.seen ? { item: answer.item, doc: answer.doc, digest: answer.seen } : undefined,
      )
    }
    return
  }
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    // The newest word on an item stands: a draft the person left on it earlier is replaced.
    const replaced = new Set(answers.map((a) => a.item))
    const next = (await readComments(ctx, task)).filter(
      (c) =>
        c.delivered === true ||
        c.item === undefined ||
        c.kind === undefined ||
        !replaced.has(c.item),
    )
    for (const answer of answers) {
      next.push({
        id: newId(ctx, next),
        doc: answer.doc,
        quote: "",
        remark: answer.remark,
        created: ctx.clock.now(),
        item: answer.item,
        kind: answer.kind,
        via: "chat",
        delivered: answer.delivered ?? true,
        ...(answer.originQuestion ? { originQuestion: answer.originQuestion } : {}),
      })
    }
    await writeComments(ctx, task, next)
  })
}
