import { ownValue } from "../own-value.ts"
import {
  type CodexCtx,
  type CodexJson,
  codexClean,
  codexCommandOf,
  codexGenericTarget,
  codexObj,
  codexOneLine,
  codexPair,
  codexStr,
  codexTextOf,
} from "./codex-helpers.ts"
import { editDiff, linesLabel, patchDiffs, shellKind } from "./tools.ts"
import type { DiffSummary, ToolKind } from "./types.ts"

const PARSED_CMD_KINDS: Record<string, ToolKind> = {
  read: "read",
  search: "search",
  list_files: "list",
}

function commandTarget(tool: ToolKind, only: CodexJson | undefined): string | undefined {
  if (tool === "read") return codexStr(only?.path) ?? codexStr(only?.name)
  if (tool === "search") return codexStr(only?.query) ?? codexStr(only?.path)
  return tool === "list" ? codexStr(only?.path) : undefined
}

function commandSummary(
  tool: ToolKind,
  ok: boolean,
  declined: boolean,
  lines: number,
  exit: number | undefined,
): string | undefined {
  if (declined) return "declined"
  if (tool === "read" && ok) return linesLabel(lines)
  if (tool === "search" && ok) return `${lines} matches`
  return exit !== undefined ? `exit ${exit}` : undefined
}

function commandExecutionItem(item: CodexJson, id: string, ctx: CodexCtx): void {
  const command = codexCommandOf(item.command) ?? ""
  const parsed = (Array.isArray(item.parsed_cmd) ? item.parsed_cmd : []).map(
    (entry) => codexObj(entry) ?? {},
  )
  const only = parsed.length === 1 ? parsed[0] : undefined
  const mapped = ownValue(PARSED_CMD_KINDS, codexStr(only?.type))
  const shell = shellKind(command)
  const tool: ToolKind = shell.tool === "qualitylayer" ? "qualitylayer" : (mapped ?? "shell")
  const output = codexStr(item.aggregated_output) ?? ""
  const exit = typeof item.exit_code === "number" ? item.exit_code : undefined
  const declined = item.status === "declined"
  const ok = !declined && (exit === undefined ? item.status !== "failed" : exit === 0)
  const lines = output.split("\n").filter((l) => l.trim() !== "").length
  codexPair(ctx, id, {
    name: "exec_command",
    tool,
    target: codexOneLine(commandTarget(tool, only) ?? command),
    detail: shell.detail,
    ok,
    summary: commandSummary(tool, ok, declined, lines, exit),
    output,
  })
}

function changeDiff(path: string, change: CodexJson): DiffSummary {
  const kind = codexStr(change.type)
  if (kind === "add") return editDiff(path, "", codexStr(change.content) ?? "")
  if (kind === "delete") return editDiff(path, codexStr(change.content) ?? "", "")
  const hunks = codexStr(change.unified_diff) ?? ""
  const counted = patchDiffs(`+++ ${path}\n${hunks}`)[0]
  return counted ? { ...counted, path } : { path, added: 0, removed: 0 }
}

function fileChangeItem(item: CodexJson, id: string, ctx: CodexCtx): void {
  const changes = codexObj(item.changes) ?? {}
  const ok = item.status === "completed" || item.status === undefined
  const out2 = [codexStr(item.stdout), codexStr(item.stderr)].filter(Boolean).join("\n")
  Object.entries(changes).forEach(([path, change], index) => {
    const diff = changeDiff(path, codexObj(change) ?? {})
    const callId = index === 0 ? id : `${id}#${index}`
    codexPair(ctx, callId, {
      name: "apply_patch",
      tool: codexStr(codexObj(change)?.type) === "add" ? "write" : "edit",
      target: path,
      ok,
      summary: `+${diff.added} -${diff.removed}`,
      output: index === 0 ? out2 : undefined,
      diff: ok ? diff : undefined,
    })
  })
}

function mcpToolCallItem(item: CodexJson, id: string, ctx: CodexCtx): void {
  const result = codexObj(item.result)
  const failed = item.status === "failed" || result?.isError === true
  const args = codexObj(item.arguments) ?? {}
  const name = `mcp__${codexStr(item.server) ?? "mcp"}__${codexStr(item.tool) ?? "tool"}`
  const seconds = codexObj(item.duration)?.secs
  codexPair(ctx, id, {
    name,
    tool: "mcp",
    target: codexGenericTarget(args),
    input: Object.keys(args).length ? args : undefined,
    ok: !failed,
    summary: failed
      ? "failed"
      : typeof seconds === "number" && seconds >= 1
        ? `${seconds}s`
        : undefined,
    output: codexTextOf(result?.content) || codexStr(codexObj(item.error)?.message),
  })
}

function contextCompactionItem(_item: CodexJson, id: string, ctx: CodexCtx): void {
  const at = ctx.at ? Date.parse(ctx.at) : Number.NaN
  if (ctx.state.compactedAt !== undefined && Math.abs(at - ctx.state.compactedAt) < 10_000) return
  ctx.out.push(
    codexClean({
      id: `compaction:${id}`,
      at: ctx.at,
      kind: "compaction" as const,
      before: ctx.state.contextUsed,
    }),
  )
}

type ItemHandler = (item: CodexJson, id: string, ctx: CodexCtx) => void

const IGNORED_ITEMS = new Set([
  "Reasoning",
  "UserMessage",
  "AgentMessage",
  "HookPrompt",
  "SubAgentActivity",
  "CollabAgentToolCall",
])

const ITEM_HANDLERS: Record<string, ItemHandler> = {
  CommandExecution: commandExecutionItem,
  FileChange: fileChangeItem,
  McpToolCall: mcpToolCallItem,
  ImageView: (item, id, ctx) => {
    codexPair(ctx, id, {
      name: "view_image",
      tool: "read",
      target: codexStr(item.path),
      ok: true,
      summary: "image",
    })
  },
  Extension: (item, id, ctx) => {
    const kind = codexStr(item.kind)
    if (kind === "clock.sleep") return
    codexPair(ctx, id, {
      name: kind ?? "extension",
      tool: kind?.startsWith("web.") ? "web" : "other",
      ok: true,
    })
  },
  ContextCompaction: contextCompactionItem,
}

export function codexFinishedItem(item: CodexJson | undefined, ctx: CodexCtx): void {
  if (!item) return
  const type = codexStr(item.type)
  if (type && IGNORED_ITEMS.has(type)) return
  const id = codexStr(item.id) ?? `${type}:${ctx.seq}`
  const handler = ownValue(ITEM_HANDLERS, type)
  if (handler) {
    handler(item, id, ctx)
    return
  }
  ctx.out.push(
    codexClean({ id, at: ctx.at, kind: "unknown" as const, label: `item: ${type ?? "unknown"}` }),
  )
}
