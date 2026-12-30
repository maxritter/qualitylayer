import { questionsAhead } from "../core/task/question-ahead.ts"
import { recommendedIndices } from "../interaction/question-recommendations.ts"
import type { Asked, Ordered } from "./focus-question-model.ts"

export function aheadWords(question: { number: number; ahead?: number; of?: number }): string {
  const ahead = questionsAhead(question)
  return ahead === undefined ? "" : ahead === 0 ? "last questions" : `about ${ahead} to come`
}

export function ordered(
  question: Pick<Asked, "choices" | "recommended" | "recommendedChoices" | "multi">,
  inOrder = false,
): Ordered[] {
  const all = question.choices.map((choice, index) => ({
    choice,
    index,
    recommended: recommendedIndices(question).includes(index),
  }))
  if (inOrder) return all
  return [...all.filter((c) => c.recommended), ...all.filter((c) => !c.recommended)]
}
