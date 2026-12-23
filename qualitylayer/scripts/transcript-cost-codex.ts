import { costOf as costOfModels } from "../src/core/cost/prices.ts"
import type { RecordCostAgent } from "../src/core/cost/session-calls.ts"
import { codexCalls } from "../src/core/cost/transcripts.ts"
import {
  addTokens,
  countUsage,
  emptyUsage,
  parseJsonLines,
  rowTimestamp,
  type Summary,
  type Unit,
  type Usage,
  updateRange,
  zeroTokens,
} from "./transcript-cost-parse.ts"

type CodexTotals = {
  input_tokens?: number
  cached_input_tokens?: number
  cache_write_input_tokens?: number
  output_tokens?: number
}

type CodexState = {
  id: string | null
  parent: string | null
  label: string | null
  total: CodexTotals | null
  calls: number
  inputReady: number | null
  lastTurn: number | null
}

/** The first header is the rollout's own: a forked helper repeats its parent's after it. */
function applyCodexMeta(payload: Record<string, unknown>, state: CodexState): void {
  if (state.id !== null) return
  if (typeof payload.id === "string") state.id = payload.id
  const spawn = (payload.source as { subagent?: { thread_spawn?: Record<string, unknown> } })
    ?.subagent?.thread_spawn
  if (spawn === undefined) return
  state.parent = typeof spawn.parent_thread_id === "string" ? spawn.parent_thread_id : null
  state.label = typeof spawn.agent_path === "string" ? spawn.agent_path : null
}

function applyCodexTokenCount(
  payload: Record<string, unknown>,
  at: number | null,
  usage: Usage,
  state: CodexState,
): void {
  const info = payload.info as { total_token_usage?: CodexTotals } | null
  if (info?.total_token_usage === undefined) return
  state.total = info.total_token_usage
  state.calls++
  if (at === null) return
  usage.first = usage.first === null ? at : usage.first
  usage.last = at
}

function applyCodexResponseItem(
  payload: Record<string, unknown>,
  at: number,
  usage: Usage,
  state: CodexState,
): void {
  const kind = String(payload.type)
  const isInput = kind.endsWith("_output") || (kind === "message" && payload.role === "user")
  const isOutput = kind.endsWith("_call") || (kind === "message" && payload.role === "assistant")
  if (isInput) {
    if (state.lastTurn !== null) usage.toolMs += Math.max(0, at - state.lastTurn)
    if (state.inputReady === null) state.inputReady = at
    state.lastTurn = null
  } else if (isOutput) {
    if (state.inputReady !== null) usage.modelMs += Math.max(0, at - state.inputReady)
    state.inputReady = null
    state.lastTurn = at
  }
}

/** One Codex rollout: its cumulative `token_count` totals, its model and its parent thread. */
export function codexRollout(text: string): {
  id: string | null
  parent: string | null
  label: string | null
  usage: Usage
} {
  const usage = emptyUsage()
  const state: CodexState = {
    id: null,
    parent: null,
    label: null,
    total: null,
    calls: 0,
    inputReady: null,
    lastTurn: null,
  }
  for (const row of parseJsonLines(text)) {
    const payload = (row.payload ?? {}) as Record<string, unknown>
    const at = rowTimestamp(row)
    if (row.type === "session_meta") applyCodexMeta(payload, state)
    else if (row.type === "event_msg" && payload.type === "token_count")
      applyCodexTokenCount(payload, at, usage, state)
    else if (row.type === "response_item" && at !== null)
      applyCodexResponseItem(payload, at, usage, state)
  }
  if (state.total !== null) {
    const { first, last } = usage
    for (const call of codexCalls(text).calls)
      countUsage(usage, call.model, call.tokens, call.at, call.pricing)
    usage.calls = state.calls
    usage.first = first
    usage.last = last
  }
  return { id: state.id, parent: state.parent, label: state.label, usage }
}

/** The usage's cost over its models (core/cost/prices.ts); null when any model with tokens has no price. */
export const costOf = (usage: Usage): number | null =>
  usage.usd !== undefined ? usage.usd : costOfModels(usage.byModel)

/** Which of Grok, Antigravity and Copilot wrote a session record, from its rows; null for any other. */
export function recordAgent(text: string): RecordCostAgent | null {
  if (text.includes('"session.usage_record"')) return "copilot"
  if (text.includes('"turn_completed"')) return "grok"
  if (text.includes('"PLANNER_RESPONSE"')) return "antigravity"
  return null
}

function mergeUnitInto(usage: Usage, unit: Unit): void {
  usage.calls += unit.usage.calls
  addTokens(usage.tokens, unit.usage.tokens)
  usage.modelMs += unit.usage.modelMs
  usage.toolMs += unit.usage.toolMs
  const usd = costOf(unit.usage)
  usage.usd = usage.usd === null || usd === null ? null : (usage.usd ?? 0) + usd
  for (const [model, tokens] of Object.entries(unit.usage.byModel)) {
    const entry = usage.byModel[model] ?? { ...zeroTokens(), calls: 0 }
    addTokens(entry, tokens)
    entry.calls += tokens.calls
    usage.byModel[model] = entry
  }
  updateRange(usage, unit.usage.first)
  updateRange(usage, unit.usage.last)
}

function mergeUsage(picked: Unit[]): Usage {
  const usage = emptyUsage()
  for (const unit of picked) mergeUnitInto(usage, unit)
  return usage
}

export function summarize(units: Unit[]): Summary {
  const total = mergeUsage(units)
  return {
    total,
    usd: units.length === 0 || units.some((u) => u.missing) ? null : costOf(total),
    wallMs: total.first !== null && total.last !== null ? total.last - total.first : 0,
    sessions: mergeUsage(units.filter((u) => u.parent === null && u.role !== "cross-review")),
    helpers: mergeUsage(units.filter((u) => u.parent !== null || u.role === "cross-review")),
  }
}
