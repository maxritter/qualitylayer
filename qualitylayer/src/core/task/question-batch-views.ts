import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { BatchStrip, DeliveryReceipt } from "../../interaction/contracts.ts"
import { type AnsweredQuestion, answeredQuestions, type Question } from "./question.ts"
import {
  badBatch,
  currentBatchView,
  latestBatchAnswer,
  openBatches,
  readStoredBatches,
  type StoredBatch,
} from "./question-batch-store.ts"
import type { Task } from "./store.ts"

export type ClarificationRequest = {
  batch: string
  id: string
  request: string
  request_at: number
  question: string
  choices: string[]
  points: number[]
}

/** Delivery is not completion: a later next still owes every unanswered clarification. */
export async function pendingClarifications(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<ClarificationRequest[]> {
  const requests: ClarificationRequest[] = []
  for (const batch of await readStoredBatches(ctx, task)) {
    for (const q of (await currentBatchView(ctx, task, batch)).questions) {
      if (!q.more || q.more.cancelled !== undefined) continue
      requests.push({
        batch: batch.id,
        id: q.id,
        request: q.more.request,
        request_at: q.more.at,
        question: q.question,
        choices: q.choices.map((choice) => choice.label),
        points: batch.links.find((link) => link.questionId === q.id)?.points ?? [],
      })
    }
  }
  return requests
}

export function clarificationInstructions(requests: { id: string; request_at?: number }[]): string {
  const first = requests[0]
  if (!first) return ""
  return `The person pressed Tell me more on ${requests.map((request) => request.id).join(", ")}; this is not an answer. Explain the missing context in plain words and reword that question and its choices where needed. Write a JSON patch with ${first.request_at === undefined ? "" : `\`request_at: ${first.request_at}\`, `}\`found: {text, evidence}\` and only the wording that changes. Run \`qualitylayer question more ${first.id} --file <json>\` now. Update only that question; do not republish or answer the batch. Process every listed clarification before waiting again. A delivered request stays open until this update succeeds, the person cancels it or answers the question.`
}

/**
 * The batch that waits, as the card's strip shows it: every member in order with the answers
 * already given, or null when nothing is open (a batch all answered leaves no strip).
 */
export async function batchStrip(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<BatchStrip | null> {
  const open = (await openBatches(ctx, task, await readStoredBatches(ctx, task))).map(
    (b) => b.stored,
  )
  const batch = open.at(-1)
  if (!batch) return null
  const history = await answeredQuestions(ctx, task)
  const members = open
    .flatMap((b) => b.questions.filter((q) => !b.cancelled?.[q.id]))
    .map((q, index) => {
      const answer = latestBatchAnswer(history, q)
      return {
        id: q.id,
        number: index + 1,
        text: q.question,
        recommended: q.recommended,
        ...(q.recommendedChoices
          ? { recommendedChoices: [...q.recommendedChoices], multi: q.multi }
          : {}),
        ...(answer && !answer.reopened ? { answer: answer.choice } : {}),
      }
    })
  return {
    id: batch.id,
    ...(batch.step ? { step: batch.step } : {}),
    ...(open.length === 1 && batch.title ? { title: batch.title } : {}),
    ...(open.length === 1 && batch.ahead ? { ahead: batch.ahead } : {}),
    members,
  }
}

/** The stored batch in the form `question ask --batch` takes, so an edit and resend needs no file. */
function questionEcho<T extends Pick<Question, "recommended" | "recommendedChoices" | "multi">>(
  question: T,
) {
  return {
    ...question,
    recommended: question.multi
      ? [...(question.recommendedChoices ?? [question.recommended])]
      : question.recommended,
  }
}

export async function showBatch(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
): Promise<Result<{ batch: Record<string, unknown>; answers: Record<string, string> }>> {
  const all = await readStoredBatches(ctx, task)
  const batch =
    all.find((b) => b.id === id) ?? all.findLast((b) => b.questions.some((q) => q.id === id))
  if (!batch) return badBatch(`no batch has the id ${id} in this task`)
  const history = await answeredQuestions(ctx, task)
  const answers: Record<string, string> = {}
  const questions = batch.questions
    .filter((q) => !batch.cancelled?.[q.id])
    .map((q) => {
      const answer = latestBatchAnswer(history, q)
      if (answer && !answer.reopened) answers[q.id] = answer.choice
      const {
        asked: _asked,
        session: _session,
        agent: _agent,
        more: _more,
        found: _found,
        stopped: _stopped,
        front: _front,
        earlier: _earlier,
        ...member
      } = q
      return {
        ...questionEcho(member),
        points: batch.links.find((l) => l.questionId === q.id)?.points ?? [],
      }
    })
  return ok({
    batch: {
      id: batch.id,
      ...(batch.title ? { title: batch.title } : {}),
      ...(batch.ahead ? { ahead: batch.ahead } : {}),
      ...(batch.small ? { small: batch.small } : {}),
      ...(batch.whyAnother ? { why_another: batch.whyAnother } : {}),
      questions,
    },
    answers,
  })
}

function receiptForQuestion(
  batch: StoredBatch,
  q: Question,
  history: AnsweredQuestion[],
): DeliveryReceipt | null {
  const a = latestBatchAnswer(history, q)
  if (!a || a.reopened) return null
  const reply = batch.replies?.[`${q.id}:${a.at}`] ?? batch.replies?.[q.id]
  const replied = reply?.answerAt === a.at ? reply : undefined
  // An answer given in the agent's own chat was read there and is worked in: nobody replies to it.
  const acted = replied ?? (a.via === "chat" && a.delivered !== false ? { at: a.at } : undefined)
  const handed = Boolean(acted || a.delivered)
  const state = acted ? "acted" : handed ? "picked-up" : "saved"
  return {
    id: `${batch.id}:${q.id}:${a.at}`,
    kind: "question",
    state,
    saved: a.at,
    pickedUp: a.pickedAt ?? (a.via === "chat" && a.delivered !== false ? a.at : null),
    acted: acted?.at ?? null,
    reply: replied?.text ?? null,
    ...(handed
      ? {
          choice: a.choice,
          ...(a.note !== undefined ? { note: a.note } : {}),
          ...(a.pickedLabels?.length ? { labels: [...a.pickedLabels] } : {}),
        }
      : {}),
  }
}

export async function batchReceipts(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<DeliveryReceipt[]> {
  const history = await answeredQuestions(ctx, task)
  const batches = await readStoredBatches(ctx, task)
  return batches.flatMap((b) =>
    b.questions.flatMap((q) => {
      const receipt = receiptForQuestion(b, q, history)
      return receipt ? [receipt] : []
    }),
  )
}
