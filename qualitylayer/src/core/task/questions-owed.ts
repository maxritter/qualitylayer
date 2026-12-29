// The one count of the questions a person owes: the task list, the task's first row, `next` and the
// Plan's gate all say this number.

import { isPlaceQuestion } from "./place-question.ts"
import type { Question } from "./question-types.ts"

/**
 * An approval's own question is answered by approving, and where the person answers from now on is
 * no question of the Plan: neither is one of them.
 */
export const questionsOwed = (
  open: readonly Pick<Question, "id" | "question" | "gate" | "item">[],
): number =>
  open.filter((q) => !isPlaceQuestion(q) && (q.gate === undefined || q.item !== undefined)).length
