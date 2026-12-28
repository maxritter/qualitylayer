import type { NativeAgent } from "../agents/ids.ts"
import { visible } from "./approvals-fields.ts"
import { rememberedWords, toolKindAndTarget } from "./approvals-shown.ts"
import {
  type AddOptions,
  APPROVAL_MAX_CWD,
  APPROVAL_MAX_NAME,
  newApprovalId,
} from "./approvals-store.ts"
import { isApprovalObject, validApprovalSession } from "./approvals-viewing.ts"
import {
  type ApprovalDecision,
  bounded,
  CONVERSATION_LIMITS,
  type PendingApproval,
} from "./types.ts"

function inputText(input: unknown): string | undefined {
  try {
    const json = JSON.stringify(input, null, 2)
    return json === undefined ? undefined : bounded(json, CONVERSATION_LIMITS.inputChars)
  } catch {
    return undefined
  }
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
  const name = typeof payload.tool_name === "string" ? payload.tool_name.trim() : ""
  if (!validApprovalSession(session) || name === "") return null
  const suggestions = allowSuggestions(payload.permission_suggestions)
  const shown = toolKindAndTarget(name, payload.tool_input)
  // OpenCode sends the patterns that its own "Allow always" would save.
  const remembers = rememberedWords(name, suggestions, payload.save)
  const input = inputText(payload.tool_input)
  const cwd = typeof payload.cwd === "string" ? visible(payload.cwd) : ""
  const id = newApprovalId()
  return {
    agent,
    session,
    suggestions,
    approval: {
      id,
      agent,
      name: name.slice(0, APPROVAL_MAX_NAME),
      ...shown,
      cut: name.length > APPROVAL_MAX_NAME || cwd.length > APPROVAL_MAX_CWD,
      ...(cwd === "" ? {} : { cwd: cwd.slice(0, APPROVAL_MAX_CWD) }),
      ...(input !== undefined ? { input } : {}),
      canAllowSession: remembers !== undefined,
      ...(remembers !== undefined ? { remembers } : {}),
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
