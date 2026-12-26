import { ownValue } from "../own-value.ts"
import { type ClaudeJson, claudeObj, claudeOneLine, claudeStr } from "./claude-helpers.ts"
import { editDiff, firstText, shellKind } from "./tools.ts"
import { bounded, CONVERSATION_LIMITS, type DiffSummary, type ToolKind } from "./types.ts"

export { summarizeClaudeResult } from "./claude-summary.ts"

const FIRST_ARGUMENTS = [
  "file_path",
  "notebook_path",
  "path",
  "pattern",
  "command",
  "url",
  "query",
  "description",
  "skill",
  "subject",
  "name",
  "prompt",
  "message",
  "text",
]

const TASK_ACTIONS: Record<string, string> = {
  pending: "reopened",
  in_progress: "started",
  completed: "completed",
  deleted: "removed",
}

type ToolDescription = { tool: ToolKind; target?: string; detail?: string }
type TaskLookup = (id: string) => string | undefined

function genericTarget(input: ClaudeJson): string | undefined {
  for (const key of FIRST_ARGUMENTS) {
    const value = claudeStr(input[key])
    if (value) return claudeOneLine(value)
  }
  const first = firstText(input)
  return first ? claudeOneLine(first) : undefined
}

const fieldLine = (input: ClaudeJson, key: string): string | undefined => {
  const value = claudeStr(input[key])
  return value ? claudeOneLine(value) : undefined
}

const SIMPLE_TOOLS: Record<string, [ToolKind, string]> = {
  Read: ["read", "file_path"],
  Write: ["write", "file_path"],
  Edit: ["edit", "file_path"],
  MultiEdit: ["edit", "file_path"],
  NotebookEdit: ["edit", "notebook_path"],
  Grep: ["search", "pattern"],
  Glob: ["search", "pattern"],
  LS: ["list", "path"],
  WebFetch: ["web", "url"],
  WebSearch: ["web", "query"],
  web_search: ["web", "query"],
}

const SPECIAL_DESCRIBERS: Record<
  string,
  (input: ClaudeJson, taskNamed: TaskLookup) => ToolDescription
> = {
  Bash: (input) => {
    const command = claudeStr(input.command) ?? ""
    return { ...shellKind(command), target: command ? claudeOneLine(command) : undefined }
  },
  PowerShell: (input) => {
    const command = claudeStr(input.command) ?? ""
    return { ...shellKind(command), target: command ? claudeOneLine(command) : undefined }
  },
  Task: (input) => ({
    tool: "subagent",
    target: fieldLine(input, "description") ?? fieldLine(input, "prompt"),
    detail: fieldLine(input, "subagent_type"),
  }),
  Agent: (input) => ({
    tool: "subagent",
    target: fieldLine(input, "description") ?? fieldLine(input, "prompt"),
    detail: fieldLine(input, "subagent_type"),
  }),
  TodoWrite: (input) => ({
    tool: "todo",
    target: Array.isArray(input.todos) ? `${input.todos.length} items` : undefined,
  }),
  TaskCreate: (input) => ({ tool: "todo", detail: "created", target: fieldLine(input, "subject") }),
  TaskUpdate: (input, taskNamed) => {
    const id = fieldLine(input, "taskId")
    return {
      tool: "todo",
      detail: ownValue(TASK_ACTIONS, fieldLine(input, "status")) ?? "updated",
      target: fieldLine(input, "subject") ?? (id ? (taskNamed(id) ?? `#${id}`) : undefined),
    }
  },
  TaskList: (input, taskNamed) => {
    const id = fieldLine(input, "taskId")
    return { tool: "todo", detail: "read", target: id ? (taskNamed(id) ?? `#${id}`) : undefined }
  },
  TaskGet: (input, taskNamed) => {
    const id = fieldLine(input, "taskId")
    return { tool: "todo", detail: "read", target: id ? (taskNamed(id) ?? `#${id}`) : undefined }
  },
  AskUserQuestion: (input) => {
    const first = Array.isArray(input.questions) ? claudeObj(input.questions[0]) : undefined
    const text = claudeStr(first?.question)
    return { tool: "other", target: text ? claudeOneLine(text) : undefined }
  },
}

export function describeClaudeTool(
  name: string,
  input: ClaudeJson,
  taskNamed: TaskLookup = () => undefined,
): ToolDescription {
  const simple = ownValue(SIMPLE_TOOLS, name)
  if (simple) return { tool: simple[0], target: fieldLine(input, simple[1]) }
  const special = ownValue(SPECIAL_DESCRIBERS, name)
  if (special) return special(input, taskNamed)
  return { tool: name.startsWith("mcp__") ? "mcp" : "other", target: genericTarget(input) }
}

function multiEditDiff(path: string, edits: unknown[]): DiffSummary {
  const parts = edits.map((edit) => {
    const e = claudeObj(edit) ?? {}
    return editDiff(path, claudeStr(e.old_string) ?? "", claudeStr(e.new_string) ?? "")
  })
  return {
    path,
    added: parts.reduce((sum, part) => sum + part.added, 0),
    removed: parts.reduce((sum, part) => sum + part.removed, 0),
    patch: bounded(parts.map((part) => part.patch ?? "").join("\n"), CONVERSATION_LIMITS.diffBytes),
  }
}

export function diffOfClaudeTool(name: string, input: ClaudeJson): DiffSummary | undefined {
  const path = claudeStr(input.file_path) ?? claudeStr(input.notebook_path)
  if (!path) return undefined
  if (name === "Write") return editDiff(path, "", claudeStr(input.content) ?? "")
  if (name === "Edit")
    return editDiff(path, claudeStr(input.old_string) ?? "", claudeStr(input.new_string) ?? "")
  if (name === "NotebookEdit" && input.edit_mode !== "delete")
    return editDiff(path, "", claudeStr(input.new_source) ?? "")
  return name === "MultiEdit" && Array.isArray(input.edits)
    ? multiEditDiff(path, input.edits)
    : undefined
}
