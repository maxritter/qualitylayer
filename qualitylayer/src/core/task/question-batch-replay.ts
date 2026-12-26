// The same batch answer sent twice (a retry, a second window): the saved one is given back, once it is
// known to be the same answer.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { BatchAnswer, DeliveryReceipt } from "../../interaction/contracts.ts"
import type { AnswerUpload } from "./answer-files.ts"
import { type AnsweredQuestion, answeredQuestions } from "./question.ts"
import { badBatch, type StoredBatch } from "./question-batch-store.ts"
import { batchReceipts } from "./question-batch-views.ts"
import type { Task } from "./store.ts"

type PickedAnswer = Extract<BatchAnswer, { choice: number } | { choices: number[] }>

function samePicks(saved: AnsweredQuestion, answer: PickedAnswer): boolean {
  if (saved.words) return false
  if ("choice" in answer) return !saved.picked && saved.choices?.[answer.choice] === saved.choice
  const picks = [...answer.choices].sort((a, b) => a - b)
  return JSON.stringify(picks) === JSON.stringify(saved.picked)
}

/** A replay must match what was saved. Files cannot be identified by their names alone. */
function sameAnswer(saved: AnsweredQuestion, answer: BatchAnswer): boolean {
  if ("more" in answer || saved.files?.length) return false
  if ("unsure" in answer || saved.kind === "unsure")
    return "unsure" in answer && saved.kind === "unsure"
  if ("text" in answer) return saved.words === true && answer.text.trim() === saved.choice
  return samePicks(saved, answer)
}

export async function reuseSavedBatchAnswer(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  batch: StoredBatch,
  answer: BatchAnswer,
  options: AnswerUpload & { note?: string },
): Promise<
  Result<{ batchId: string; answer: AnsweredQuestion; receipt: DeliveryReceipt; reused?: true }>
> {
  const saved =
    answer.revision === undefined
      ? undefined
      : (await answeredQuestions(ctx, task)).findLast(
          (entry) =>
            entry.id === answer.id && entry.revision === answer.revision && !entry.reopened,
        )
  if (saved) {
    if (options.files?.length || saved.note !== options.note?.trim() || !sameAnswer(saved, answer))
      return err({
        code: "held",
        message: "This question was already answered. Your answer wasn’t saved.",
      })
    const receipt = (await batchReceipts(ctx, task)).find(
      (row) => row.id === `${batch.id}:${answer.id}:${saved.at}`,
    )
    if (receipt) return ok({ batchId: batch.id, answer: saved, receipt, reused: true })
  }
  return badBatch("The question changed. Read the current question before answering.")
}
