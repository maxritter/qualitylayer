// What a change still waits for, beside what `done` checks: what only the person can give or answer.

import type { Ctx } from "../ctx.ts"
import { finalLetGo } from "./gate/final-approval.ts"
import { personNeeds, readNeeds } from "./need/need.ts"
import { isPlaceQuestion } from "./task/place-question.ts"
import { openQuestions } from "./task/question.ts"
import type { Task } from "./task/store.ts"

export type OpenItem = {
  id: string
  source: "need" | "judge" | "check" | "question"
  text: string
  /** The part of `text` a command, the repository or another agent wrote, and what names it. */
  said?: { lead: string; words: string }
}

/** The needs and questions that wait for the person; an approval question is asked at its gate. */
export async function waitsForPerson(ctx: Ctx, task: Task): Promise<OpenItem[]> {
  const needs = personNeeds(await readNeeds(ctx, task)).map(({ for: id, what }) => ({
    id,
    source: "need" as const,
    text: `${id}: ${what}`,
  }))
  // Where they approve is nothing to wait for once no approval of theirs is left.
  const free = (await finalLetGo(ctx, task)) !== null
  const asked = (await openQuestions(ctx, task))
    .filter((question) => question.gate === undefined && !(free && isPlaceQuestion(question)))
    .map(({ id, question }) => ({ id, source: "question" as const, text: question }))
  return [...needs, ...asked]
}
