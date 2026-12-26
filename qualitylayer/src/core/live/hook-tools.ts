// Agent-specific tool hook translation into Claude Code's `tool_name`, `tool_input`,
// `tool_response`, `tool_use_id` and `is_error` fields.

import { createHash } from "node:crypto"
import { ownValue } from "../own-value.ts"

export const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const asText = (value: unknown) => (typeof value === "string" ? value : "")

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function parseJsonString(value: unknown): unknown {
  if (typeof value !== "string") return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function applyAliases(
  input: Record<string, unknown>,
  aliases: Readonly<Record<string, string>>,
  preserveExisting: boolean,
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {}
  for (const [from, to] of Object.entries(aliases)) {
    if (from in input && (!preserveExisting || !(to in input))) mapped[to] = input[from]
  }
  return { ...input, ...mapped }
}

/** Copilot's tool names, as the Claude Code names the activity and edit code read. */
const COPILOT_TOOLS: Readonly<Record<string, string>> = {
  view: "read",
  create: "write",
  rg: "grep",
  web_fetch: "webfetch",
}

/**
 * Grok's shell and edit tools (its own tool definitions: `run_terminal_command` takes `command`,
 * `search_replace` takes `file_path`, `old_string`, `new_string` and `replace_all`), as the names
 * the shell and edit code read. Its `write` (`file_path`, `content`) already reads as Claude's.
 */
const GROK_TOOLS: Readonly<Record<string, string>> = {
  run_terminal_command: "bash",
  search_replace: "edit",
}

/** The aliases Copilot's `edit` and `create` arguments get: the names Claude Code's Edit and Write use. */
const COPILOT_ARGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  edit: { old_str: "old_string", new_str: "new_string" },
  create: { file_text: "content" },
}

/**
 * Antigravity's tools (CLI `run_command`/`edit_file`/`write_file` and Desktop App
 * `write_to_file`/`replace_file_content`/`multi_replace_file_content`), as the names and fields the
 * shell, edit and quality-hook code read. Its question tool `ask_question` keeps its name.
 */
const ANTIGRAVITY_TOOLS: Readonly<
  Record<string, { name: string; args: Readonly<Record<string, string>> }>
> = {
  run_command: { name: "bash", args: { CommandLine: "command" } },
  read_file: { name: "read", args: { Path: "file_path" } },
  view_file: { name: "read", args: { AbsolutePath: "file_path" } },
  grep_search: { name: "grep", args: {} },
  find_by_name: { name: "glob", args: {} },
  invoke_subagent: { name: "agent", args: { Role: "description", Prompt: "prompt" } },
  edit_file: {
    name: "edit",
    args: { Path: "file_path", Target: "old_string", Replacement: "new_string" },
  },
  write_file: { name: "write", args: { Path: "file_path", Content: "content" } },
  write_to_file: { name: "write", args: { TargetFile: "file_path", CodeContent: "content" } },
  replace_file_content: {
    name: "edit",
    args: {
      TargetFile: "file_path",
      TargetContent: "old_string",
      ReplacementContent: "new_string",
    },
  },
  multi_replace_file_content: { name: "edit", args: { TargetFile: "file_path" } },
}

/**
 * Copilot's tool hooks (`toolName`, `toolArgs`, `toolResult`, no call id) as Claude Code's
 * (`tool_name`, `tool_input`, `tool_response`, `tool_use_id`). A call has no id of its own, so one
 * is made from the session, the tool and its arguments, which the call's two hooks share.
 */
function copilotTool(out: Record<string, unknown>): void {
  if (!("tool_args" in out) || "tool_input" in out) return
  const args = parseJsonString(out.tool_args)
  const tool = asText(out.tool_name)
  const aliases = COPILOT_ARGS[tool] ?? {}
  out.tool_input = isPlainObject(args) ? applyAliases(args, aliases, true) : args
  out.tool_name = ownValue(COPILOT_TOOLS, tool) ?? tool
  if (typeof out.tool_use_id !== "string" && tool !== "") {
    out.tool_use_id = createHash("sha256")
      .update(JSON.stringify([out.session_id, tool, args]))
      .digest("hex")
  }
  if ("tool_result" in out) {
    const result = asObject(out.tool_result)
    const failed = asText(result.resultType) !== "" && result.resultType !== "success"
    out.tool_response = {
      ...result,
      success: !failed,
      output: asText(result.textResultForLlm),
    }
    out.is_error = failed
  }
}

/**
 * Cursor's tool hooks (its bundle: `tool_name`, `tool_input`, `tool_use_id`, and `tool_output` as
 * JSON text) as Claude Code's. Its `Shell` takes `command`; its `Write`, which also carries every
 * edit, takes `file_path` and `content` as Claude's Write does. A helper is `subagent_id` and
 * `subagent_type`, Claude's `agent_id` and `agent_type`. Only Cursor's hooks name `workspace_roots`.
 */
function cursorTool(out: Record<string, unknown>): void {
  if (!Array.isArray(out.workspace_roots)) return
  if (out.tool_name === "Shell") out.tool_name = "bash"
  if (typeof out.tool_output === "string" && !("tool_response" in out)) {
    out.tool_response = parseJsonString(out.tool_output)
  }
  if (typeof out.error_message === "string" && out.is_error === undefined) out.is_error = true
  if (typeof out.subagent_id === "string" && !("agent_id" in out)) out.agent_id = out.subagent_id
  if (typeof out.subagent_type === "string" && !("agent_type" in out)) {
    out.agent_type = out.subagent_type
  }
}

/**
 * Antigravity's tool hooks (its hook reference: `toolCall` with `id`, `name` and `args`; `error` on
 * a PostToolUse whose tool failed) as Claude Code's.
 */
function antigravityTool(out: Record<string, unknown>): void {
  if (!("tool_call" in out) || "tool_name" in out) return
  const call = asObject(out.tool_call)
  const args = parseJsonString(call.args)
  const tool = asText(call.name)
  const spec = ownValue(ANTIGRAVITY_TOOLS, tool)
  out.tool_name = spec?.name ?? tool
  out.tool_input = spec ? applyAliases(asObject(args), spec.args, false) : args
  if (asText(call.id) !== "") out.tool_use_id = call.id
  const failed = asText(out.error) !== ""
  out.tool_response = failed ? { error: out.error } : (out.result ?? {})
  out.is_error = failed
}

/** Normalize tool fields across Copilot, Antigravity, Cursor and Grok hook payloads. */
export function normalizeHookTools(out: Record<string, unknown>): void {
  copilotTool(out)
  antigravityTool(out)
  cursorTool(out)
  const tool = asText(out.tool_name)
  if (Object.hasOwn(GROK_TOOLS, tool)) out.tool_name = GROK_TOOLS[tool]
}
