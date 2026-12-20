import type { NativeAgent } from "../../../core/agents/ids.ts"
import type { CommandCatalog } from "../../../core/conversation/commands/types.ts"
export type ConversationCommand = "compact" | "fresh" | "usage" | "terminal"
/**
 * The agents whose own TUI runs `/compact` (their docs and command lists, December 2026). Cursor's
 * CLI names it `/compress` and oh-my-pi is unverified: both keep it to the terminal.
 */
export const NATIVE_COMPACT: readonly NativeAgent[] = [
  "claude-code",
  "codex",
  "pi",
  "opencode",
  "copilot",
  "grok",
  "antigravity",
]
export type CommandOption = {
  id: string
  token: string
  name: string
  description: string
  action: ConversationCommand | "skill"
  disabled?: string
}
export function commandOptions(
  agent: NativeAgent,
  text: string,
  catalog?: CommandCatalog,
  idle = true,
): CommandOption[] {
  const skillOnly = text.startsWith("$") || text.startsWith("@") || text.startsWith("/skill:")
  const needle = text
    .replace(/^[/@$]/, "")
    .replace(/^skill:/, "")
    .toLowerCase()
  const blocked = !idle ? "Available after the active turn and subagents finish" : undefined
  const compact = !NATIVE_COMPACT.includes(agent)
    ? "This agent has no native /compact. Use Terminal for its own command."
    : catalog?.skills.some((skill) => skill.invocation === "/compact")
      ? "An installed skill owns this name. Use Terminal for the native command."
      : !catalog || catalog.issues.some((issue) => ["configuration", "limit"].includes(issue))
        ? "The native command is not verified. Open Terminal instead."
        : blocked
  const builtins: CommandOption[] = [
    {
      id: "compact",
      token: "/compact",
      name: "Compact conversation",
      description: "Summarize older messages; keep this session",
      action: "compact",
      ...(compact ? { disabled: compact } : {}),
    },
    {
      id: "fresh",
      token: agent === "claude-code" ? "/clear" : "/new",
      name: "Start a fresh conversation",
      description: "Keep this task and the previous conversation",
      action: "fresh",
      ...(blocked ? { disabled: blocked } : {}),
    },
    {
      id: "usage",
      token: "/context",
      name: "Context and usage",
      description: "See this conversation’s available usage details",
      action: "usage",
    },
  ]
  const skills: CommandOption[] = (catalog?.skills ?? []).map((skill) => ({
    id: skill.id,
    token: skill.invocation,
    name: skill.name,
    description: skill.description,
    action: "skill",
  }))
  const entries = skillOnly
    ? skills
    : [
        ...builtins,
        ...(agent === "codex" ? [] : skills),
        {
          id: "terminal",
          token: "Terminal",
          name: "More agent commands",
          description: "Login, settings, session trees and other native controls",
          action: "terminal" as const,
        },
      ]
  return entries.filter(
    (entry) =>
      !needle ||
      [entry.token, entry.name, entry.description].join(" ").toLowerCase().includes(needle),
  )
}
export const commandQuery = (text: string, agent?: NativeAgent): boolean =>
  /^\/[^\s]*$/.test(text) ||
  (agent === "codex" && /^\$[^\s]*$/.test(text)) ||
  (agent === "opencode" && /^@[^\s]*$/.test(text))
