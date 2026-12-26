import { ownValue } from "../own-value.ts"
import { conversationAttachments, imageContentText, imageMessageText } from "./attachments.ts"
import type { PiState } from "./pi.ts"
import {
  type PiJson,
  piBashExecution,
  piCount,
  piObject,
  piRegistryWindow,
  piText,
  piToolCall,
  piToolResult,
} from "./pi-tools.ts"
import { bounded, CONVERSATION_LIMITS, type ConversationEvent } from "./types.ts"

export function addPiUsage(state: PiState, value: unknown): void {
  const usage = piObject(value)
  if (!usage) return
  state.input += piCount(usage.input)
  state.output += piCount(usage.output)
  state.cacheRead += piCount(usage.cacheRead)
  state.cacheWrite += piCount(usage.cacheWrite)
  state.cost += piCount(piObject(usage.cost)?.total)
}

function pushAssistantBlock(
  state: PiState,
  events: ConversationEvent[],
  eventId: string,
  at: string | undefined,
  block: PiJson,
): void {
  if (block.type === "thinking") {
    const body = piText(block.thinking).trim()
    if (body)
      events.push({
        id: eventId,
        at,
        kind: "thinking",
        text: bounded(body, CONVERSATION_LIMITS.textChars),
      })
  } else if (block.type === "text") {
    const body = piText(block.text).trim()
    if (body)
      events.push({
        id: eventId,
        at,
        kind: "assistant",
        text: bounded(body, CONVERSATION_LIMITS.textChars),
      })
  } else if (block.type === "toolCall") {
    piToolCall(state, events, eventId, at, block)
  } else if (typeof block.type === "string") {
    events.push({ id: eventId, at, kind: "unknown", label: `assistant ${block.type}` })
  }
}

function updateAssistantContext(state: PiState, message: PiJson): void {
  const provider = piText(message.provider)
  const model = piText(message.model)
  if (model) state.model = model
  const usage = piObject(message.usage)
  addPiUsage(state, usage)
  if (usage) {
    const used = piCount(usage.input) + piCount(usage.cacheRead) + piCount(usage.cacheWrite)
    if (used > 0) state.contextUsed = used
  }
  if (provider && model) {
    const key = `${provider}/${model}`
    if (!(key in state.windows))
      state.windows[key] = piRegistryWindow(state.registry, provider, model) ?? null
    state.contextWindow = state.windows[key] ?? undefined
  }
}

function assistantMessage(
  state: PiState,
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  message: PiJson,
): void {
  const blocks = Array.isArray(message.content)
    ? message.content
    : typeof message.content === "string"
      ? [{ type: "text", text: message.content }]
      : []
  blocks.forEach((raw, index) => {
    const block = piObject(raw)
    if (block) pushAssistantBlock(state, events, `${id}:${index}`, at, block)
  })
  const stop = piText(message.stopReason)
  if (stop === "stop") events.push({ id: `${id}:end`, at, kind: "turn-end" })
  if (stop === "error" || stop === "aborted") {
    events.push({
      id: `${id}:error`,
      at,
      kind: "error",
      text: bounded(
        piText(message.errorMessage) || (stop === "aborted" ? "Stopped" : "The request failed"),
        2000,
      ),
    })
  }
  updateAssistantContext(state, message)
}

function userMessage(
  state: PiState,
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  value: PiJson,
): void {
  const attachments = conversationAttachments(value.content)
  const body = imageMessageText(imageContentText(value.content), attachments)
  if (!body && !attachments.length) return
  state.turns++
  events.push({
    id,
    at,
    kind: "user",
    text: bounded(body, CONVERSATION_LIMITS.textChars),
    ...(attachments.length ? { attachments } : {}),
  })
}

type MessageHandler = (
  state: PiState,
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  value: PiJson,
) => void

const MESSAGE_HANDLERS: Record<string, MessageHandler> = {
  system: () => {},
  user: userMessage,
  assistant: assistantMessage,
  toolResult: piToolResult,
  bashExecution: (_state, events, id, at, value) => piBashExecution(events, id, at, value),
}

export function piMessage(
  state: PiState,
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  value: PiJson,
): void {
  const role = piText(value.role)
  const handler = ownValue(MESSAGE_HANDLERS, role)
  if (handler) {
    handler(state, events, id, at, value)
    return
  }
  events.push({ id, at, kind: "unknown", label: `message ${role || "without role"}` })
}
