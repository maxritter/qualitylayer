import { labelsOf, typedIn } from "./session-proof-labels.ts"
import { asObject, parseJsonValue, type SessionAnswer } from "./session-proof-types.ts"

function quotedField(value: string): string | null {
  try {
    return JSON.parse(`"${value.replace(/\r/g, "\\r").replace(/\n/g, "\\n")}"`) as string
  } catch {
    return null
  }
}

type QuestionIndex = {
  texts: Map<string, string>
  choices: Map<string, string[]>
  /** The questions that take several choices. */
  several: Set<string>
}

/** What was offered, and `typed` where the answer holds words no choice did. */
function besideChoices(index: QuestionIndex, question: string, labels: string[], value: unknown) {
  const joined = !Array.isArray(value) && index.several.has(question)
  const offered = index.choices.get(question) ?? []
  const typed = typedIn(labels, offered, joined)
  return { offered, ...(typed === undefined ? {} : { typed }) }
}

function indexQuestions(input: unknown): QuestionIndex | null {
  const questions = asObject(input)?.questions
  if (!Array.isArray(questions) || questions.length === 0) return null
  const texts = new Map<string, string>()
  const choices = new Map<string, string[]>()
  const several = new Set<string>()
  for (const q of questions) {
    const entry = asObject(q)
    if (typeof entry?.question !== "string") return null
    texts.set(entry.question, entry.question)
    if (entry.multiSelect || entry.multiple || entry.multi) several.add(entry.question)
    choices.set(
      entry.question,
      Array.isArray(entry.options)
        ? [
            ...new Set(
              entry.options.flatMap((option) => {
                const label = asObject(option)?.label
                return typeof label === "string" ? [label] : []
              }),
            ),
          ]
        : [],
    )
    if (typeof entry.id === "string") texts.set(entry.id, entry.question)
  }
  return { texts, choices, several }
}

function decodeObjectAnswers(
  answers: Record<string, unknown>,
  notes: Record<string, unknown> | null,
  index: QuestionIndex,
): SessionAnswer[] {
  const picked: SessionAnswer[] = []
  for (const [key, value] of Object.entries(answers)) {
    const question = index.texts.get(key)
    const labels = labelsOf(value, index.choices.get(question ?? "") ?? [])
    if (question === undefined || labels === null) return []
    const note = asObject(notes?.[question])?.notes
    picked.push({
      question,
      answer: labels.join(", "),
      labels,
      ...(typeof note === "string" && note !== "" ? { notes: note } : {}),
      ...besideChoices(index, question, labels, asObject(value)?.answers ?? value),
    })
  }
  return picked
}

function decodeQuotedAnswers(body: string, index: QuestionIndex): SessionAnswer[] {
  const picked: SessionAnswer[] = []
  let consumed = 0
  for (const pair of body.matchAll(/"((?:[^"\\]|\\.)*)"="((?:[^"\\]|\\.)*)"/g)) {
    if (body.slice(consumed, pair.index).includes('"')) return []
    const key = quotedField(pair[1] ?? "")
    const answer = quotedField(pair[2] ?? "")
    const question = key === null ? undefined : index.texts.get(key)
    if (question === undefined || !answer?.trim() || picked.some((i) => i.question === question))
      return []
    const labels = labelsOf(answer, index.choices.get(question) ?? [])
    if (!labels) return []
    picked.push({ question, answer, labels, ...besideChoices(index, question, labels, answer) })
    consumed = pair.index + pair[0].length
  }
  return body.slice(consumed).includes('"') ? [] : picked
}

/** Decode only answers to questions actually present in the recorded call. */
export function sessionAnswers(input: unknown, result: unknown): SessionAnswer[] {
  const index = indexQuestions(input)
  if (!index) return []
  const body = parseJsonValue(result)
  const answers = asObject(asObject(body)?.answers)
  if (answers !== null)
    return decodeObjectAnswers(answers, asObject(asObject(body)?.annotations), index)
  return typeof body === "string" ? decodeQuotedAnswers(body, index) : []
}
