import { ownValue } from "../own-value.ts"
import type { PiState } from "./pi.ts"
import {
  type PiJson,
  piArgumentDiff,
  piContentText,
  piCount,
  piObject,
  piRegistryWindow,
  piResultSummary,
  piText,
} from "./pi-helpers.ts"
import { firstText, inputJson, patchDiffs, shellKind } from "./tools.ts"
import {
  bounded,
  CONVERSATION_LIMITS,
  type ConversationEvent,
  type DiffSummary,
  type ToolKind,
} from "./types.ts"

export { type PiJson, piCount, piObject, piRegistryWindow, piText }

const OPEN_CALLS = 200

const PI_TOOL_KINDS: Record<string, ToolKind> = {
  read: "read",
  write: "write",
  edit: "edit",
  grep: "search",
  find: "search",
  ls: "list",
}

function piTool(name: string, args: PiJson): { tool: ToolKind; detail?: string } {
  if (name === "bash") return shellKind(piText(args.command))
  const mapped = ownValue(PI_TOOL_KINDS, name)
  if (mapped) return { tool: mapped }
  return { tool: name.startsWith("mcp__") ? "mcp" : "other" }
}

function targetOf(name: string, args: PiJson): string | undefined {
  const order =
    name === "bash"
      ? ["command"]
      : name === "grep" || name === "find"
        ? ["pattern", "path"]
        : ["path", "file_path", "command", "pattern", "query", "url"]
  for (const key of order) {
    const value = args[key]
    if (typeof value === "string" && value !== "") return bounded(value, 400)
  }
  return name === "ls" ? "." : undefined
}

export function piToolCall(
  state: PiState,
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  block: PiJson,
): void {
  const callId = piText(block.id)
  const name = piText(block.name) || "tool"
  const args = piObject(block.arguments) ?? {}
  const kind = piTool(name, args)
  events.push({
    id,
    at,
    kind: "tool",
    callId,
    name,
    tool: kind.tool,
    target:
      targetOf(name, args) ??
      (kind.tool === "mcp" || kind.tool === "other" ? firstText(args) : undefined),
    detail: kind.detail,
    input: inputJson(args),
  })
  if (callId) {
    state.calls[callId] = { name, args }
    const open = Object.keys(state.calls)
    if (open.length > OPEN_CALLS) delete state.calls[open[0] as string]
  }
}

export function piToolResult(
  state: PiState,
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  message: PiJson,
): void {
  const callId = piText(message.toolCallId)
  const open = state.calls[callId]
  delete state.calls[callId]
  const name = piText(message.toolName) || open?.name || "tool"
  const ok = message.isError !== true
  const body = piContentText(message.content)
  let diff: DiffSummary | undefined
  if (ok && (name === "edit" || name === "write")) {
    const patch = piText(piObject(message.details)?.patch)
    diff = patch ? patchDiffs(patch)[0] : undefined
    const path = piText(open?.args && piObject(open.args)?.path)
    if (diff && path) diff = { ...diff, path }
    diff ??= open ? piArgumentDiff(name, piObject(open.args) ?? {}) : undefined
  }
  events.push({
    id: `${id}:result`,
    at,
    kind: "tool-result",
    callId,
    ok,
    summary: piResultSummary(name, ok, body, diff),
    output: body ? bounded(body, CONVERSATION_LIMITS.outputChars) : undefined,
    diff,
  })
}

export function piBashExecution(
  events: ConversationEvent[],
  id: string,
  at: string | undefined,
  message: PiJson,
): void {
  const command = piText(message.command)
  const kind = shellKind(command)
  const code = typeof message.exitCode === "number" ? message.exitCode : undefined
  const output = piText(message.output)
  const ok = message.cancelled !== true && (code === undefined || code === 0)
  events.push({
    id: `${id}:command`,
    at,
    kind: "tool",
    callId: id,
    name: "bash",
    tool: kind.tool,
    target: bounded(command, 400),
    detail: kind.detail,
  })
  events.push({
    id: `${id}:result`,
    at,
    kind: "tool-result",
    callId: id,
    ok,
    summary:
      message.cancelled === true ? "cancelled" : code === undefined ? undefined : `exit ${code}`,
    output: output ? bounded(output, CONVERSATION_LIMITS.outputChars) : undefined,
  })
}
