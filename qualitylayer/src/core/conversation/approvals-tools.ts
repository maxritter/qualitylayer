import type { NativeAgent } from "../agents/ids.ts"
import { ownValue } from "../own-value.ts"
import { type AddOptions, APPROVAL_MAX_TARGET, newApprovalId } from "./approvals-store.ts"
import { isApprovalObject, validApprovalSession } from "./approvals-viewing.ts"
import { patchDiffs, shellKind } from "./tools.ts"
import {
  type ApprovalDecision,
  bounded,
  CONVERSATION_LIMITS,
  type PendingApproval,
  type ToolKind,
} from "./types.ts"

const SHELLS = new Set([
  "bash",
  "shell",
  "exec_command",
  "local_shell",
  "unified_exec",
  "powershell",
])
const EDITS = new Set(["edit", "multiedit", "notebookedit", "apply_patch", "patch"])
const SEARCHES = new Set(["grep", "glob", "search", "codesearch"])
const WEBS = new Set(["webfetch", "websearch", "web_search"])
const SUBAGENTS = new Set(["task", "agent", "spawn_agent"])

const text = (value: unknown): string => (typeof value === "string" ? value : "")
const pick = (value: string): string | undefined =>
  value === "" ? undefined : value.slice(0, APPROVAL_MAX_TARGET)

/** A shell command as the hook hands it: a string, or an argument list such as `bash -lc "<cmd>"`. */
function commandOf(input: Record<string, unknown>): string {
  const raw = input.command ?? input.cmd
  if (typeof raw === "string") return raw
  if (Array.isArray(raw)) {
    const parts = raw.map(String)
    const at = parts.findIndex((part) => part === "-lc" || part === "-c")
    return at >= 0 && parts[at + 1] !== undefined ? (parts[at + 1] as string) : parts.join(" ")
  }
  return ""
}

function inputText(input: unknown): string | undefined {
  try {
    const json = JSON.stringify(input, null, 2)
    return json === undefined ? undefined : bounded(json, CONVERSATION_LIMITS.inputChars)
  } catch {
    return undefined
  }
}

function editTarget(input: Record<string, unknown>, fallback: string): string | undefined {
  const patch = text(input.command) || text(input.patch) || text(input.input)
  const named = patch ? patchDiffs(patch).map((diff) => diff.path) : []
  return pick(named.length > 0 ? named.join(", ") : fallback)
}

const FILE_TOOL_KINDS: Record<string, ToolKind> = {
  read: "read",
  view_image: "read",
  notebookread: "read",
  write: "write",
  ls: "list",
  list: "list",
}

function classifyNamedTool(
  lower: string,
  input: Record<string, unknown>,
  fileOrResource: string,
  resource: string,
): { tool: ToolKind; target?: string } {
  const direct = ownValue(FILE_TOOL_KINDS, lower)
  if (direct) return { tool: direct, target: pick(fileOrResource) }
  if (EDITS.has(lower)) return { tool: "edit", target: editTarget(input, fileOrResource) }
  if (SEARCHES.has(lower))
    return { tool: "search", target: pick(text(input.pattern) || text(input.query) || resource) }
  if (WEBS.has(lower))
    return { tool: "web", target: pick(text(input.url) || text(input.query) || resource) }
  return { tool: "other", target: pick(fileOrResource || text(input.url) || text(input.command)) }
}

/** What a tool call does and the one thing the person decides on, in the words the readers use. */
export function toolKindAndTarget(
  name: string,
  rawInput: unknown,
): { tool: ToolKind; target?: string } {
  const input = isApprovalObject(rawInput) ? rawInput : {}
  const lower = name.toLowerCase()
  const file =
    text(input.file_path) || text(input.path) || text(input.filePath) || text(input.notebook_path)
  const resource = Array.isArray(input.resources) ? text(input.resources[0]) : ""
  if (SHELLS.has(lower)) {
    const command = commandOf(input) || resource
    return { tool: shellKind(command).tool, target: pick(command) }
  }
  if (lower.startsWith("mcp__") || lower.startsWith("mcp_"))
    return { tool: "mcp", target: pick(name) }
  if (SUBAGENTS.has(lower)) {
    const target = (text(input.description) || text(input.prompt) || resource).slice(0, 200)
    return { tool: "subagent", target: pick(target) }
  }
  if (lower.startsWith("todo") || lower === "update_plan") return { tool: "todo" }
  return classifyNamedTool(lower, input, file || resource, resource)
}

/** An allow rule the agent suggested, kept for the session only; null for anything else (modes, directories, denies). */
function sessionRule(entry: unknown): Record<string, unknown> | null {
  if (!isApprovalObject(entry) || entry.type !== "addRules" || entry.behavior !== "allow")
    return null
  const rules = entry.rules
  if (!Array.isArray(rules) || rules.length === 0 || !rules.every(isApprovalObject)) return null
  if ((inputText(entry)?.length ?? 0) >= CONVERSATION_LIMITS.inputChars) return null
  return { type: "addRules", rules, behavior: "allow", destination: "session" }
}

/** The allow rules of a permission request's suggestions: all that "allow for this session" remembers. */
export function allowSuggestions(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map(sessionRule)
    .filter((entry): entry is Record<string, unknown> => entry !== null)
    .slice(0, 16)
}

export type ApprovalRequest = {
  agent: NativeAgent
  session: string
  approval: PendingApproval
  suggestions: Record<string, unknown>[]
  options: AddOptions
}

/** A request from the agent's PermissionRequest payload; null when it names no usable session or tool. */
export function approvalRequest(
  agent: NativeAgent,
  payload: Record<string, unknown>,
): ApprovalRequest | null {
  const session = typeof payload.session_id === "string" ? payload.session_id.trim() : ""
  const name = typeof payload.tool_name === "string" ? payload.tool_name.trim().slice(0, 200) : ""
  if (!validApprovalSession(session) || name === "") return null
  const suggestions = allowSuggestions(payload.permission_suggestions)
  const { tool, target } = toolKindAndTarget(name, payload.tool_input)
  const input = inputText(payload.tool_input)
  const id = newApprovalId()
  return {
    agent,
    session,
    suggestions,
    approval: {
      id,
      agent,
      name,
      tool,
      ...(target !== undefined ? { target } : {}),
      ...(input !== undefined ? { input } : {}),
      canAllowSession: agent === "opencode" || suggestions.length > 0,
      createdAt: new Date(0).toISOString(),
    },
    options: {
      pid: process.pid,
      ...(typeof payload.tool_use_id === "string" ? { toolUseId: payload.tool_use_id } : {}),
      input: payload.tool_input,
    },
  }
}

/** What Claude Code and Codex read from a PermissionRequest hook for the person's answer. */
export function hookOutput(
  decision: ApprovalDecision,
  suggestions: Record<string, unknown>[],
): Record<string, unknown> {
  if (decision.behavior === "deny")
    return {
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: {
          behavior: "deny",
          ...(decision.message ? { message: decision.message } : {}),
        },
      },
    }
  const rules = decision.scope === "session" ? allowSuggestions(suggestions) : []
  const remembered = rules.length > 0 ? { updatedPermissions: rules } : {}
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow", ...remembered },
    },
  }
}
