import { type PricingContext, recordedPricing, type Tokens, zeroTokens } from "./prices.ts"
import {
  type Brief,
  type Call,
  helperIdOf,
  NAMES_HELPER,
  scanBrief,
  textOf,
  timeOf,
  transcriptRows,
} from "./transcript-shared.ts"

type CodexTotals = {
  input_tokens?: number
  cached_input_tokens?: number
  cache_write_input_tokens?: number
  output_tokens?: number
}

function codexTokens(total: CodexTotals): Tokens {
  const cached = total.cached_input_tokens ?? 0
  const written = total.cache_write_input_tokens ?? 0
  return {
    // Codex counts cached input and cache writes inside input_tokens.
    input: Math.max(0, (total.input_tokens ?? 0) - cached - written),
    output: total.output_tokens ?? 0,
    cacheRead: cached,
    cacheWrite5m: written,
    cacheWrite1h: 0,
  }
}

const minus = (a: Tokens, b: Tokens): Tokens => ({
  input: Math.max(0, a.input - b.input),
  output: Math.max(0, a.output - b.output),
  cacheRead: Math.max(0, a.cacheRead - b.cacheRead),
  cacheWrite5m: Math.max(0, a.cacheWrite5m - b.cacheWrite5m),
  cacheWrite1h: Math.max(0, a.cacheWrite1h - b.cacheWrite1h),
})

type Fork = {
  source: "history" | "counts" | "records"
  copied: number
}

export type CodexParserState = {
  id?: string | null
  fork?: Fork
  model: string
  before: Tokens
  turn: number
  pricing?: PricingContext
  /** The thread's service tier, which Codex records in its settings and not in each turn. */
  tier?: string
}

export type ParsedSession = {
  id: string | null
  parent: string | null
  cwd: string | null
  prompt: string | null
  calls: Call[]
  brief: Brief
  ownHelper: string | null
}

type CodexAccumulator = {
  fork: Fork | undefined
  id: string | null
  parent: string | null
  cwd: string | null
  prompt: string | null
  model: string
  before: Tokens
  turn: number
  pricing: PricingContext
  tier: string | undefined
  calls: Call[]
  commands: string[]
}

/** The first header is the rollout's own: a forked helper repeats its parent's after it. */
function applyCodexMeta(payload: Record<string, unknown>, acc: CodexAccumulator): void {
  if (acc.id !== null) return
  if (typeof payload.id === "string") acc.id = payload.id
  if (typeof payload.forked_from_id === "string") {
    // Paginated helpers omit inherited token counts. Legacy copies include them,
    // with freshly written timestamps, until the child's own settings arrive.
    acc.fork = { source: payload.history_mode === "paginated" ? "counts" : "history", copied: 0 }
  }
  if (acc.cwd === null && typeof payload.cwd === "string" && payload.cwd !== "")
    acc.cwd = payload.cwd
  const spawn = (payload.source as { subagent?: { thread_spawn?: Record<string, unknown> } })
    ?.subagent?.thread_spawn
  if (spawn !== undefined && typeof spawn.parent_thread_id === "string")
    acc.parent = spawn.parent_thread_id
  else if (typeof payload.parent_thread_id === "string") acc.parent = payload.parent_thread_id
}

function addCall(acc: CodexAccumulator, call: Call): void {
  // Retain the old ordinal for each real call and retire the prefix rows an
  // earlier ledger wrote under this very session.
  if (acc.fork?.copied) {
    call.legacyIds = Array.from({ length: acc.fork.copied }, (_, i) => String(i))
    acc.fork.copied = 0
  }
  acc.calls.push({ ...call, id: String(acc.turn++) })
}

/** Only the fork's own per-response records are authoritative. Even a referenced
 * fork can include its parent's usage in its first cumulative token_count. */
function applyForkRecord(
  row: Record<string, unknown>,
  payload: Record<string, unknown>,
  acc: CodexAccumulator,
): void {
  if (!acc.fork || payload.thread_id !== acc.id) return
  const usage = payload.usage as CodexTotals | undefined
  if (typeof usage?.input_tokens !== "number") return
  acc.fork.source = "records"
  addCall(acc, {
    at: timeOf(row),
    model: typeof payload.model === "string" ? payload.model : acc.model,
    tokens: codexTokens(usage),
    pricing: { ...acc.pricing, ...recordedPricing(payload), promptTokens: usage.input_tokens },
  })
}

function applyCodexTokenCount(
  row: Record<string, unknown>,
  payload: Record<string, unknown>,
  acc: CodexAccumulator,
): void {
  if (acc.fork?.source === "records") return
  const info = payload.info as
    | ({ total_token_usage?: CodexTotals; last_token_usage?: CodexTotals } & Record<
        string,
        unknown
      >)
    | null
  if (info?.total_token_usage === undefined) return
  const now = codexTokens(info.total_token_usage)
  // With only a parent reference, the first total has no local baseline.
  const last = info.last_token_usage
  const tokens =
    acc.fork?.source === "counts" &&
    acc.turn === 0 &&
    typeof last?.input_tokens === "number" &&
    typeof last.output_tokens === "number"
      ? codexTokens(last)
      : minus(now, acc.before)
  acc.before = now
  if (!Object.values(tokens).some((n) => n > 0)) return
  if (acc.fork?.source === "history") {
    acc.fork.copied++
    acc.turn++
    return
  }
  addCall(acc, {
    at: timeOf(row),
    model: acc.model,
    tokens,
    pricing: {
      ...acc.pricing,
      ...recordedPricing(payload),
      ...recordedPricing(info),
      ...(typeof info.last_token_usage?.input_tokens === "number"
        ? { promptTokens: info.last_token_usage.input_tokens }
        : {}),
    },
  })
}

function applyThreadSettings(payload: Record<string, unknown>, acc: CodexAccumulator): void {
  if (acc.fork?.source === "history" && payload.thread_id === acc.id) acc.fork.source = "counts"
  const settings = payload.thread_settings as { model?: unknown; service_tier?: unknown } | null
  if (typeof settings !== "object" || settings === null) return
  if (typeof settings.model === "string") acc.model = settings.model
  acc.tier = typeof settings.service_tier === "string" ? settings.service_tier : undefined
  const { serviceTier: _before, ...rest } = acc.pricing
  acc.pricing = { ...rest, ...(acc.tier === undefined ? {} : { serviceTier: acc.tier }) }
}

function applyCodexRow(row: Record<string, unknown>, acc: CodexAccumulator): void {
  const payload = (row.payload ?? {}) as Record<string, unknown>
  if (
    row.type === "response_item" &&
    (payload.type === "function_call" || payload.type === "local_shell_call")
  ) {
    const command = JSON.stringify(payload.arguments ?? payload.action ?? "")
    if (command.includes(NAMES_HELPER)) acc.commands.push(command)
  }
  if (row.type === "session_meta") {
    applyCodexMeta(payload, acc)
  } else if (row.type === "token_usage_record") {
    applyForkRecord(row, payload, acc)
  } else if (row.type === "turn_context" && typeof payload.model === "string") {
    acc.model = payload.model
    acc.pricing = {
      ...(acc.tier === undefined ? {} : { serviceTier: acc.tier }),
      ...recordedPricing(payload),
    }
  } else if (row.type === "event_msg" && payload.type === "thread_settings_applied") {
    applyThreadSettings(payload, acc)
  } else if (
    row.type === "response_item" &&
    payload.type === "message" &&
    payload.role === "user" &&
    acc.prompt === null
  ) {
    const said = textOf(payload.content)
    if (said.trim() !== "") acc.prompt = said
  } else if (row.type === "event_msg" && payload.type === "token_count") {
    applyCodexTokenCount(row, payload, acc)
  }
}

export function codexCalls(text: string, state?: CodexParserState): ParsedSession {
  const acc: CodexAccumulator = {
    id: state?.id ?? null,
    fork: state?.fork,
    parent: null,
    cwd: null,
    prompt: null,
    model: state?.model ?? "unknown",
    before: state?.before ?? zeroTokens(),
    turn: state?.turn ?? 0,
    pricing: state?.pricing ?? {},
    tier: state?.tier,
    calls: [],
    commands: [],
  }
  for (const row of transcriptRows(text)) applyCodexRow(row, acc)
  if (state) {
    Object.assign(state, {
      id: acc.id,
      fork: acc.fork,
      model: acc.model,
      before: acc.before,
      turn: acc.turn,
      pricing: acc.pricing,
      tier: acc.tier,
    })
  }
  return {
    id: acc.id,
    parent: acc.parent,
    cwd: acc.cwd,
    prompt: acc.prompt,
    calls: acc.calls,
    brief: scanBrief(text, { prompt: acc.prompt, commands: acc.commands }),
    ownHelper: helperIdOf(acc.prompt) ?? helperIdOf(acc.commands.join("\n")),
  }
}
