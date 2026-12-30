// Codex's question tool that does not wait (0.180): the call returns at once, and the answer arrives as a
// message that repeats the agent's question beside what the person chose or typed.

import {
  asObject,
  type Call,
  completedCall,
  contentText,
  parseJsonValue,
  parseStamp,
  type Row,
} from "./session-proof-types.ts"

export const CODEX_ASYNC_PICKER = "request_user_input_async"
const [OPENS, CLOSES] = [
  "<send_user_message_question_reply>",
  "</send_user_message_question_reply>",
]

/** The answers in such a message: which question of which call, and what was chosen or typed. Null for any other message. */
export function asyncReplies(
  words: string,
): { id: string; index: number; answer: string }[] | null {
  const said = words.trim()
  if (!said.startsWith(OPENS) || !said.endsWith(CLOSES)) return null
  const entries = parseJsonValue(said.slice(OPENS.length, -CLOSES.length))
  return (Array.isArray(entries) ? entries : []).flatMap((value) => {
    const { questionItemId, answer } = asObject(value) ?? {}
    const at = parseJsonValue(questionItemId)
    if (!Array.isArray(at) || at[0] !== CODEX_ASYNC_PICKER || typeof answer !== "string") return []
    return typeof at[1] === "string" && typeof at[2] === "number"
      ? [{ id: at[1], index: at[2], answer }]
      : []
  })
}

/** The questions of such a call in the form of every other dialog. */
function asyncQuestions(input: unknown) {
  const questions = asObject(input)?.questions
  return (Array.isArray(questions) ? questions : []).map((value) => {
    const { title, options } = asObject(value) ?? {}
    const labels = Array.isArray(options) ? options : []
    return { question: title, options: labels.map((label) => ({ label })) }
  })
}

export const asyncCall = (row: Row, { arguments: raw }: Record<string, unknown>): Call => {
  const input = parseJsonValue(raw)
  const questions = { questions: asyncQuestions(input) }
  return { input, questions, recordedAt: parseStamp(row.timestamp) }
}

/** The person's answer to that call, once the row is the message that holds it. */
export function stepAsyncReply(row: Row, id: string, call: Call | null): Call | null {
  const item = asObject(asObject(row.payload)?.item)
  if (call?.questions === undefined || item?.type !== "UserMessage") return call
  const replies = asyncReplies(contentText(item.content))?.filter((reply) => reply.id === id) ?? []
  if (replies.length === 0) return call
  const { questions } = call.questions as { questions: ReturnType<typeof asyncQuestions> }
  const answers = replies.map(({ index, answer }) => [questions[index]?.question, [answer]])
  return completedCall(
    { ...call, by: "person" as const },
    { answers: Object.fromEntries(answers) },
    row.timestamp,
  )
}
