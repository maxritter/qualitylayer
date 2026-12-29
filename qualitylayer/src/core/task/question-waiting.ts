// How many questions still wait for the person, for `next` and for the Plan's gate.

import type { Ctx } from "../../ctx.ts"
import { PLACE_QUESTION_ID } from "./place.ts"
import { openQuestions, type Question } from "./question.ts"
import { questionsOwed } from "./questions-owed.ts"
import type { Task } from "./store.ts"

/** The open questions as `next` counts them: the start's place question is no question of the Plan. */
export function askedOf(questions: readonly Question[]): { questions?: number; place?: true } {
  const own = questions.filter((question) => question.id !== PLACE_QUESTION_ID).length
  return {
    ...(own > 0 ? { questions: own } : {}),
    ...(own < questions.length ? { place: true as const } : {}),
  }
}

/** The questions the Plan's approval waits for; the approval's own question is not one of them. */
export async function questionsBeforeApproval(ctx: Ctx, task: Task): Promise<number> {
  return questionsOwed(await openQuestions(ctx, task))
}

export const waitWords = (count: number): string =>
  `${count === 1 ? "1 question waits" : `${count} questions wait`} for the person's answer`

/** For `gate open plan`: why Approve is still locked, or null when no question holds it. */
export async function questionsHoldNote(ctx: Ctx, task: Task): Promise<string | null> {
  const count = await questionsBeforeApproval(ctx, task)
  return count === 0
    ? null
    : `${waitWords(count)}; Approve stays locked until then. In the chat ask for these answers alone: the Plan takes them in and opens again, and only an approval given after that counts.`
}
