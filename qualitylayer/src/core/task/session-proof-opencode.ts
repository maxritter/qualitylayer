import type { NativeAgent } from "../agents/ids.ts"
import { CODEX_ASYNC_PICKER } from "./session-proof-codex-async.ts"
import {
  asObject,
  type Call,
  completedCall,
  contentText,
  parseJsonValue,
  parseStamp,
  type Row,
} from "./session-proof-types.ts"

/** The tools each hooked agent asks with, as its record names them. */
const HOOKED_PICKERS: Partial<Record<NativeAgent, readonly string[]>> = {
  "claude-code": ["AskUserQuestion"],
  codex: ["request_user_input", CODEX_ASYNC_PICKER],
  pi: ["ql_ask"],
  opencode: ["question"],
}

/** The ids of the picker calls a hooked agent's record holds, oldest first. */
export function hookedCallIds(rows: Row[], agent: NativeAgent): string[] {
  const names = HOOKED_PICKERS[agent] ?? []
  const asks = (name: unknown) => typeof name === "string" && names.includes(name)
  const ids = new Set<string>()
  for (const row of rows) {
    const p = asObject(row.payload)
    if (agent === "codex" && p?.type === "function_call" && asks(p.name))
      if (typeof p.call_id === "string") ids.add(p.call_id)
    const parts = agent === "opencode" ? p?.content : asObject(row.message)?.content
    for (const value of Array.isArray(parts) ? parts : []) {
      const part = asObject(value)
      if (asks(part?.name) && typeof part?.id === "string") ids.add(part.id)
    }
  }
  return [...ids]
}

function validClientQuestionHeader(part: Row): {
  input: unknown
  questions: unknown[]
  selections: unknown[]
  began: number
  ended: number
} | null {
  const state = asObject(part.state)
  const native = asObject(part.native)
  const time = asObject(part.time)
  const questions = asObject(state?.input)?.questions
  const selections = asObject(state?.metadata)?.answers
  const validItemId =
    typeof native?.itemId === "string" && /^fc_[a-f0-9]{16,128}$/.test(native.itemId)
  const validLists =
    Array.isArray(questions) &&
    questions.length > 0 &&
    Array.isArray(selections) &&
    selections.length === questions.length
  if (part.executed !== false || !validItemId || !validLists) return null
  const began = parseStamp(time?.created)
  const ran = parseStamp(time?.ran)
  const ended = parseStamp(time?.completed)
  if (began === null || ran === null || ended === null) return null
  if (ran < began || ended < ran) return null
  return { input: state?.input, questions, selections, began, ended }
}

function clientQuestion(part: Row): Call | null {
  const header = validClientQuestionHeader(part)
  if (!header) return null
  const answers = Object.create(null) as Record<string, string[]>
  for (let n = 0; n < header.questions.length; n++) {
    const question = asObject(header.questions[n])?.question
    const selected = header.selections[n]
    const validQuestion =
      typeof question === "string" && Boolean(question.trim()) && !Object.hasOwn(answers, question)
    const validSelected =
      Array.isArray(selected) &&
      selected.length > 0 &&
      selected.every((choice) => typeof choice === "string" && Boolean(choice.trim()))
    if (!validQuestion || !validSelected) return null
    answers[question] = selected as string[]
  }
  const call = { input: header.input, recordedAt: header.began, by: "person" as const }
  return completedCall(call, { answers }, header.ended)
}

export function stepOpencodePart(
  row: Row,
  part: Record<string, unknown> | null,
  id: string,
): { matched: true; call: Call | null; abort?: boolean } | { matched: false } {
  const isQuestionTool =
    row.type === "assistant" && part?.type === "tool" && part.id === id && part.name === "question"
  if (!isQuestionTool) return { matched: false }
  const state = asObject(part.state)
  if (state?.status !== "completed") return { matched: true, call: null, abort: true }
  const next =
    part.executed === true
      ? completedCall(
          { input: state.input, recordedAt: parseStamp(asObject(part.time)?.created) },
          parseJsonValue(contentText(state.content)),
          asObject(part.time)?.completed,
        )
      : clientQuestion(part)
  return { matched: true, call: next }
}
