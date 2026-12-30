// The answers Codex keeps as given by the person (`verified_answer`), for its agent often asks from a
// script: the record then holds no call that names the question or its choices.

import { asyncCall, CODEX_ASYNC_PICKER, stepAsyncReply } from "./session-proof-codex-async.ts"
import {
  asObject,
  type Call,
  completedCall,
  contentText,
  type NativeCall,
  parseJsonValue,
  parseStamp,
  type Row,
} from "./session-proof-types.ts"

/** A script of the agent's, or a call of its own, that opens the dialog and waits for the person. */
const ASKS = /request_user_input\s*\(/
/** The commands that open a review or a question of QualityLayer's. */
const OPENS_REVIEW = /qualitylayer\S*\s+(?:gate open|done|question ask|task start)\b/
const NOTE = "user_note: "
const NO_CHOICE = "None of the above"

type Running = Map<string, { at: number; asks: boolean; alone: boolean }>

/** A script often opens the review and asks in one go: its dialog came after the command that did so. */
function noteCommand(row: Row, running: Running): void {
  const item = asObject(asObject(row.payload)?.item)
  const at = parseStamp(row.timestamp)
  if (item?.type !== "CommandExecution" || at === null) return
  if (!OPENS_REVIEW.test(JSON.stringify(item.command ?? ""))) return
  // Once a script let go of its turn, a command can be from a later one, with its dialog still open.
  for (const call of running.values()) if (call.alone) call.at = Math.max(call.at, at)
}

/** Keeps the agent's calls that still run, and when each can have opened a dialog at the earliest. */
function follow(row: Row, running: Running): void {
  const call = row.type === "response_item" ? asObject(row.payload) : null
  if (call === null) noteCommand(row, running)
  if (typeof call?.call_id !== "string") return
  if (call.type === "custom_tool_call" || call.type === "function_call") {
    const at = parseStamp(row.timestamp)
    const asks =
      /request_user_input$/.test(String(call.name)) ||
      ASKS.test(String(call.input ?? call.arguments))
    if (at !== null) running.set(call.call_id, { at, asks, alone: true })
  } else if (/^Script running\b/.test(contentText(call.output))) {
    for (const open of running.values()) open.alone = false
  } else if (/_call_output$/.test(String(call.type))) running.delete(call.call_id)
}

/** When the dialog was opened at the earliest: by the calls that name it, else by any that waited then. */
function openedAt(running: Running): number | null {
  const calls = [...running.values()]
  const asking = calls.filter(({ asks }) => asks)
  const at = (asking.length > 0 ? asking : calls).map((call) => call.at)
  return at.length > 0 ? Math.min(...at) : null
}

/** One answer: the question, the choice taken and the words typed; null where a mark of the agent's is in it. */
function answerIn(value: unknown) {
  const { question, answer } = asObject(value) ?? {}
  if (typeof question !== "string" || typeof answer !== "string") return null
  // Codex adds the choice taken to the question, so a mark the agent wrote into its label shows there.
  if (question.includes(NOTE.trim())) return null
  const at = `\n${answer}`.indexOf(`\n${NOTE}`)
  const label = (at < 0 ? answer : answer.slice(0, at)).trim() || NO_CHOICE
  const typed = at < 0 ? [] : [answer.slice(at)]
  const taken = question.lastIndexOf(`\n${label}: `)
  return {
    question: taken < 0 ? question : question.slice(0, taken),
    options: taken < 0 ? [] : [{ label, description: question.slice(taken + label.length + 3) }],
    answers: [label, ...typed],
  }
}

/** The person's answers in this record as calls, each opened at the earliest it can have been. */
export function verifiedCalls(rows: readonly Row[]): NativeCall[] {
  const running: Running = new Map()
  return rows.flatMap((row): NativeCall[] => {
    follow(row, running)
    const payload = asObject(row.payload)
    if (row.type === "event_msg" && payload?.type === "task_started") running.clear()
    if (row.type !== "retained_context" || payload?.type !== "verified_answer") return []
    const recordedAt = openedAt(running)
    running.clear()
    const { call_id: id, questions } = payload
    if (typeof id !== "string" || !Array.isArray(questions) || recordedAt === null) return []
    const read = questions.map(answerIn).filter((entry) => entry !== null)
    return [
      {
        ...{ id, recordedAt, by: "person", onlyTaken: true },
        input: { questions: read.map(({ question, options }) => ({ question, options })) },
        result: {
          answers: Object.fromEntries(read.map(({ question, answers }) => [question, { answers }])),
        },
      },
    ]
  })
}

/** One row of a dialog the agent opened by a call that waits for the answer. */
function stepWaiting(row: Row, p: Record<string, unknown>, call: Call | null): Call | null {
  if (p.type === "function_call" && p.name === "request_user_input")
    return { input: parseJsonValue(p.arguments), recordedAt: parseStamp(row.timestamp) }
  // What a call that does not wait returns says only that its question stands.
  if (p.type !== "function_call_output" || call === null || call.questions !== undefined)
    return call
  return completedCall({ ...call, by: "person" as const }, parseJsonValue(p.output), row.timestamp)
}

/** One row of a dialog the agent opened by a call of its own, which holds the question itself. */
export function stepCodexRow(row: Row, id: string, call: Call | null): Call | null {
  if (row.type === "event_msg") return stepAsyncReply(row, id, call)
  const p = asObject(row.payload)
  if (p?.call_id !== id || row.type !== "response_item") return call
  return p.name === CODEX_ASYNC_PICKER ? asyncCall(row, p) : stepWaiting(row, p, call)
}
