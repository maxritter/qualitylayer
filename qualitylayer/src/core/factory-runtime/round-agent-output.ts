// What a round's agent prints while it works, read line by line: its last message, the tokens it used, and
// the first sign that it works with more than a round allows, which ends it at once.

import type { AgentUsage } from "../../factory-contracts.ts"
import { object, parse, text } from "../review/event-lines.ts"
import type { RoundAgent } from "./round-agent-command.ts"

type Tokens = Omit<AgentUsage, "ms">
export type Heard = {
  /** Its last message so far. */
  text: string
  usage: Tokens | null
  /** It said itself that its work is done. */
  done: boolean
  /** Its own words for why it stopped. */
  error: string
  /** What it did or started with that no round allows. */
  broke: string | null
}
type Event = Record<string, unknown>
type Reader = (event: Event) => void

const count = (value: unknown): number => (typeof value === "number" ? value : 0)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const added = (parts: readonly Tokens[]): Tokens =>
  parts.reduce(
    (sum, { fresh, cached, output }) => ({
      fresh: sum.fresh + fresh,
      cached: sum.cached + cached,
      output: sum.output + output,
    }),
    { fresh: 0, cached: 0, output: 0 },
  )

const CLAUDE_TOOLS = new Set<unknown>(["Bash", "Read", "Edit", "Write", "Glob", "Grep"])

/** Claude Code names its tools and servers first, then each message with its tokens, then the result. */
function claudeReader(heard: Heard): Reader {
  const messages = new Map<string, Tokens>()
  const readers: Record<string, Reader> = {
    system(event) {
      if (event.subtype !== "init") return
      const servers = list(event.mcp_servers).map((server) => text(object(server).name))
      const more = [...list(event.tools).filter((tool) => !CLAUDE_TOOLS.has(tool)), ...servers]
      if (more.length > 0) heard.broke ??= `started with ${more.join(", ")}`
    },
    assistant(event) {
      const message = object(event.message)
      const used = object(message.usage)
      messages.set(text(message.id), {
        fresh: count(used.input_tokens) + count(used.cache_creation_input_tokens),
        cached: count(used.cache_read_input_tokens),
        output: count(used.output_tokens),
      })
      heard.usage = added([...messages.values()])
    },
    result(event) {
      const models = Object.values(object(event.modelUsage)).map((model) => {
        const used = object(model)
        return {
          fresh: count(used.inputTokens) + count(used.cacheCreationInputTokens),
          cached: count(used.cacheReadInputTokens),
          output: count(used.outputTokens),
        }
      })
      if (models.length > 0) heard.usage = added(models)
      const said = text(event.result)
      heard.done = event.subtype === "success" && event.is_error !== true
      if (heard.done) heard.text = said
      else heard.error = said || text(event.subtype)
    },
  }
  return (event) => readers[text(event.type)]?.(event)
}

/** A `tool_call` is its own frame around a command or a wait; what acts elsewhere has a kind of its own. */
const CODEX_KINDS = new Set([
  ...["agent_message", "reasoning", "command_execution", "file_change", "todo_list", "error"],
  ...["tool_call", ""],
])

function codexReader(heard: Heard): Reader {
  return (event) => {
    const item = object(event.item)
    const kind = text(item.type)
    // Its own list of connectors, which is empty here, is served as if it were one.
    const ownList = kind === "mcp_tool_call" && item.server === "codex"
    if (!ownList && !CODEX_KINDS.has(kind)) heard.broke ??= `used ${kind}`
    if (event.type === "item.completed" && kind === "agent_message") heard.text = text(item.text)
    if (event.type === "error") heard.error = text(event.message)
    if (event.type === "turn.failed") heard.error = text(object(event.error).message)
    if (event.type !== "turn.completed") return
    const used = object(event.usage)
    const cached = count(used.cached_input_tokens)
    const fresh = count(used.input_tokens) - cached
    heard.usage = { fresh, cached, output: count(used.output_tokens) }
    heard.done = true
  }
}

const ANTIGRAVITY_TOOLS = new Set([
  ...["run_command", "command_status", "send_command_input", "manage_task"],
  ...["read_file", "view_file", "list_dir", "grep_search", "find_by_name"],
  ...["write_file", "edit_file", "write_to_file", "replace_file_content"],
  ...["multi_replace_file_content", "wait", "wait_5_seconds", "finish"],
])

function antigravityReader(heard: Heard, named: (conversation: string) => void): Reader {
  const answers = new Map<unknown, { text: string; used: Tokens }>()
  /** Whether its latest step was a message, not a tool. */
  let spoke = false
  const tokens = (value: unknown): Tokens => {
    const used = object(value)
    return {
      fresh: count(used.input_tokens),
      cached: count(used.cache_read_tokens),
      output: count(used.output_tokens),
    }
  }
  const answered = (step: Event) => {
    const before = answers.get(step.step_index)?.text ?? ""
    const now = { text: before + text(step.text_delta), used: tokens(step.usage) }
    answers.set(step.step_index, now)
    heard.usage = added([...answers.values()].map(({ used }) => used))
    if (now.text.trim() === "") return
    heard.text = now.text
    spoke = true
  }
  const readers: Record<string, Reader> = {
    init(event) {
      named(text(event.conversation_id))
      const init = object(event.init)
      if (init.permission_mode !== "proceed-in-sandbox" || init.agent !== "round")
        heard.broke ??= "did not start with a round's limits"
    },
    step_update(event) {
      const step = object(event.step_update)
      if (step.step_type === "agent_response") return answered(step)
      if (step.step_type !== "tool") return
      spoke = false
      const tool = text(step.tool_name)
      if (!ANTIGRAVITY_TOOLS.has(tool)) heard.broke ??= `used ${tool}`
    },
    result(event) {
      const result = object(event.result)
      heard.usage = tokens(result.usage)
      const well = result.status === "SUCCESS"
      // A tool it may not use ends it too, as a success without a last word.
      heard.done = well && spoke
      heard.error =
        text(result.error) ||
        (well ? "It asked for more than a round allows." : text(result.status))
    },
  }
  return (event) => readers[text(event.event)]?.(event)
}

/** Reads one run's lines; `heard` is what they came to so far, `named` gets Antigravity's conversation. */
export function roundListener(
  agent: RoundAgent,
  named: (conversation: string) => void,
): { heard: Heard; line(raw: string): void } {
  const heard: Heard = { text: "", usage: null, done: false, error: "", broke: null }
  const read = {
    "claude-code": claudeReader,
    codex: codexReader,
    antigravity: antigravityReader,
  }[agent](heard, named)
  return {
    heard,
    line(raw) {
      const event = parse(raw)
      if (event) read(event)
    },
  }
}
