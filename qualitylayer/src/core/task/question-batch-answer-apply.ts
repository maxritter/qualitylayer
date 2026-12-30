import { randomUUID } from "node:crypto"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { BatchAnswer, DeliveryReceipt } from "../../interaction/contracts.ts"
import { recommendedLabel } from "../../interaction/question-recommendations.ts"
import { applyGatePick, readGate } from "../gate/gate.ts"
import { type AnswerUpload, withAnswerFiles } from "./answer-files.ts"
import { IN_OWN_WORDS } from "./prompt-words.ts"
import { type AnsweredQuestion, answerQuestion, picksProblem, type Question } from "./question.ts"
import {
  type BatchHost,
  badBatch,
  currentBatchView,
  type StoredBatch,
} from "./question-batch-store.ts"
import { batchReceipts } from "./question-batch-views.ts"
import type { Task } from "./store.ts"

export function validateBatchAnswerSelection(
  q: Question,
  answer: Exclude<BatchAnswer, { more: { request: string } }>,
): Result<string> {
  if (q.gate && "unsure" in answer)
    return badBatch("a review question has no Not sure; pick a choice")
  if (
    "choice" in answer &&
    (!Number.isInteger(answer.choice) ||
      !q.choices[answer.choice] ||
      q.choices[answer.choice]?.words)
  )
    return badBatch("pick a valid choice, or send your own words")
  if ("choices" in answer) {
    const problem = picksProblem(q, answer.choices)
    if (problem) return badBatch(problem)
  }
  if ("text" in answer && (!answer.text.trim() || answer.text.length > 4000))
    return badBatch("give an answer of 1 to 4000 characters")
  const words =
    "choices" in answer
      ? answer.choices.map((i) => q.choices[i]?.label ?? "").join(" + ")
      : "choice" in answer
        ? String(answer.choice + 1)
        : "text" in answer
          ? answer.text
          : recommendedLabel(q)
  return ok(words)
}

async function applyBatchGatePick(
  ctx: Ctx,
  task: BatchHost & Partial<Task>,
  params: {
    batch: StoredBatch
    q: Question
    answer: Exclude<BatchAnswer, { more: { request: string } }>
    words: string
    options: AnswerUpload & { note?: string }
    originReceipt: string
  },
): Promise<Result<void>> {
  const { batch, q, answer, words, options, originReceipt } = params
  const gate = await readGate(ctx, task)
  if (!gate || !task.slug) return badBatch("a review belongs to its current task")
  if (!q.item && (await currentBatchView(ctx, task, batch)).questions.some((o) => o.id !== q.id))
    return badBatch("answer the remaining questions before approval")
  const pick = "choice" in answer ? (q.choices[answer.choice]?.label ?? "") : words
  const typed = options.via === "chat" && "text" in answer
  const applied = await applyGatePick(ctx, task as Task, gate, {
    item: q.item,
    pick,
    notes: options.note?.trim() || undefined,
    by: options.via === "chat" ? "chat" : "cockpit",
    choices: q.choices.map((c) => c.label),
    question: { id: q.id, number: q.number, receipt: originReceipt },
    typed,
  })
  if (!applied.ok) return applied
  if (applied.data !== "refused") return ok(undefined)
  return badBatch(typed ? IN_OWN_WORDS : "use this review's current choices")
}

async function saveAnsweredBatchMember(
  ctx: Ctx,
  task: BatchHost & Partial<Task>,
  params: {
    batch: StoredBatch
    q: Question
    answer: Exclude<BatchAnswer, { more: { request: string } }>
    words: string
    options: AnswerUpload & { note?: string }
    replaces?: number
    files?: Awaited<Parameters<Parameters<typeof withAnswerFiles>[3]>[0]>
  },
): Promise<Result<{ answer: AnsweredQuestion; receipt: DeliveryReceipt }>> {
  const { batch, q, answer, words, options, files } = params
  const originReceipt = q.gate ? randomUUID() : undefined
  if (q.gate) {
    const gateResult = await applyBatchGatePick(ctx, task, {
      batch,
      q,
      answer,
      words,
      options,
      originReceipt: originReceipt ?? "",
    })
    if (!gateResult.ok) return gateResult
  }
  const said = await answerQuestion(ctx, task, words, {
    open: q,
    preserveOpen: true,
    literalWords: "text" in answer,
    ...(options.note?.trim() ? { note: options.note.trim() } : {}),
    ...("choices" in answer
      ? { picks: answer.choices, ...(answer.note ? { note: answer.note } : {}) }
      : {}),
    via: options.via ?? "app",
    ...(files ? { files } : {}),
    ...(originReceipt ? { originReceipt } : {}),
    ...("unsure" in answer ? { unsure: true } : {}),
    ...(params.replaces !== undefined ? { replaces: params.replaces } : {}),
  })
  if (!said.ok) return said
  if (!said.data.entry) return badBatch("no answer was recorded")
  const receipt = (await batchReceipts(ctx, task)).find(
    (r) => r.id === `${batch.id}:${q.id}:${said.data.entry?.at}`,
  )
  return receipt ? ok({ answer: said.data.entry, receipt }) : badBatch("no receipt was recorded")
}

export function recordBatchAnswerWithFiles(
  ctx: Ctx,
  task: BatchHost & Partial<Task>,
  params: {
    batch: StoredBatch
    q: Question
    answer: Exclude<BatchAnswer, { more: { request: string } }>
    words: string
    options: AnswerUpload & { note?: string }
    replaces?: number
  },
): Promise<Result<{ answer: AnsweredQuestion; receipt: DeliveryReceipt }>> {
  return withAnswerFiles(ctx, task, params.options, (files) =>
    saveAnsweredBatchMember(ctx, task, { ...params, files }),
  )
}
