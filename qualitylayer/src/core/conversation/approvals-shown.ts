// What a permission request shows the person: the one thing the call is about, then every other field of it.
// Nothing an agent sends is left out silently; what is too long is cut, and marked, where the request is
// stored (approvals-lifecycle.ts). Two things are no part of what will happen or are named instead: an
// agent's own description of its command, and the words of a file change, whose every path is listed.

import { ownValue } from "../own-value.ts"
import { fieldLine, visible } from "./approvals-fields.ts"
import { CHANGE_KEYS, pathsIn } from "./approvals-paths.ts"
import { isApprovalObject } from "./approvals-viewing.ts"
import { shellKind } from "./tools.ts"
import type { ToolKind } from "./types.ts"

type Input = Record<string, unknown>
/** The text it is about, and the fields that text already says. */
type Lead = { text: string; said: readonly string[] }

const PATH_KEYS = ["file_path", "path", "filePath", "notebook_path"]
/** Each tool's kind, and the field it is about; a tool that is not here shows its whole input. */
const LEADS: Record<string, { tool: ToolKind; keys: readonly string[] }> = {}
const know = (tool: ToolKind, names: readonly string[], keys: readonly string[]) => {
  for (const name of names) LEADS[name] = { tool, keys }
}
know(
  "shell",
  ["bash", "shell", "exec_command", "local_shell", "unified_exec", "powershell"],
  ["command", "cmd"],
)
know("edit", ["edit", "multiedit", "notebookedit", "apply_patch", "patch"], [])
know("write", ["write"], [])
know("read", ["read", "view_image", "notebookread"], PATH_KEYS)
know("list", ["ls", "list"], PATH_KEYS)
know("search", ["grep", "glob", "search", "codesearch"], ["pattern", "query"])
know("web", ["webfetch", "websearch", "web_search"], ["url", "query"])
know("subagent", ["task", "agent", "spawn_agent", "subagent"], ["description", "prompt"])

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.length > 0 && value.every((each) => typeof each === "string")
    ? value
    : null

/** One argument as a shell would take it, so that where each begins and ends can be read. */
const quoted = (argument: string) =>
  /^[\w@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replaceAll("'", "'\\''")}'`

/** The first of these fields that says something, an argument list with every argument. */
function leadOf(input: Input, keys: readonly string[]): Lead {
  for (const key of keys) {
    const value = input[key]
    const text = typeof value === "string" ? value : strings(value)?.map(quoted).join(" ")
    if (text) return { text, said: [key] }
  }
  return { text: "", said: [] }
}

/** Whether a field of a change holds something; an empty one is shown as it is. */
const holdsWords = (value: unknown) =>
  typeof value === "string"
    ? value !== ""
    : typeof value === "object" && value !== null && Object.keys(value).length > 0

/** The resources that can stand as words; a list with an empty one is shown as it was sent. */
const resourcesOf = (input: Input): string[] | null => {
  const all = strings(input.resources)
  return all?.every((one) => one.trim() !== "") ? all : null
}

function changeLead(input: Input): Lead {
  const paths = [...new Set([...pathsIn(input), ...(resourcesOf(input) ?? [])])]
  if (paths.length === 0) return { text: "", said: [] }
  const said = Object.entries(input).flatMap(([key, value]) =>
    (CHANGE_KEYS.has(key) && holdsWords(value)) ||
    (key === "resources" && resourcesOf(input) !== null) ||
    (typeof value === "string" && pathsIn(value, key).length > 0)
      ? [key]
      : [],
  )
  return { text: paths.join("\n"), said }
}

/** OpenCode names what it asks about under `resources`; it leads where nothing else does. */
function withResources(input: Input, lead: Lead): Lead {
  const resources = resourcesOf(input)
  if (resources === null || lead.said.includes("resources")) return lead
  if (lead.text === "") return { text: resources.join("\n"), said: ["resources"] }
  return resources.join("\n") === lead.text ? { ...lead, said: [...lead.said, "resources"] } : lead
}

function kindOf(lower: string): { tool: ToolKind; keys: readonly string[] } {
  if (lower.startsWith("mcp__") || lower.startsWith("mcp_")) return { tool: "mcp", keys: [] }
  if (lower.startsWith("todo") || lower === "update_plan") return { tool: "todo", keys: [] }
  return ownValue(LEADS, lower) ?? { tool: "other", keys: [] }
}

/** What a tool call does and everything the person decides on. */
export function toolKindAndTarget(
  name: string,
  rawInput: unknown,
): { tool: ToolKind; target?: string; changeShown?: true } {
  const input: Input = isApprovalObject(rawInput) ? rawInput : { input: rawInput }
  const { tool, keys } = kindOf(name.toLowerCase())
  const changes = tool === "edit" || tool === "write"
  const lead = withResources(input, changes ? changeLead(input) : leadOf(input, keys))
  const said = new Set([...lead.said, ...(tool === "shell" ? ["description"] : [])])
  // Whatever was sent stands here, `null` and what is empty too: only an absent field is left out.
  const rest = Object.entries(input)
    .filter(([key, value]) => !said.has(key) && value !== undefined)
    .map(fieldLine)
  const target = visible([...(lead.text === "" ? [] : [lead.text]), ...rest].join("\n"))
  return {
    tool: tool === "shell" ? shellKind(lead.text).tool : tool,
    ...(target === "" ? {} : { target }),
    ...(changes && lead.text === "" && target !== "" ? { changeShown: true as const } : {}),
  }
}

/** Longer than this, what an allow would remember is not read on a button. */
const MAX_RULES = 200

/** One rule in words: a command's own pattern, or the tool with what it may be used on. */
function ruleWords(tool: string, pattern: string | undefined, asked: string): string {
  const command = kindOf(tool.toLowerCase()).tool === "shell" && tool === asked
  return visible(command && pattern && pattern !== "*" ? pattern : `${tool}(${pattern || "*"})`)
}

/** What a rule of Claude Code allows; null where it holds something this does not know. */
function suggestedRule(rule: unknown, asked: string): string | null {
  if (!isApprovalObject(rule)) return null
  const { toolName, ruleContent, ...unknown } = rule
  if (typeof toolName !== "string" || Object.keys(unknown).length > 0) return null
  if (ruleContent !== undefined && typeof ruleContent !== "string") return null
  return ruleWords(toolName, ruleContent, asked)
}

/** What the agent would remember, every rule whole; undefined where that cannot be said in full. */
export function rememberedWords(
  asked: string,
  suggestions: readonly Record<string, unknown>[],
  saved: unknown,
): string[] | undefined {
  const rules = suggestions.flatMap(({ rules }) => (Array.isArray(rules) ? rules : []))
  const words = [
    ...rules.map((rule) => suggestedRule(rule, asked)),
    ...(strings(saved) ?? []).map((pattern) => ruleWords(asked, pattern, asked)),
  ]
  const known = words.filter((each): each is string => each !== null)
  const whole = known.length === words.length && known.join().length <= MAX_RULES
  return whole && known.length > 0 ? [...new Set(known)] : undefined
}
