import { err, ok, type Result } from "../../ctx.ts"
import { recommendedLabel } from "../../interaction/question-recommendations.ts"
import { type AnsweredQuestion, picksProblem, type Question } from "./question.ts"

export type AppAnswer = { revision?: string } & (
  | { id: string; choice: number }
  | { id: string; choices: number[]; note?: string }
  | { id: string; text: string }
  | { id: string; more: { request: string } }
  | { id: string; unsure: true }
)

export type AppAnswered = { answered: AnsweredQuestion } | { more: Question }

function parseMoreField(
  more: unknown,
  identity: { id: string; revision?: string },
): AppAnswer | null {
  if (more === true) return { ...identity, more: { request: "" } }
  if (typeof more !== "object" || more === null) return null
  const request = (more as Record<string, unknown>).request
  return { ...identity, more: { request: typeof request === "string" ? request : "" } }
}

function parseAnswerBody(
  body: Record<string, unknown>,
  identity: { id: string; revision?: string },
): AppAnswer | null {
  if (typeof body.choice === "number" && Number.isInteger(body.choice) && body.choice >= 0)
    return { ...identity, choice: body.choice }
  if (
    Array.isArray(body.choices) &&
    body.choices.length > 0 &&
    body.choices.length <= 6 &&
    body.choices.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0)
  )
    return {
      ...identity,
      choices: body.choices as number[],
      ...(typeof body.note === "string" && body.note.trim() !== ""
        ? { note: body.note.trim().slice(0, 4000) }
        : {}),
    }
  if (typeof body.text === "string" && body.text.trim() !== "")
    return { ...identity, text: body.text.trim().slice(0, 4000) }
  if (body.unsure === true) return { ...identity, unsure: true }
  return parseMoreField(body.more, identity)
}

/** The body of `POST …/question/answer`, checked. */
export function appAnswerOf(body: Record<string, unknown>): AppAnswer | null {
  const id = typeof body.id === "string" && body.id !== "" ? body.id : null
  if (id === null) return null
  if (
    body.revision !== undefined &&
    (typeof body.revision !== "string" || !/^[a-f0-9]{64}$/.test(body.revision))
  )
    return null
  const identity = { id, ...(typeof body.revision === "string" ? { revision: body.revision } : {}) }
  return parseAnswerBody(body, identity)
}

export function resolveAppAnswerWords(
  open: Question,
  answer: Exclude<AppAnswer, { more: { request: string } }>,
): Result<string> {
  // The Plan review has no Not sure: Agree is the recommendation there already.
  if ("unsure" in answer && open.gate !== undefined)
    return err({ code: "bad_args", message: "a review question has no Not sure; pick a choice" })
  if ("choices" in answer) {
    const problem = picksProblem(open, answer.choices)
    if (problem) return err({ code: "bad_args", message: problem })
  }
  const words =
    "choices" in answer
      ? answer.choices.map((i) => open.choices[i]?.label ?? "").join(" + ")
      : "choice" in answer
        ? open.choices[answer.choice]?.label
        : "text" in answer
          ? answer.text
          : recommendedLabel(open)
  if (words === undefined)
    return err({ code: "bad_args", message: "the question has no such choice" })
  // A choice that asks for words (Change…, Request changes…) is not sent on its own.
  if ("choice" in answer && open.choices[answer.choice]?.words === true)
    return err({ code: "bad_args", message: "say what should change in the field, then send it" })
  return ok(words)
}
