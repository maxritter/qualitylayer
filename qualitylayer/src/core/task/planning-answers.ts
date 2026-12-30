import type { Ctx } from "../../ctx.ts"
import { type Need, needQuestionText, readNeeds } from "../need/need.ts"
import { type AnsweredQuestion, answeredQuestions } from "./question.ts"
import { readEvents, type Task } from "./store.ts"

/** Availability is task history when an existing Need owns this exact question and answer time. */
export const isNeedAvailabilityAnswer = (answer: AnsweredQuestion, needs: readonly Need[]) =>
  needs.some(
    (need) =>
      answer.id?.startsWith(`need-${need.for}-`) &&
      answer.at >= need.opened &&
      answer.question === needQuestionText(need),
  )

/** Original planning questions retain their identity when the person corrects or re-answers them. */
export async function planningQuestionAnswers(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<AnsweredQuestion[]> {
  const history = await answeredQuestions(ctx, task)
  const [events, needs] = await Promise.all([readEvents(ctx, task), readNeeds(ctx, task)])
  const approved = events.find(
    (event) => event.event === "gate_approved" && event.from === "plan",
  )?.ts
  const before = typeof approved === "number" ? approved : Infinity
  const key = (answer: AnsweredQuestion) => answer.id ?? `number:${answer.number}`
  const original = new Set(
    history
      .filter((answer) => answer.at <= before && !isNeedAvailabilityAnswer(answer, needs))
      .map(key),
  )
  return history.filter((answer) => original.has(key(answer)))
}
