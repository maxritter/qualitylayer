import { ownValue } from "../own-value.ts"
import { conversationAttachments, imageMessageText } from "./attachments.ts"
import {
  type CodexCtx,
  type CodexJson,
  codexClean,
  codexCount,
  codexObj,
  codexOneLine,
  codexPair,
  codexStr,
  codexTextOf,
  isInjectedMessage,
} from "./codex-helpers.ts"
import { codexFinishedItem } from "./codex-items.ts"
import { codexToolOutput } from "./codex-tool-output.ts"
import { codexToolCall } from "./codex-tools.ts"
import { bounded, CONVERSATION_LIMITS } from "./types.ts"

function messageResponseItem(p: CodexJson, id: string, ctx: CodexCtx): void {
  const { state, out } = ctx
  if (state.said[id]) return
  const role = codexStr(p.role)
  if (role === "assistant") {
    const text = codexTextOf(p.content).trim()
    if (!text) return
    state.said[id] = true
    out.push({
      id,
      ...(ctx.at ? { at: ctx.at } : {}),
      kind: "assistant",
      text: bounded(text, CONVERSATION_LIMITS.textChars),
    })
  } else if (role === "user") {
    const parts = Array.isArray(p.content) ? p.content : []
    const attachments = conversationAttachments(parts)
    const text = imageMessageText(
      parts
        .map((part) => codexStr(codexObj(part)?.text) ?? "")
        .filter((piece) => !/^\s*<\/?image(\s[^>]*)?>\s*$/.test(piece))
        .join("\n")
        .trim(),
      attachments,
    )
    if ((!text && !attachments.length) || isInjectedMessage(text)) return
    state.said[id] = true
    state.prompts[id] = true
    out.push({
      id,
      ...(ctx.at ? { at: ctx.at } : {}),
      kind: "user",
      text: bounded(text, CONVERSATION_LIMITS.textChars),
      ...(attachments.length ? { attachments } : {}),
    })
  }
}

function reasoningResponseItem(p: CodexJson, id: string, ctx: CodexCtx): void {
  const { state, out } = ctx
  if (state.said[id]) return
  const summary = Array.isArray(p.summary) ? p.summary : []
  const text = summary
    .map((part) => codexStr(codexObj(part)?.text) ?? "")
    .filter((piece) => piece.trim() !== "")
    .join("\n\n")
    .trim()
  if (!text) return
  state.said[id] = true
  out.push({
    id,
    ...(ctx.at ? { at: ctx.at } : {}),
    kind: "thinking",
    text: bounded(text, CONVERSATION_LIMITS.textChars),
  })
}

const IGNORED_RESPONSES = new Set([
  "agent_message",
  "additional_tools",
  "ghost_snapshot",
  "compaction",
])

type ResponseHandler = (p: CodexJson, id: string, ctx: CodexCtx) => void

const RESPONSE_HANDLERS: Record<string, ResponseHandler> = {
  message: messageResponseItem,
  reasoning: reasoningResponseItem,
  function_call: (p, _id, ctx) => codexToolCall(p, "function_call", ctx),
  custom_tool_call: (p, _id, ctx) => codexToolCall(p, "custom_tool_call", ctx),
  local_shell_call: (p, _id, ctx) => codexToolCall(p, "local_shell_call", ctx),
  function_call_output: (p, _id, ctx) => codexToolOutput(p, ctx),
  custom_tool_call_output: (p, _id, ctx) => codexToolOutput(p, ctx),
  web_search_call: (p, id, ctx) => {
    const action = codexObj(p.action)
    const query = codexStr(action?.query) ?? codexStr(codexObj(action?.queries)?.[0])
    codexPair(ctx, id, {
      name: "web_search",
      tool: "web",
      target: query ? codexOneLine(query) : undefined,
      ok: p.status !== "failed",
    })
  },
}

export function codexResponseItem(p: CodexJson, ctx: CodexCtx): void {
  const type = codexStr(p.type)
  if (type && IGNORED_RESPONSES.has(type)) return
  const id = codexStr(p.id) ?? `${type}:${ctx.seq}`
  const handler = ownValue(RESPONSE_HANDLERS, type)
  if (handler) {
    handler(p, id, ctx)
    return
  }
  ctx.out.push(
    codexClean({
      id,
      at: ctx.at,
      kind: "unknown" as const,
      label: `response item: ${type ?? "unknown"}`,
    }),
  )
}

function tokenCountEvent(p: CodexJson, ctx: CodexCtx): void {
  const info = codexObj(p.info)
  if (!info) return
  const total = codexObj(info.total_token_usage)
  if (total) {
    ctx.state.total = {
      input: codexCount(total.input_tokens),
      cached: codexCount(total.cached_input_tokens),
      written: codexCount(total.cache_write_input_tokens),
      output: codexCount(total.output_tokens),
    }
  }
  const last = codexObj(info.last_token_usage)
  if (last) ctx.state.contextUsed = codexCount(last.input_tokens)
  const window = codexCount(info.model_context_window)
  if (window > 0) ctx.state.contextWindow = window
}

const turnCompleteEvent = (p: CodexJson, ctx: CodexCtx): void => {
  const turn = codexStr(p.turn_id) ?? ctx.seq
  ctx.out.push(
    codexClean({
      id: `turn-end:${turn}`,
      at: ctx.at,
      kind: "turn-end" as const,
      durationMs: codexCount(p.duration_ms) || undefined,
    }),
  )
}

const EVENT_HANDLERS: Record<string, (p: CodexJson, ctx: CodexCtx) => void> = {
  item_completed: (p, ctx) => codexFinishedItem(codexObj(p.item), ctx),
  token_count: tokenCountEvent,
  thread_settings_applied: (p, ctx) => {
    const settings = codexObj(p.thread_settings)
    if (settings) ctx.state.tier = codexStr(settings.service_tier)
  },
  task_started: (p, ctx) => {
    const window = codexCount(p.model_context_window)
    if (window > 0) ctx.state.contextWindow = window
  },
  task_complete: turnCompleteEvent,
  turn_aborted: turnCompleteEvent,
  context_compacted: (_p, ctx) => {
    ctx.state.compactedAt = ctx.at ? Date.parse(ctx.at) : Date.now()
    ctx.out.push(
      codexClean({
        id: `compaction:${ctx.seq}`,
        at: ctx.at,
        kind: "compaction" as const,
        before: ctx.state.contextUsed,
      }),
    )
  },
  error: (p, ctx) => {
    const text = (codexStr(p.message) ?? "").trim()
    ctx.out.push(
      codexClean({
        id: `error:${ctx.seq}`,
        at: ctx.at,
        kind: "error" as const,
        text: bounded(text || "error", CONVERSATION_LIMITS.textChars),
      }),
    )
  },
}

export function codexEventMsg(p: CodexJson, ctx: CodexCtx): void {
  const type = codexStr(p.type)
  ownValue(EVENT_HANDLERS, type)?.(p, ctx)
}
