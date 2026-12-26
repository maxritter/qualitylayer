import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { BatchAnswer, DeliveryReceipt } from "../../interaction/contracts.ts"
import type { AnswerUpload } from "./answer-files.ts"
import { terminalTaskFor } from "./chat-questions.ts"
import {
  type AnsweredQuestion,
  answerQuestion,
  type Question,
  questionRevision,
  reopenAnswer,
} from "./question.ts"
import {
  recordBatchAnswerWithFiles,
  validateBatchAnswerSelection,
} from "./question-batch-answer-apply.ts"
import { reuseSavedBatchAnswer } from "./question-batch-replay.ts"
import {
  answeredMember,
  type BatchHost,
  badBatch,
  currentBatchView,
  holdingBatch,
  planBatchClosed,
  readStoredBatches,
  type StoredBatch,
  withBatchLock,
  writeStoredBatches,
} from "./question-batch-store.ts"
import type { Task } from "./store.ts"

export async function answerBatchInChat(ctx: Ctx, task: BatchHost, id: string, words: string) {
  return withBatchLock(ctx, task, async () => {
    const batch = holdingBatch(await readStoredBatches(ctx, task), id)
    if (!batch) return badBatch("no batch is open")
    const question = (await currentBatchView(ctx, task, batch)).questions.find((q) => q.id === id)
    if (!question) return badBatch("that batch question is not open")
    return answerQuestion(ctx, task, words, { open: question, preserveOpen: true, via: "chat" })
  })
}

function matchesExpectedBatchQuestion(
  q: Question,
  expected: ExpectedQuestion | undefined,
): boolean {
  if (!expected) return true
  return (
    q.asked === expected.asked &&
    q.question === expected.question &&
    q.gateId === expected.gateId &&
    q.found?.at === expected.found?.at
  )
}

async function saveBatchMoreRequest(
  ctx: Ctx,
  task: BatchHost,
  params: {
    batches: StoredBatch[]
    batch: StoredBatch
    q: Question
    request: string
    files?: AnswerUpload["files"]
    replaces?: number
  },
): Promise<Result<{ batchId: string; more: Question }>> {
  // Asking about an answered question takes the answer back: the question waits again.
  if (params.replaces !== undefined) {
    const reopened = await reopenAnswer(ctx, task, params.q.id, params.replaces)
    if (!reopened.ok) return reopened
  }
  if (params.files?.length) return badBatch("Send files with an answer, rather than Tell me more.")
  const { q } = params
  const updated: Question = {
    ...q,
    more: {
      request: params.request.trim().slice(0, 600),
      at: Math.max(ctx.clock.now(), (q.more?.at ?? q.found?.requestAt ?? 0) + 1),
      ...(q.more || q.found ? { replaces: q.more?.at ?? q.found?.requestAt ?? q.found?.at } : {}),
    },
  }
  params.batch.questions = params.batch.questions.map((it) => (it.id === q.id ? updated : it))
  await writeStoredBatches(ctx, task, params.batches)
  return ok({ batchId: params.batch.id, more: updated })
}

async function saveBatchAnswer(
  ctx: Ctx,
  task: BatchHost & Partial<Task>,
  params: {
    batch: StoredBatch
    q: Question
    answer: Exclude<BatchAnswer, { more: unknown }>
    options: AnswerUpload & { note?: string }
    replaces?: number
  },
): Promise<Result<{ batchId: string; answer: AnsweredQuestion; receipt: DeliveryReceipt }>> {
  const { replaces, ...given } = params
  const words = validateBatchAnswerSelection(given.q, given.answer)
  if (!words.ok) return words
  const saved = await recordBatchAnswerWithFiles(ctx, task, {
    ...given,
    words: words.data,
    ...(replaces !== undefined ? { replaces } : {}),
  })
  return saved.ok ? ok({ batchId: given.batch.id, ...saved.data }) : saved
}

/** The question `answer` answers: one that waits, or an answered one whose answer it replaces. */
async function answeredBy(
  ctx: Ctx,
  task: BatchHost,
  batch: StoredBatch,
  answer: BatchAnswer,
): Promise<Result<{ q: Question | undefined; replaces?: number }>> {
  const { id, replaces } = answer
  if (replaces === undefined) {
    const view = await currentBatchView(ctx, task, batch)
    return ok({ q: view.questions.find((it) => it.id === id) })
  }
  const q = await answeredMember(ctx, task, batch, { id, at: replaces })
  if (!q) return badBatch("that answer has changed since you saw it")
  if (task.stage !== "plan" || (await planBatchClosed(ctx, task, batch)))
    return badBatch("this answer is part of the approved Plan now")
  return ok({ q, replaces })
}

/** The batch that holds the answered question, while the batch the answer was given in still exists. */
const batchAnswered = (batches: StoredBatch[], answer: BatchAnswer): StoredBatch | undefined =>
  batches.some((b) => b.id === answer.batch) ? holdingBatch(batches, answer.id) : undefined

/** Whether the question reads differently now than when it was answered. */
const revisedSince = (q: Question, answer: BatchAnswer): boolean =>
  answer.revision !== undefined && questionRevision(q) !== answer.revision

type ExpectedQuestion = Pick<Question, "asked" | "question" | "gateId" | "found" | "session">

/** Whether an answer typed in a chat comes from a session that is no longer bound to this Terminal task. */
async function chatLeftTask(
  ctx: Ctx,
  task: BatchHost,
  via: AnswerUpload["via"],
  expected: ExpectedQuestion | undefined,
): Promise<boolean> {
  if (via !== "chat" || !expected?.session) return false
  return (await terminalTaskFor(ctx, expected.session))?.runtimeDir !== task.runtimeDir
}

export async function answerBatch(
  ctx: Ctx,
  task: BatchHost & Partial<Task>,
  answer: BatchAnswer,
  options: AnswerUpload & { expected?: ExpectedQuestion; note?: string } = {},
): Promise<
  Result<
    | { batchId: string; answer: AnsweredQuestion; receipt: DeliveryReceipt; reused?: true }
    | { batchId: string; more: Question }
  >
> {
  return withBatchLock(ctx, task, async () => {
    if (await chatLeftTask(ctx, task, options.via, options.expected))
      return badBatch("that session is no longer bound to this Terminal task")
    const batches = await readStoredBatches(ctx, task)
    const batch = batchAnswered(batches, answer)
    if (!batch) return badBatch("that batch is no longer current")
    const found = await answeredBy(ctx, task, batch, answer)
    if (!found.ok) return found
    const { q, replaces } = found.data
    if (!q || revisedSince(q, answer))
      return reuseSavedBatchAnswer(ctx, task, batch, answer, options)
    if (!matchesExpectedBatchQuestion(q, options.expected))
      return badBatch("that question changed before the answer was recorded")
    if ("more" in answer)
      return saveBatchMoreRequest(ctx, task, {
        batches,
        batch,
        q,
        request: answer.more.request,
        files: options.files,
        replaces,
      })
    return saveBatchAnswer(ctx, task, { batch, q, answer, options, replaces })
  })
}
