// Grok's session record (~/.grok/sessions/<cwd>/<id>/updates.jsonl) as Conversation events. Each row is an ACP
// session update: the person's message, the agent's thinking and reply as streamed chunks, tool calls with their
// updates and results, and a `turn_completed` row with the turn's usage. Hook, background-task and other
// bookkeeping rows are not part of the conversation. Grok writes no approval rows, so none is drawn.

import { ownValue } from "../own-value.ts"
import { conversationAttachments, imageMessageText } from "./attachments.ts"
import {
  inputJson,
  type Json,
  jsonCount,
  jsonObject,
  jsonText,
  resultSummary,
  shellKind,
  targetOf,
} from "./tools.ts"
import {
  bounded,
  CONVERSATION_LIMITS,
  type ConversationAttachment,
  type ConversationEvent,
  type ConversationUsage,
  type MapResult,
  type ToolKind,
} from "./types.ts"

type Streamed = "user" | "assistant" | "thinking"

/** A message streamed as chunks, drawn again under the same id as each chunk joins it. */
type OpenText = {
  kind: Streamed
  id: string
  at?: string
  text: string
  prompt?: number
  dirty: boolean
  attachments?: ConversationAttachment[]
}

type OpenCall = { id: string; callId: string; name: string; tool: ToolKind; input: Json }

export type GrokState = {
  /** Rows read so far: an event's id is its place in the file, so it survives a re-read. */
  rows: number
  open?: OpenText
  /** Calls by Grok's call id, kept until they complete. */
  calls: Record<string, OpenCall>
  model?: string
  turns: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Cost in Grok's own unit, a ten-billionth of a dollar. */
  ticks: number
}

export const grokState = (): GrokState => ({
  rows: 0,
  calls: {},
  turns: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  ticks: 0,
})

const OPEN_CALLS = 200
const TICKS_PER_DOLLAR = 10_000_000_000
/** Text held for one streamed message; what is more is cut when the event is drawn. */
const HELD_CHARS = CONVERSATION_LIMITS.textChars * 2
const TARGETS = ["path", "target_file", "file_path", "command", "pattern", "query", "url"]

/** Where a turn's usage fields add up in the state. */
const TOTALS = {
  input: "inputTokens",
  output: "outputTokens",
  cacheRead: "cachedReadTokens",
  cacheWrite: "cacheCreationTokens",
  ticks: "costUsdTicks",
} as const

/** Rows that carry the session's bookkeeping, not its conversation. */
const QUIET_UPDATES = new Set([
  "available_commands_update",
  "current_mode_update",
  "usage_update",
  "config_option_update",
  "session_info_update",
])

/** What a tool does, from the ACP kind Grok gives each call. */
const KINDS: Record<string, ToolKind> = {
  read: "read",
  edit: "edit",
  delete: "edit",
  move: "edit",
  search: "search",
  execute: "shell",
  fetch: "web",
}

const STREAMS: Record<string, Streamed> = {
  user_message_chunk: "user",
  agent_message_chunk: "assistant",
  agent_thought_chunk: "thinking",
}

function emit(state: GrokState, events: ConversationEvent[]) {
  const open = state.open
  const text = open?.text.trim()
  if (!open?.dirty || (!text && !open.attachments?.length)) return
  open.dirty = false
  const base = {
    id: open.id,
    at: open.at,
    text: bounded(
      imageMessageText(text ?? "", open.attachments ?? []),
      CONVERSATION_LIMITS.textChars,
    ),
    ...(open.kind === "user" && open.attachments?.length ? { attachments: open.attachments } : {}),
  }
  events.push(
    open.kind === "thinking" ? { ...base, kind: "thinking" } : { ...base, kind: open.kind },
  )
}

function close(state: GrokState, events: ConversationEvent[]) {
  emit(state, events)
  state.open = undefined
}

function stream(
  state: GrokState,
  events: ConversationEvent[],
  kind: Streamed,
  update: Json,
  at: string | undefined,
) {
  const meta = jsonObject(update._meta)
  const prompt = typeof meta?.promptIndex === "number" ? meta.promptIndex : undefined
  if (typeof meta?.modelId === "string") state.model = meta.modelId
  if (state.open?.kind !== kind || state.open.prompt !== prompt) {
    close(state, events)
    state.open = { kind, id: `r${state.rows}`, at, text: "", prompt, dirty: false }
  }
  if (state.open.text.length < HELD_CHARS)
    state.open.text += jsonText(jsonObject(update.content)?.text)
  if (kind === "user") {
    const attachments = conversationAttachments(update.content)
    if (attachments.length)
      state.open.attachments = [...(state.open.attachments ?? []), ...attachments].slice(0, 6)
  }
  state.open.dirty = true
}

/** The call as the row and Grok's own tool metadata describe it, on top of what an earlier row said. */
function describe(update: Json, known: OpenCall | undefined, id: string): OpenCall {
  const meta = jsonObject(jsonObject(update._meta)?.["x.ai/tool"])
  const acp = jsonText(update.kind) || jsonText(meta?.kind)
  return {
    id: known?.id ?? id,
    callId: jsonText(update.toolCallId),
    name: jsonText(meta?.name) || known?.name || jsonText(update.title) || "tool",
    tool: ownValue(KINDS, acp) ?? known?.tool ?? "other",
    input: { ...known?.input, ...jsonObject(update.rawInput), ...jsonObject(meta?.input) },
  }
}

function callEvent(call: OpenCall, at: string | undefined): ConversationEvent {
  const kind = call.tool === "shell" ? shellKind(jsonText(call.input.command)) : { tool: call.tool }
  return {
    id: call.id,
    at,
    kind: "tool",
    callId: call.callId,
    name: call.name,
    tool: kind.tool,
    target: targetOf(call.tool, call.input, TARGETS),
    detail: "detail" in kind ? kind.detail : undefined,
    input: inputJson(call.input),
  }
}

/** The text a finished call reports: Grok's content is a list of items that each hold text. */
function outputOf(update: Json): string {
  const items = Array.isArray(update.content) ? update.content : []
  return items
    .map((item) => jsonText(jsonObject(jsonObject(item)?.content)?.text))
    .filter(Boolean)
    .join("\n")
    .trimEnd()
}

function toolUpdate(
  state: GrokState,
  events: ConversationEvent[],
  update: Json,
  at: string | undefined,
) {
  const callId = jsonText(update.toolCallId)
  if (!callId) return
  close(state, events)
  const known = state.calls[callId]
  const call = describe(update, known, `r${state.rows}`)
  // An update that refines a call in the same read replaces the call's earlier event.
  const event = callEvent(call, at)
  const drawn = events.findIndex((item) => item.id === event.id)
  if (drawn >= 0) events[drawn] = event
  else if (!known || JSON.stringify(call) !== JSON.stringify(known)) events.push(event)
  state.calls[callId] = call
  const status = jsonText(update.status)
  if (status !== "completed" && status !== "failed") return
  delete state.calls[callId]
  const output = outputOf(update)
  events.push({
    id: `${call.id}:result`,
    at,
    kind: "tool-result",
    callId,
    ok: status === "completed",
    summary: resultSummary(call.tool, status === "completed", output),
    output: output ? bounded(output, CONVERSATION_LIMITS.outputChars) : undefined,
  })
}

function completed(
  state: GrokState,
  events: ConversationEvent[],
  update: Json,
  at: string | undefined,
) {
  close(state, events)
  const usage = jsonObject(update.usage) ?? {}
  state.turns++
  for (const key of Object.keys(TOTALS) as (keyof typeof TOTALS)[])
    state[key] += jsonCount(usage[TOTALS[key]])
  const reason = jsonText(update.stop_reason)
  if (reason && reason !== "end_turn")
    events.push({
      id: `r${state.rows}:error`,
      at,
      kind: "error",
      text: reason === "cancelled" ? "Stopped" : `The turn ended early: ${reason}`,
    })
  events.push({
    id: `r${state.rows}`,
    at,
    kind: "turn-end",
    durationMs: jsonCount(update.elapsed_ms) || undefined,
    tokens: jsonCount(usage.totalTokens) || undefined,
  })
}

function row(state: GrokState, events: ConversationEvent[], value: Json) {
  const params = jsonObject(value.params)
  const update = jsonObject(params?.update)
  const kind = jsonText(update?.sessionUpdate)
  if (!update || !kind) return
  const stamp = jsonObject(params?._meta)?.agentTimestampMs
  const at = typeof stamp === "number" ? new Date(stamp).toISOString() : undefined
  const streamed = ownValue(STREAMS, kind)
  if (streamed) stream(state, events, streamed, update, at)
  else if (kind === "tool_call" || kind === "tool_call_update")
    toolUpdate(state, events, update, at)
  else if (kind === "turn_completed") completed(state, events, update, at)
  else if (jsonText(value.method) === "session/update" && !QUIET_UPDATES.has(kind)) {
    close(state, events)
    events.push({ id: `r${state.rows}`, at, kind: "unknown", label: `update ${kind}` })
  }
}

function usageOf(state: GrokState): ConversationUsage | undefined {
  if (state.turns === 0 && state.model === undefined) return undefined
  return {
    model: state.model,
    input: Math.max(0, state.input - state.cacheRead),
    output: state.output,
    cacheRead: state.cacheRead,
    cacheWrite: state.cacheWrite,
    costUsd: state.ticks > 0 ? state.ticks / TICKS_PER_DOLLAR : undefined,
    turns: state.turns,
  }
}

/** Map complete JSONL lines of a Grok session record, continuing from the lines before. */
export function mapGrok(input: string, previous: GrokState): MapResult<GrokState> {
  const state: GrokState = {
    ...previous,
    calls: { ...previous.calls },
    open: previous.open ? { ...previous.open } : undefined,
  }
  const events: ConversationEvent[] = []
  const lines = input.split("\n")
  if (lines.at(-1) === "") lines.pop()
  for (const line of lines) {
    state.rows++
    if (!line.trim()) continue
    try {
      const value = jsonObject(JSON.parse(line))
      if (value) row(state, events, value)
    } catch {
      // A line this cannot read is skipped, never a failure.
    }
  }
  emit(state, events)
  const open = Object.keys(state.calls)
  for (const stale of open.slice(0, Math.max(0, open.length - OPEN_CALLS)))
    delete state.calls[stale]
  return { events, usage: usageOf(state), state }
}
