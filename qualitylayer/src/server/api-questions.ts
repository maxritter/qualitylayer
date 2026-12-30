import type { Incoming } from "../core/interaction-docs/attachments.ts"
import { withAnswerFiles } from "../core/task/answer-files.ts"
import {
  type AnswerChange,
  answeredQuestions,
  cancelMore,
  changeAnswer,
} from "../core/task/question.ts"
import { answerFromApp, appAnswerOf } from "../core/task/question-app.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { locate, refuseArchived } from "./api-projects.ts"
import { openChosenPullRequest } from "./api-ship.ts"
import { refuseAskedThere } from "./one-place.ts"
import { wakeTaskSession } from "./task-wake.ts"

export { postTaskPicker } from "./api-task-picker.ts"

export async function postQuestionAnswer(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
  files: Incoming[] = [],
) {
  const answer = appAnswerOf(body)
  if (answer === null) {
    return err({
      code: "bad_args",
      message: "expected { id, choice | text | more: { request } | unsure: true }",
    })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const refused = await refuseArchived(ctx, found.data.task, "answering")
  if (!refused.ok) return refused
  const elsewhere = await refuseAskedThere(ctx, found.data.task, answer.id)
  if (!elsewhere.ok) return elsewhere
  const answered = await answerFromApp(ctx, found.data.task, answer, { files })
  if (answered.ok && "answered" in answered.data) await openChosenPullRequest(ctx, found.data.task)
  if (answered.ok) await wakeForAnswer(ctx, found.data.task, answer.id, "more" in answered.data)
  return answered
}

/** The agent ended its turn on the question: its answer, or Tell me more, brings it back. */
async function wakeForAnswer(ctx: Ctx, task: Task, id: string, more: boolean): Promise<void> {
  // A session that waits with `question poll --wait` may have read the answer already.
  const saved = (await answeredQuestions(ctx, task)).findLast((entry) => entry.id === id)
  if (!more && saved?.delivered !== false) return
  await wakeTaskSession(ctx, task, {
    kind: "answers-ready",
    questionIds: [id],
    ...(more ? { more } : {}),
  }).catch(() => {})
}

function answerChangeOf(body: Record<string, unknown>): AnswerChange | null {
  const { number, choice, choices, text, id, replaces } = body
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return null
  if (choices !== undefined && (!Array.isArray(choices) || !choices.every(Number.isInteger)))
    return null
  if (id !== undefined && typeof id !== "string") return null
  if (replaces !== undefined && typeof replaces !== "number") return null
  return {
    number,
    ...(id !== undefined ? { id } : {}),
    ...(replaces !== undefined ? { replaces } : {}),
    ...(typeof choice === "number" && Number.isInteger(choice) ? { choice } : {}),
    ...(choices !== undefined ? { choices: choices as number[] } : {}),
    ...(typeof text === "string" ? { text } : {}),
  }
}

export async function postQuestionCancel(ctx: Ctx, id: string) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const cancelled = await cancelMore(ctx, found.data.task)
  return cancelled.ok ? ok({ question: cancelled.data }) : cancelled
}

export async function postQuestionChange(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
  files: Incoming[] = [],
) {
  const change = answerChangeOf(body)
  if (change === null)
    return err({ code: "bad_args", message: "expected { number, choice | choices | text }" })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const changed = await withAnswerFiles(ctx, found.data.task, { files }, (saved) =>
    changeAnswer(ctx, found.data.task, change, saved),
  )
  return changed.ok ? ok({ answered: changed.data }) : changed
}
