import {
  asObject,
  parseStamp,
  type Row,
  type SessionRequest,
  type UserMessageProof,
} from "./session-proof-types.ts"

/** A script of the agent's, or a call of its own, that opens the dialog and waits for the person. */
const ASKS = /request_user_input\s*\(/
const NOTE = "user_note: "

/** When the agent opened a dialog, in a row of its work; null in every other row. */
function askedIn(row: Row): number | null {
  const call = row.type === "response_item" ? asObject(row.payload) : null
  if (call?.type !== "custom_tool_call" && call?.type !== "function_call") return null
  const asks =
    /request_user_input$/.test(String(call.name)) || ASKS.test(String(call.input ?? call.arguments))
  return asks ? parseStamp(row.timestamp) : null
}

/** What the person typed beside or instead of a choice; null where a choice itself holds the mark. */
function noteOf(entry: Record<string, unknown> | null): string | null {
  const { question, answer } = entry ?? {}
  if (typeof question !== "string" || typeof answer !== "string") return null
  // Codex adds the label of the choice taken to the question, so a mark the agent wrote shows there.
  if (question.includes(NOTE.trim())) return null
  const at = `\n${answer}`.indexOf(`\n${NOTE}`)
  return at < 0 ? null : answer.slice(at + NOTE.length).trim() || null
}

/** The words in one row of answers; none in any other row. */
function wordsIn(row: Row, request: SessionRequest, recordedAt: number): UserMessageProof[] {
  const { call_id: callId, questions } = asObject(row.payload) ?? {}
  if (typeof callId !== "string" || !Array.isArray(questions)) return []
  return questions.flatMap((value) => {
    const entry = asObject(value)
    const prompt = noteOf(entry)
    const dialog = { callId, question: String(entry?.question) }
    return prompt === null ? [] : [{ ...request, prompt, recordedAt, dialog }]
  })
}

/**
 * What the person typed into Codex's question dialog, from the answers Codex itself keeps as given by
 * the person (`verified_answer`): the only trace where its agent asks from a script. The words count
 * from the first dialog the turn opened since the answer before, the earliest they can belong to.
 */
export function codexAnswers(rows: readonly Row[], request: SessionRequest): UserMessageProof[] {
  const found: UserMessageProof[] = []
  let asked: number | null = null
  for (const row of rows) {
    asked ??= askedIn(row)
    const kind = `${row.type}:${asObject(row.payload)?.type}`
    if (kind === "retained_context:verified_answer" && asked !== null)
      found.push(...wordsIn(row, request, asked))
    if (kind === "retained_context:verified_answer" || kind === "event_msg:task_started")
      asked = null
  }
  return found
}
