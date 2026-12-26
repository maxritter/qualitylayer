// Cursor's agent transcript (~/.cursor/projects/<project>/agent-transcripts/<id>/<id>.jsonl) as Conversation
// events. The record has the person's messages, the agent's text and its tool calls, and nothing else: no tool
// results, no token counts, no ids and no approvals. Cursor rewrites the file at every turn, and the trailing
// `turn_ended` line is gone once the next turn starts, so a turn's end is also read from the next message.

import { cursorUserMessage as userMessage } from "../agents/cursor-messages.ts"
import { ownValue } from "../own-value.ts"
import { conversationAttachments, imageMessageText } from "./attachments.ts"
import { inputJson, jsonObject, jsonText, shellKind, targetOf } from "./tools.ts"
import {
  bounded,
  CONVERSATION_LIMITS,
  type ConversationEvent,
  type MapResult,
  type ToolKind,
} from "./types.ts"

export type CursorState = {
  /** Lines read so far, so an event's id is its place in the file and survives a re-read. */
  rows: number
  /** Messages from the person so far. */
  turns: number
  /** A turn has begun and has not ended. */
  open: boolean
}

export const cursorState = (): CursorState => ({ rows: 0, turns: 0, open: false })

/** What each of Cursor's tools does, by its lower-cased name. */
const KINDS: Record<string, ToolKind> = {
  read: "read",
  readlints: "read",
  write: "write",
  strreplace: "edit",
  applypatch: "edit",
  editnotebook: "edit",
  delete: "edit",
  grep: "search",
  glob: "search",
  semanticsearch: "search",
  ls: "list",
  shell: "shell",
  webfetch: "web",
  websearch: "web",
  task: "subagent",
  todowrite: "todo",
}

const toolKind = (name: string): ToolKind =>
  ownValue(KINDS, name.toLowerCase()) ?? (name.toLowerCase().startsWith("mcp") ? "mcp" : "other")

const TARGETS = [
  "path",
  "file_path",
  "command",
  "pattern",
  "glob_pattern",
  "query",
  "url",
  "description",
]

function toolEvent(id: string, block: Record<string, unknown>): ConversationEvent {
  const name = jsonText(block.name) || "tool"
  const input = jsonObject(block.input) ?? {}
  const tool = toolKind(name)
  const kind = tool === "shell" ? shellKind(jsonText(input.command)) : { tool }
  return {
    id,
    kind: "tool",
    callId: id,
    name,
    tool: kind.tool,
    target: targetOf(kind.tool, input, TARGETS),
    detail: "detail" in kind ? kind.detail : undefined,
    input: inputJson(input),
  }
}

function assistant(state: CursorState, events: ConversationEvent[], content: unknown) {
  if (!Array.isArray(content)) return
  content.forEach((raw, index) => {
    const block = jsonObject(raw)
    if (!block) return
    const id = `${state.rows}:${index}`
    if (block.type === "text") {
      const text = jsonText(block.text).trim()
      if (text)
        events.push({ id, kind: "assistant", text: bounded(text, CONVERSATION_LIMITS.textChars) })
    } else if (block.type === "tool_use") events.push(toolEvent(id, block))
    else if (typeof block.type === "string")
      events.push({ id, kind: "unknown", label: `assistant ${block.type}` })
  })
}

function endTurn(state: CursorState, events: ConversationEvent[], status?: string) {
  if (!state.open) return
  state.open = false
  if (status !== undefined && status !== "success")
    events.push({
      id: `end:${state.turns}:error`,
      kind: "error",
      text: `The turn ended: ${status}`,
    })
  events.push({ id: `end:${state.turns}`, kind: "turn-end" })
}

function user(state: CursorState, events: ConversationEvent[], content: unknown) {
  const attachments = conversationAttachments(content)
  const raw = Array.isArray(content)
    ? content.map((block) => jsonText(jsonObject(block)?.text)).join("\n")
    : jsonText(content)
  const message = userMessage(raw)
  if (!message.text && !attachments.length) return
  endTurn(state, events)
  state.turns++
  state.open = true
  events.push({
    id: `${state.rows}:0`,
    kind: "user",
    text: bounded(imageMessageText(message.text, attachments), CONVERSATION_LIMITS.textChars),
    ...(attachments.length ? { attachments: attachments } : {}),
    at: message.at,
  })
}

/** Map complete JSONL lines of a Cursor transcript, continuing from the lines before. */
export function mapCursor(input: string, previous: CursorState): MapResult<CursorState> {
  const state = { ...previous }
  const events: ConversationEvent[] = []
  const lines = input.split("\n")
  if (lines.at(-1) === "") lines.pop()
  for (const line of lines) {
    state.rows++
    if (!line.trim()) continue
    try {
      const row = jsonObject(JSON.parse(line))
      if (row?.type === "turn_ended") endTurn(state, events, jsonText(row.status) || undefined)
      else if (row?.role === "user") user(state, events, jsonObject(row.message)?.content)
      else if (row?.role === "assistant") assistant(state, events, jsonObject(row.message)?.content)
    } catch {
      // A line this cannot read is skipped, never a failure.
    }
  }
  return { events, state }
}
