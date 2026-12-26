import { ownValue } from "../own-value.ts"
import { trimEndCharacters } from "../text-boundaries.ts"
import { editDiff, linesLabel, patchDiffs } from "./tools.ts"
import { bounded, CONVERSATION_LIMITS, type DiffSummary } from "./types.ts"

export type OpencodeJson = Record<string, unknown>

export const opencodeObject = (value: unknown): OpencodeJson | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as OpencodeJson) : undefined

export const opencodeText = (value: unknown): string => (typeof value === "string" ? value : "")

export const opencodeCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0

export function opencodeIso(ms: unknown): string | undefined {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return undefined
  try {
    return new Date(ms).toISOString()
  } catch {
    return undefined
  }
}

const firstLine = (value: string): string => bounded(value.trim().split("\n")[0] ?? "", 120)

function lineCount(value: string): number {
  const trimmed = trimEndCharacters(value, "\n")
  return trimmed === "" ? 0 : trimmed.split("\n").length
}

function hunkDiff(path: string, patch: string): DiffSummary {
  let added = 0
  let removed = 0
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added++
    else if (line.startsWith("-") && !line.startsWith("---")) removed++
  }
  const body = /^(---|\+\+\+) /.test(patch) ? patch : `--- ${path}\n+++ ${path}\n${patch}`
  return { path, added, removed, patch: bounded(body, CONVERSATION_LIMITS.diffBytes) }
}

function joined(files: DiffSummary[]): DiffSummary | undefined {
  if (files.length === 0) return undefined
  if (files.length === 1) return files[0]
  return {
    path: `${files.length} files`,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
    patch: bounded(files.map((file) => file.patch ?? "").join("\n"), CONVERSATION_LIMITS.diffBytes),
  }
}

export function opencodeToolDiff(
  name: string,
  input: OpencodeJson,
  metadata: OpencodeJson | undefined,
): DiffSummary | undefined {
  const files = Array.isArray(metadata?.files)
    ? metadata.files
        .map(opencodeObject)
        .filter((file): file is OpencodeJson => !!file && typeof file.patch === "string")
        .map((file) =>
          hunkDiff(
            opencodeText(file.file) || opencodeText(file.path) || "file",
            opencodeText(file.patch),
          ),
        )
    : []
  if (files.length > 0) return joined(files)
  const path =
    opencodeText(input.path) || opencodeText(input.filePath) || opencodeText(input.file_path)
  if (name === "write" && path && typeof input.content === "string")
    return editDiff(path, "", input.content)
  if (
    name === "edit" &&
    path &&
    (typeof input.oldString === "string" || typeof input.newString === "string")
  )
    return editDiff(path, opencodeText(input.oldString), opencodeText(input.newString))
  if ((name === "patch" || name === "apply_patch") && typeof input.patchText === "string")
    return joined(patchDiffs(input.patchText))
  return undefined
}

type SummaryFormatter = (
  n: number,
  exit: number | undefined,
  metadata: OpencodeJson | undefined,
) => string | undefined

const shellSummary: SummaryFormatter = (n, exit) =>
  exit !== undefined && exit !== 0 ? `exit ${exit}` : n === 0 ? "no output" : linesLabel(n)

const SUMMARY_FORMATTERS: Record<string, SummaryFormatter> = {
  read: (n) => linesLabel(n),
  shell: shellSummary,
  bash: shellSummary,
  grep: (n, _exit, metadata) => {
    const count =
      typeof metadata?.matches === "number"
        ? metadata.matches
        : typeof metadata?.count === "number"
          ? metadata.count
          : n
    return `${count} matches`
  },
  glob: (n, _exit, metadata) => `${typeof metadata?.count === "number" ? metadata.count : n} files`,
  list: (n) => `${n} entries`,
}

export type OpencodeSummaryInput = {
  name: string
  ok: boolean
  output: string
  metadata: OpencodeJson | undefined
  diff: DiffSummary | undefined
  error: string
}

export function opencodeResultSummary(args: OpencodeSummaryInput): string | undefined {
  const exit = typeof args.metadata?.exit === "number" ? args.metadata.exit : undefined
  if (!args.ok)
    return exit !== undefined ? `exit ${exit}` : firstLine(args.error || args.output) || undefined
  if (args.diff) return `+${args.diff.added} -${args.diff.removed}`
  return ownValue(SUMMARY_FORMATTERS, args.name)?.(lineCount(args.output), exit, args.metadata)
}
