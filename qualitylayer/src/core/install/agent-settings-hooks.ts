// Hook catalog, launch hook groups, and per-agent hook/memory plan builders.

import type { Ctx } from "../../ctx.ts"
import { windows, windowsHookCommand } from "../platform.ts"
import { type CommandAgent, currentValue, type Plan } from "./agent-settings-core.ts"
import { hookIsCurrent, runs, withCurrentHook } from "./agent-settings-hook-list.ts"
import { agentEntry } from "./where.ts"

const LIVE_WHY =
  "The App's live status hears it at once: a busy agent is never shown as quiet, and a stopped one is never shown as busy."

type HookEntry = {
  event: string
  sub:
    | "prompt"
    | "activity"
    | "picker"
    | "ask"
    | "approve"
    | "live"
    | "memory-compact"
    | "own-command"
  id: string
  label: string
  why: string
  matcher?: string
  timeout?: number
  async?: boolean
}

export const HOOKS = {
  ownCommand: {
    event: "permissionRequest",
    sub: "own-command",
    id: "own-command-hook",
    label: "QualityLayer's own commands",
    why: "Copilot allows commands only inside your project, and QualityLayer's skills run its own command from its install folder. This hook lets exactly those commands run; anything else still asks you.",
  },
  prompt: {
    event: "UserPromptSubmit",
    sub: "prompt",
    id: "prompt-hook",
    label: "Prompt hook",
    why: "Typing approve records your approval of the gate that session opened, so the agent cannot approve its own plan. A natural-language request to use QualityLayer loads the matching skill; merely mentioning the product does not start a workflow.",
  },
  /** Cursor's prompt hook only marks a new turn: it records no approval and loads no skill. */
  cursorPrompt: {
    event: "beforeSubmitPrompt",
    sub: "prompt",
    id: "prompt-hook",
    label: "Prompt hook",
    why: "A message you send starts a new turn, so a question or a stop frees that turn from the automatic continuation; anything else keeps the build going.",
  },
  activity: {
    event: "PostToolUse",
    sub: "activity",
    id: "activity-hook",
    label: "Activity hook",
    why: "Every tool call the agent makes tells the App its session is alive, so a long build is never shown as gone.",
    async: true,
  },
  pickerClaude: {
    event: "PostToolUse",
    sub: "picker",
    id: "picker-hook",
    label: "Native picker answers",
    why: "After the native picker returns, verify its completed transcript before recording the person's choices. Background execution lets the client persist that result first.",
    matcher: "AskUserQuestion",
    async: true,
    timeout: 5,
  },
  pickerCodex: {
    event: "PostToolUse",
    sub: "picker",
    id: "picker-hook",
    label: "Native picker answers",
    why: "After the native picker returns, verify its completed transcript before recording the person's choices. Background execution lets the client persist that result first.",
    matcher: "request_user_input",
    async: true,
    timeout: 5,
  },
  ask: {
    event: "PreToolUse",
    sub: "ask",
    id: "ask-hook",
    label: "Picker guard",
    why: "QualityLayer asks its questions in the App; while a build runs unattended, Claude Code's own picker is refused, so the build never waits on a question.",
    matcher: "AskUserQuestion",
    timeout: 600,
  },
  approve: {
    event: "PermissionRequest",
    sub: "approve",
    id: "approve-hook",
    label: "Permission prompts in the Conversation view",
    why: "Answer permission prompts from the Conversation view while you look at it; otherwise the agent asks in its window.",
    timeout: 600,
  },
  livePre: {
    event: "PreToolUse",
    sub: "live",
    id: "live-tool-hook",
    label: "Live status: a tool call starts",
    why: `A command that runs for long (a test suite, a build) keeps the agent shown at work. ${LIVE_WHY}`,
  },
  liveFailure: {
    event: "PostToolUseFailure",
    sub: "live",
    id: "live-tool-failure-hook",
    label: "Live status: a tool call fails",
    why: `A completed failed command leaves the running-tool list. ${LIVE_WHY}`,
    async: true,
  },
  liveSubagentStart: {
    event: "SubagentStart",
    sub: "live",
    id: "live-subagent-start-hook",
    label: "Live status: an agent starts",
    why: `The App lists the agents the session started. ${LIVE_WHY}`,
    async: true,
  },
  liveSubagentStop: {
    event: "SubagentStop",
    sub: "live",
    id: "live-subagent-stop-hook",
    label: "Live status: an agent stops",
    why: `The App lists the agents the session started. ${LIVE_WHY}`,
  },
  liveStop: {
    event: "Stop",
    sub: "live",
    id: "live-stop-hook",
    label: "Live status: a turn ends",
    why: `Keeps the agent waiting while an App answer or check is open, and records turn ends. ${LIVE_WHY}`,
  },
  liveStopFailure: {
    event: "StopFailure",
    sub: "live",
    id: "live-stop-failure-hook",
    label: "Live status: a turn ends on an error",
    why: `The App says when a turn died on a service, network or login error, and what you decided there still reaches the agent. ${LIVE_WHY}`,
  },
  liveSessionStart: {
    event: "SessionStart",
    sub: "live",
    id: "live-session-start-hook",
    label: "Live status: a session starts",
    why: `The App knows the session is open, so a resume never takes a conversation that is alive in another terminal. ${LIVE_WHY}`,
    async: true,
  },
  liveSessionEnd: {
    event: "SessionEnd",
    sub: "live",
    id: "live-session-end-hook",
    label: "Live status: a session ends",
    why: `The App says the session ended and how to continue. ${LIVE_WHY}`,
    async: true,
  },
  liveNotification: {
    event: "Notification",
    sub: "live",
    id: "live-permission-hook",
    label: "Live status: a permission prompt",
    why: `The App tells you when the agent asks for permission in its window. ${LIVE_WHY}`,
    async: true,
  },
  livePermission: {
    event: "PermissionRequest",
    sub: "live",
    id: "live-permission-hook",
    label: "Live status: a permission prompt",
    why: `The App tells you when the agent asks for permission in its window. It prints nothing, so it never answers the prompt. ${LIVE_WHY}`,
    async: true,
  },
  liveError: {
    event: "errorOccurred",
    sub: "live",
    id: "live-error-hook",
    label: "Live status: an error",
    why: `The App sees that the agent hit an error. ${LIVE_WHY}`,
  },
  compactMark: {
    event: "PreCompact",
    sub: "memory-compact",
    id: "compact-mark-hook",
    label: "Lessons: compaction starts",
    why: "Notes that the session is about to be compacted, so the project's lessons can come back with its next message or tool call.",
    async: true,
  },
  compactReturnClaude: {
    event: "SessionStart",
    sub: "memory-compact",
    id: "compact-return-hook",
    label: "Lessons: compaction done",
    why: "Gives the session its project lessons back after compaction.",
    matcher: "compact",
  },
  compactReturnCodex: {
    event: "SessionStart",
    sub: "memory-compact",
    id: "compact-return-hook",
    label: "Lessons: compaction done",
    why: "Gives the session its project lessons back after compaction.",
    matcher: "compact",
  },
} as const satisfies Record<string, HookEntry>

/** The live-status hooks each agent offers: Claude Code says a permission prompt with Notification, Codex with PermissionRequest. */
export const LIVE_HOOKS: Record<CommandAgent, (keyof typeof HOOKS)[]> = {
  "claude-code": [
    "livePre",
    "liveSubagentStart",
    "liveSubagentStop",
    "liveStop",
    "liveSessionEnd",
    "liveNotification",
    "liveFailure",
    "liveStopFailure",
  ],
  codex: [
    "livePre",
    "liveSubagentStart",
    "liveSubagentStop",
    "liveStop",
    "liveSessionEnd",
    "livePermission",
  ],
}

function hookCommand(
  binary: string,
  agent: CommandAgent,
  entry: HookEntry,
  more: readonly string[] = [],
): string {
  const extra = entry.sub === "approve" ? ["--agent", agent] : []
  const args = ["hook", entry.sub, ...extra, ...more]
  return windows
    ? windowsHookCommand(binary, args, { silentIfMissing: true })
    : `${/\s/.test(binary) ? `"${binary}"` : binary} ${args.join(" ")}`
}

function hookGroup(agent: CommandAgent, entry: HookEntry, command: string) {
  return {
    ...(entry.matcher !== undefined ? { matcher: entry.matcher } : {}),
    // Codex caps SessionEnd at three seconds and reports a startup error above it.
    hooks: [
      {
        type: "command",
        command,
        timeout: entry.timeout ?? (agent === "codex" && entry.event === "SessionEnd" ? 3 : 10),
        ...(entry.async ? { async: true } : {}),
      },
    ],
  }
}

const LAUNCH_HOOKS: Record<CommandAgent, (keyof typeof HOOKS)[]> = {
  "claude-code": [
    "prompt",
    "activity",
    "pickerClaude",
    "ask",
    "approve",
    ...LIVE_HOOKS["claude-code"],
    "liveSessionStart",
    "compactMark",
    "compactReturnClaude",
  ],
  codex: [
    "prompt",
    "activity",
    "pickerCodex",
    "approve",
    ...LIVE_HOOKS.codex,
    "liveSessionStart",
    "compactMark",
    "compactReturnCodex",
  ],
}

export type LaunchHook = {
  event: string
  group: {
    matcher?: string
    hooks: { type: string; command: string; timeout: number; async?: boolean }[]
  }
}

export function launchHookGroups(agent: CommandAgent, binary: string): LaunchHook[] {
  return LAUNCH_HOOKS[agent].map((name) => {
    const entry: HookEntry = HOOKS[name]
    return {
      event: entry.event,
      group: hookGroup(agent, entry, hookCommand(binary, agent, entry, ["--launch"])),
    }
  })
}

export function hookState(now: unknown, command: string): Plan["state"] {
  if (now === undefined) return "available"
  if (!Array.isArray(now)) return "kept"
  return now.some((group) => runs(group, command)) ? "applied" : "available"
}

export async function hookPlan(
  ctx: Ctx,
  agent: CommandAgent,
  file: string,
  hook: keyof typeof HOOKS,
): Promise<Plan> {
  const entry: HookEntry = HOOKS[hook]
  const { event, id, label, why, matcher } = entry
  const command = hookCommand(agentEntry(ctx), agent, entry)
  // Codex's hooks file may hold its events at the top level, as the session-peers hook leaves it.
  let path = ["hooks", event]
  if (agent === "codex") {
    const root = await currentValue(ctx, file, { format: "json", path: [], value: null })
    if (typeof root === "object" && root !== null && !Array.isArray(root)) {
      const events = root as Record<string, unknown>
      if (Object.keys(events).length > 0 && typeof events.hooks !== "object") path = [event]
    }
  }
  const now = await currentValue(ctx, file, { format: "json", path, value: null })
  const list = Array.isArray(now) ? now : []
  const group = hookGroup(agent, entry, command)
  const state = hookState(now, command)
  const reshape = state === "applied" && !hookIsCurrent(list, command, group)
  return {
    id: `${agent}:${id}`,
    integration: true,
    agent,
    label,
    why,
    file,
    change: `${path.join(".")} runs \`${command}\`${matcher !== undefined ? ` for ${matcher}` : ""}`,
    state,
    ...(reshape ? { reshape } : {}),
    key: {
      format: "json",
      path,
      value: withCurrentHook(list, command, group),
      hook: command,
      entry: group,
    },
    keptMessage: `${label}: ${path.join(".")} in ${file} is not a list; left as it is.`,
  }
}
