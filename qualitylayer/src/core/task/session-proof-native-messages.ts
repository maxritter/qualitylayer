import { cursorUserMessage } from "../agents/cursor-messages.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { asyncReplies } from "./session-proof-codex-async.ts"
import {
  asObject,
  contentText,
  parseStamp,
  type Row,
  type SessionRequest,
  safeSessionId,
  type UserMessageProof,
} from "./session-proof-types.ts"

export function claudeCommandWords(words: string): string {
  const command = words.match(/<command-name>([\s\S]*?)<\/command-name>/)?.[1]
  const args = words.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]
  return command !== undefined && args !== undefined ? `${command} ${args}`.trim() : words
}

function validCodexUserItem(
  p: Record<string, unknown>,
  item: Record<string, unknown> | null,
  session: string,
): boolean {
  if (p.type !== "item_completed" || p.thread_id !== session) return false
  if (typeof p.turn_id !== "string" || !safeSessionId(p.turn_id)) return false
  if (typeof item?.id !== "string" || !safeSessionId(item.id)) return false
  if (
    item.client_id !== undefined &&
    (typeof item.client_id !== "string" || !safeSessionId(item.client_id))
  )
    return false
  const parts = item.content
  return (
    Array.isArray(parts) &&
    parts.length > 0 &&
    parts.every(
      (part) => asObject(part)?.type === "text" && typeof asObject(part)?.text === "string",
    )
  )
}

/** What a person typed to Codex; the answer to a question it showed beside the chat is a dialog's, not a message. */
export function extractCodexMessage(request: SessionRequest, row: Row): { words: unknown } | null {
  const p = asObject(row.payload)
  if (row.type !== "event_msg" || !p) return null
  if (asyncReplies(contentText(p.message ?? asObject(p.item)?.content)) !== null) return null
  if (p.type === "user_message") return { words: p.message }
  if (
    (p.type === "item_completed" || p.type === "item_started") &&
    asObject(p.item)?.type === "UserMessage"
  ) {
    const item = asObject(p.item)
    return {
      words: validCodexUserItem(p, item, request.session) ? contentText(item?.content) : undefined,
    }
  }
  return null
}

type Typed = { words: string | null; at: number | null } | null

function grokTyped(row: Row): Typed {
  const params = asObject(row.params)
  const update = asObject(params?.update)
  if (row.method !== "session/update" || update?.sessionUpdate !== "user_message_chunk") return null
  const text = asObject(update.content)?.text
  const ms = parseStamp(asObject(params?._meta)?.agentTimestampMs)
  const seconds = parseStamp(row.timestamp)
  return {
    words: typeof text === "string" ? text : null,
    at: ms ?? (seconds === null ? null : seconds * 1000),
  }
}

function copilotTyped(row: Row): Typed {
  if (row.type !== "user.message") return null
  const data = asObject(row.data)
  if (data?.source !== undefined || row.agentId !== undefined || row.checkpoint === true)
    return null
  const words = data?.content
  return { words: typeof words === "string" ? words : null, at: parseStamp(row.timestamp) }
}

function cursorTyped(row: Row): Typed {
  const content = asObject(row.message)?.content
  if (row.role !== "user" || !Array.isArray(content)) return null
  const sent = cursorUserMessage(contentText(content))
  const minute = sent.at === undefined ? Number.NaN : Date.parse(sent.at)
  return { words: sent.text, at: Number.isFinite(minute) ? minute + 59_999 : null }
}

function antigravityTyped(row: Row): Typed {
  if (row.source !== "USER_EXPLICIT" || row.type !== "USER_INPUT") return null
  const cut = Array.isArray(row.truncated_fields) && row.truncated_fields.includes("content")
  const request =
    typeof row.content === "string"
      ? /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/.exec(row.content)
      : null
  return {
    words: cut || request === null ? null : (request[1] as string),
    at: parseStamp(row.created_at),
  }
}

const TYPED: Partial<Record<NativeAgent, (row: Row) => Typed>> = {
  grok: grokTyped,
  copilot: copilotTyped,
  cursor: cursorTyped,
  antigravity: antigravityTyped,
}

export function nativeMessage(
  request: SessionRequest,
  row: Row,
): UserMessageProof | null | undefined {
  const typed = TYPED[request.agent]?.(row) ?? null
  if (typed === null) return undefined
  return typed.words?.trim() && typed.at !== null
    ? { ...request, prompt: typed.words, recordedAt: typed.at }
    : null
}
