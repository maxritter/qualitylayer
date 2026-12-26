// What a changed answer says: the choices picked instead, or the person's own words.

import { err, ok, type Result } from "../../ctx.ts"
import { matchOptions } from "./question-parse.ts"
import { type AnswerChange, type AnsweredQuestion, trimQuestionText } from "./question-types.ts"

export type NextAnswer = Pick<
  AnsweredQuestion,
  "choice" | "words" | "picked" | "pickedLabels" | "note"
>

function computeMultiChange(
  labels: string[],
  asked: number[] | undefined,
  own: string | undefined,
): Result<NextAnswer> {
  const picks = [...(asked ?? [])].sort((a, b) => a - b)
  const invalid =
    new Set(picks).size !== picks.length ||
    picks.some((i) => !Number.isInteger(i) || labels[i] === undefined) ||
    (picks.length === 0 && own === undefined)
  if (invalid)
    return err({ code: "bad_args", message: "pick at least one choice, each at most once" })
  if (picks.length > 0) {
    const chosen = picks.map((i) => labels[i] ?? "")
    return ok({
      choice: [...chosen, ...(own !== undefined ? [own] : [])].join(" + "),
      picked: picks,
      pickedLabels: chosen,
      ...(own !== undefined ? { note: own } : {}),
    })
  }
  const named = matchOptions(
    own ?? "",
    labels.map((label) => ({ label })),
  )
  return ok({
    choice: own ?? "",
    words: true,
    ...(named !== null ? { picked: named, pickedLabels: named.map((i) => labels[i] ?? "") } : {}),
  })
}

export function computeNextAnswer(
  entry: AnsweredQuestion,
  input: AnswerChange,
): Result<NextAnswer> {
  const labels = entry.choices ?? []
  const own = trimQuestionText(input.text, 2000)
  const asked = input.choices ?? (input.choice !== undefined ? [input.choice] : undefined)
  if (entry.multi === true && (asked !== undefined || own !== undefined))
    return computeMultiChange(labels, asked, own)
  if (input.choices !== undefined)
    return err({ code: "bad_args", message: "this question takes one choice, not several" })
  const label = input.choice !== undefined ? labels[input.choice] : own
  if (label === undefined)
    return err({ code: "bad_args", message: "expected { number, choice | choices | text }" })
  return ok({ choice: label, ...(labels.includes(label) ? {} : { words: true as const }) })
}
