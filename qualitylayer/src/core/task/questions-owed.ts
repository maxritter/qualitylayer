// The one count of the questions a person owes: the task list, the task's first row, `next` and the
// Plan's gate all say this number.

import type { Question } from "./question-types.ts"

/** An approval's own question is answered by approving, so it is not one of them. */
export const questionsOwed = (open: readonly Pick<Question, "gate" | "item">[]): number =>
  open.filter(({ gate, item }) => gate === undefined || item !== undefined).length
