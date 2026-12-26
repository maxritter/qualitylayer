import { readFileSync, statSync } from "node:fs"
import { ownValue } from "../own-value.ts"
import { trimEndCharacters } from "../text-boundaries.ts"
import { editDiff, linesLabel } from "./tools.ts"
import { bounded, type DiffSummary } from "./types.ts"

export type PiJson = Record<string, unknown>

const registries = new Map<string, { mtime: number; windows: Map<string, number> }>()

export const piObject = (value: unknown): PiJson | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as PiJson) : undefined

export const piText = (value: unknown): string => (typeof value === "string" ? value : "")

export const piCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0

/** The context window Pi's registry lists for a provider's model, or undefined when it does not say. */
export function piRegistryWindow(
  file: string,
  provider: string,
  model: string,
): number | undefined {
  try {
    const mtime = statSync(file).mtimeMs
    let known = registries.get(file)
    if (!known || known.mtime !== mtime) {
      const windows = new Map<string, number>()
      const store = JSON.parse(readFileSync(file, "utf8")) as Record<string, { models?: PiJson[] }>
      for (const [name, entry] of Object.entries(store))
        for (const item of entry?.models ?? [])
          if (typeof item.id === "string" && typeof item.contextWindow === "number")
            windows.set(`${name}/${item.id}`, item.contextWindow)
      known = { mtime, windows }
      registries.set(file, known)
    }
    return known.windows.get(`${provider}/${model}`)
  } catch {
    return undefined
  }
}

/** The text of a message's content, which is a string or a list of blocks. */
export function piContentText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((block) => {
      const item = piObject(block)
      if (item?.type === "text") return piText(item.text)
      return item?.type === "image" ? "[image]" : ""
    })
    .filter(Boolean)
    .join("\n")
}

const firstLine = (value: string): string => bounded(value.trim().split("\n")[0] ?? "", 120)

function lineCount(value: string): number {
  const trimmed = trimEndCharacters(value, "\n")
  return trimmed === "" ? 0 : trimmed.split("\n").length
}

/** The change an edit or write call made, from its arguments. */
export function piArgumentDiff(name: string, args: PiJson): DiffSummary | undefined {
  const path = piText(args.path) || piText(args.file_path)
  if (!path) return undefined
  if (name === "write" && typeof args.content === "string") return editDiff(path, "", args.content)
  if (name !== "edit") return undefined
  const edits = Array.isArray(args.edits)
    ? args.edits.map(piObject).filter((edit): edit is PiJson => !!edit)
    : [args]
  const before = edits.map((edit) => piText(edit.oldText)).join("\n")
  const after = edits.map((edit) => piText(edit.newText)).join("\n")
  return before === "" && after === "" ? undefined : editDiff(path, before, after)
}

const SUMMARY_FORMATTERS: Record<string, (n: number) => string | undefined> = {
  read: (n) => linesLabel(n),
  grep: (n) => `${n} matches`,
  find: (n) => `${n} files`,
  ls: (n) => `${n} entries`,
  bash: (n) => (n === 0 ? "no output" : linesLabel(n)),
}

export function piResultSummary(
  name: string,
  ok: boolean,
  output: string,
  diff?: DiffSummary,
): string | undefined {
  if (!ok) {
    const code = output.match(/exited with code (\d+)/i)?.[1]
    return code ? `exit ${code}` : firstLine(output) || undefined
  }
  if (diff) return `+${diff.added} -${diff.removed}`
  const n = lineCount(output)
  const format = ownValue(SUMMARY_FORMATTERS, name)
  return format ? format(n) : n > 1 ? linesLabel(n) : undefined
}
