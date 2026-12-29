import type { NativeAgent } from "../agents/ids.ts"
import { answeredBy } from "./session-proof-answered-by.ts"
import { verifiedCalls } from "./session-proof-codex-answers.ts"
import { nativeCalls } from "./session-proof-native-calls.ts"
import { hookedCallIds, stepOpencodePart } from "./session-proof-opencode.ts"
import {
  asObject,
  type Call,
  completedCall,
  contentText,
  type NativeCall,
  parseJsonValue,
  parseStamp,
  RECORDED_PICKERS,
  type Row,
} from "./session-proof-types.ts"

function skipClaudeRow(row: Row, message: Record<string, unknown> | null): boolean {
  if (row.type === "api-request-blob" || parseStamp(row.timestamp) === null) return true
  const validRole = message?.role === "assistant" || message?.role === "user"
  if (!validRole) return true
  return row.type !== undefined && row.type !== message.role
}

function stepClaudePart(
  row: Row,
  message: Record<string, unknown> | null,
  part: Record<string, unknown> | null,
  id: string,
  call: Call | null,
): Call | null {
  if (
    message?.role === "assistant" &&
    part?.type === "tool_use" &&
    part.id === id &&
    part.name === "AskUserQuestion"
  )
    return { input: part.input, recordedAt: parseStamp(row.timestamp) }
  const isMatchingResult =
    message?.role === "user" &&
    part?.type === "tool_result" &&
    part.tool_use_id === id &&
    part.is_error !== true
  if (isMatchingResult && call) {
    const own = asObject(row.toolUseResult)
    return completedCall(
      { ...call, by: answeredBy(row, call.input) },
      own?.answers !== undefined ? own : parseJsonValue(contentText(part.content)),
      row.timestamp,
    )
  }
  return call
}

function stepCodexRow(row: Row, id: string, call: Call | null): Call | null {
  const p = asObject(row.payload)
  if (p?.call_id !== id || row.type !== "response_item") return call
  if (p.type === "function_call" && p.name === "request_user_input")
    return { input: parseJsonValue(p.arguments), recordedAt: parseStamp(row.timestamp) }
  if (p.type === "function_call_output" && call)
    return completedCall(
      { ...call, by: "person" as const },
      parseJsonValue(p.output),
      row.timestamp,
    )
  return call
}

function isPiToolResult(message: Record<string, unknown> | null, id: string): boolean {
  return (
    message?.role === "toolResult" &&
    message.toolCallId === id &&
    message.toolName === "ql_ask" &&
    message.isError !== true
  )
}

function isPiToolCallPart(
  message: Record<string, unknown> | null,
  part: Record<string, unknown> | null,
  id: string,
): boolean {
  return (
    message?.role === "assistant" &&
    part?.type === "toolCall" &&
    part.id === id &&
    part.name === "ql_ask"
  )
}

function stepRowParts(params: {
  row: Row
  agent: NativeAgent
  message: Record<string, unknown> | null
  id: string
  call: Call | null
}): { call: Call | null; abort?: boolean } {
  const { row, agent, message, id } = params
  let call = params.call
  const parts = agent === "opencode" ? asObject(row.payload)?.content : message?.content
  for (const value of Array.isArray(parts) ? parts : []) {
    const part = asObject(value)
    if (agent === "claude-code") call = stepClaudePart(row, message, part, id, call)
    else if (agent === "pi" && part && isPiToolCallPart(message, part, id))
      call = { input: part.arguments, recordedAt: parseStamp(row.timestamp) }
    else if (agent === "opencode") {
      const stepped = stepOpencodePart(row, part, id)
      if (stepped.matched) {
        if (stepped.abort) return { call: null, abort: true }
        call = stepped.call
      }
    }
  }
  return { call }
}

export function callIn(rows: Row[], agent: NativeAgent, id: string): Call | null {
  if (RECORDED_PICKERS.has(agent))
    return nativeCalls(rows, agent).find((call) => call.id === id) ?? null
  let call: Call | null = null
  for (const row of rows) {
    const message = asObject(row.message)
    if (agent === "claude-code" && skipClaudeRow(row, message)) continue
    if (agent === "codex") {
      call = stepCodexRow(row, id, call)
      continue
    }
    if (agent === "pi" && call && isPiToolResult(message, id)) {
      const said = parseJsonValue(contentText(message?.content))
      call = completedCall({ ...call, by: "person" as const }, said, row.timestamp)
      continue
    }
    const stepped = stepRowParts({ row, agent, message, id, call })
    if (stepped.abort) return null
    call = stepped.call
  }
  if (agent !== "codex" || call?.result !== undefined) return call
  return verifiedCalls(rows).find((kept) => kept.id === id) ?? call
}

const pickerIds = (rows: Row[], agent: NativeAgent): string[] => [
  ...new Set([
    ...hookedCallIds(rows, agent),
    ...(agent === "codex" ? verifiedCalls(rows).map(({ id }) => id) : []),
  ]),
]

/** Every picker call a record holds, oldest first. */
export const pickerCallsIn = (rows: Row[], agent: NativeAgent): NativeCall[] =>
  RECORDED_PICKERS.has(agent)
    ? nativeCalls(rows, agent)
    : pickerIds(rows, agent).flatMap((id) => {
        const call = callIn(rows, agent, id)
        return call === null ? [] : [{ id, ...call }]
      })
