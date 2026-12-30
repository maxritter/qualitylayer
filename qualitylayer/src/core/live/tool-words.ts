// Human-readable descriptions of tool calls for live status rows.

import { basename } from "node:path"

const str = (value: unknown): string => (typeof value === "string" ? value : "")
const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** Up to `max` characters of one line, cut at a word. */
export function cut(text: string, max = 60): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= max) return flat
  const head = flat.slice(0, max - 1)
  const space = head.lastIndexOf(" ")
  return `${space > max / 2 ? head.slice(0, space) : head}…`
}

/** A shell command as a hook hands it: a string, or Codex's argument list (`bash -lc "<cmd>"`). */
function commandOf(input: Record<string, unknown>): string {
  const raw = input.command ?? input.cmd
  if (typeof raw === "string") return raw
  if (Array.isArray(raw)) {
    const parts = raw.map(String)
    const lc = parts.findIndex((p) => p === "-lc" || p === "-c")
    return lc >= 0 && parts[lc + 1] !== undefined ? (parts[lc + 1] as string) : parts.join(" ")
  }
  return ""
}

/** Environment values, leading `cd`, and executable folders are setup, not the work shown in the App. */
function displayCommand(raw: string): string {
  let command = raw.trim()
  const cdPrefix = /^cd\s+(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s;&]+)\s*(?:&&|;)\s*/
  const assignment = /^[A-Za-z_]\w*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s;]*)(?:\s+|;\s*|$)/
  for (;;) {
    const cd = cdPrefix.exec(command)
    if (cd !== null) {
      command = command.slice(cd[0].length)
      continue
    }
    command = command.replace(/^(?:env|export)\s+(?=[A-Za-z_]\w*=)/, "")
    const found = assignment.exec(command)
    if (found === null) break
    command = command.slice(found[0].length).replace(/^(?:&&|;)\s*/, "")
  }
  const first = /^(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(command)
  const executable = first?.[1] ?? first?.[2] ?? first?.[3]
  // A shell variable cannot be named from this one call without guessing its value.
  if (first === null || executable === undefined || executable.startsWith("$")) return ""
  const name = executable.split(/[\\/]/).at(-1) ?? executable
  return name + command.slice(first[0].length)
}

const SHELL_TOOLS = new Set([
  "bash",
  "shell",
  "exec_command",
  "local_shell",
  "unified_exec",
  "powershell",
])
/** The shell command a tool call runs, or null when the tool is not a shell. */
export function shellCommandOf(tool: string, input: unknown): string | null {
  return SHELL_TOOLS.has(tool.toLowerCase()) ? commandOf(asObject(input)) : null
}
const EDIT_TOOLS = new Set(["edit", "multiedit", "write", "notebookedit", "apply_patch"])
const SEARCH_TOOLS = new Set(["grep", "glob", "search"])
const AGENT_TOOLS = new Set(["task", "agent", "spawn_agent", "ql_helper"])
const WEB_TOOLS = new Set(["webfetch", "websearch", "web_search"])

/** The commands of QualityLayer that do work a person can follow; every other one is its bookkeeping. */
const OWN_CALL =
  /^qualitylayer(?:\.exe)?\s+(?!(?:artifact|check|done|evidence|heavy|quality|ship|verify)\b)/

/** What a call waits for: the person's decision, or their answer to a question. */
export type PersonWait = "decision" | "answer"

/** That field alone, for a row or a signal made from another. */
export const waitOf = ({ waits }: { waits?: PersonWait }): { waits?: PersonWait } =>
  waits === undefined ? {} : { waits }

/**
 * A call in which the agent only waits for the person or keeps QualityLayer's records: `own`, which the
 * App never tells as the agent's activity. `waits`: what it waits for, however the command starts.
 */
export function ownCall(tool: string, input: unknown): { own: boolean; waits?: PersonWait } {
  const command = shellCommandOf(tool, input) ?? ""
  const own = OWN_CALL.test(displayCommand(command))
  if (/\bgate wait\b/.test(command)) return { own, waits: "decision" }
  if (/\bquestion poll\b.*--wait\b/.test(command)) return { own, waits: "answer" }
  return { own }
}

function shellWords(args: Record<string, unknown>, phase: "start" | "end") {
  const command = cut(displayCommand(commandOf(args)), 60)
  if (command === "") return { now: "Running a command", hook: "a command" }
  return {
    now: `Running ${command}`,
    hook: `${cut(command, 40)} ${phase === "start" ? "started" : "ran"}`,
  }
}

const STARTS = "Starting an agent: "

/** What the helper is for that a running call starts; null for every other call. */
export const startedWork = (words: string): string | null =>
  words.startsWith(STARTS) ? words.slice(STARTS.length) : null

function agentWords(args: Record<string, unknown>) {
  const what = cut(str(args.description) || str(args.prompt), 50)
  return {
    now: what !== "" ? `${STARTS}${what}` : "Starting an agent",
    hook: what !== "" ? `started an agent, ${what}` : "started an agent",
  }
}

function namedToolWords(
  name: string,
  file: string,
  args: Record<string, unknown>,
  phase: "start" | "end",
): { now: string; hook: string } | null {
  if (SHELL_TOOLS.has(name)) return shellWords(args, phase)
  if (name === "read" || name === "view_image") {
    return { now: `Reading ${file || "a file"}`, hook: `read ${file || "a file"}` }
  }
  if (EDIT_TOOLS.has(name)) {
    return { now: `Editing ${file || "files"}`, hook: `edited ${file || "files"}` }
  }
  if (SEARCH_TOOLS.has(name)) return { now: "Searching the code", hook: "searched the code" }
  return null
}

/**
 * What a tool call does, in the panel's words: `now` while it runs ("Running bun test"), `done`
 * as the last sign of life a hook leaves ("bun test started", "read client.ts").
 */
export function toolWords(
  tool: string,
  input: unknown,
  phase: "start" | "end",
): { now: string; hook: string } {
  const args = asObject(input)
  const file = basename(
    str(args.file_path) || str(args.path) || str(args.filePath) || str(args.notebook_path),
  )
  const name = tool.toLowerCase()
  const matched = namedToolWords(name, file, args, phase)
  if (matched !== null) return matched
  if (AGENT_TOOLS.has(name)) return agentWords(args)
  if (WEB_TOOLS.has(name)) return { now: "Looking on the web", hook: "looked on the web" }
  if (
    name.startsWith("todo") ||
    name.startsWith("task") ||
    name === "update_plan" ||
    name === "update_steps"
  ) {
    return { now: "Updating its task list", hook: "updated its task list" }
  }
  const plain = cut(tool.replace(/^mcp__/, "").replace(/_/g, " "), 40)
  return { now: plain !== "" ? `Using ${plain}` : "Using a tool", hook: plain || "a tool" }
}
