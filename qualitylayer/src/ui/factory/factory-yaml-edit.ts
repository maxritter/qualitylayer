// Edits of one value in a factory's raw YAML that keep its comments and formatting.
import { indentOf, isBlankOrComment } from "./yaml-lines.ts"

/** Updates a stage's `memory:` line in raw YAML without stripping comments or unrelated formatting. */
export function updateStageMemoryInYaml(
  yaml: string,
  stageId: string,
  policy: "auto" | "read-only" | "off",
): string {
  return setEntryKey(yaml, { section: "stages", entry: stageId, key: "memory" }, scalar(policy))
}

/** Updates a declared parameter's `default:` value in raw YAML without stripping comments. */
export function updateParameterDefaultInYaml(
  yaml: string,
  paramId: string,
  value: string | boolean | number,
): string {
  return setEntryKey(yaml, { section: "parameters", entry: paramId, key: "default" }, scalar(value))
}

/** Words YAML 1.1 reads as true or false when they stand without quotes. */
const BOOLEAN_WORDS: ReadonlySet<unknown> = new Set(["off", "on", "yes", "no"])

const scalar = (value: string | boolean | number): string =>
  BOOLEAN_WORDS.has(value) ? `"${value}"` : String(value)

/** One key of one entry in a section: `memory` of `plan` under `stages:`. */
type EntryKey = { section: string; entry: string; key: string }

/** Writes `key: value` into the entry: over its line, or as its last one. */
function setEntryKey(yaml: string, target: EntryKey, value: string): string {
  const lines = yaml.split(/\r?\n/)
  const line = entryKeyLine(lines, target)
  if (line === null) return yaml
  const written = `${" ".repeat(line.indent)}${target.key}: ${value}`
  lines.splice(line.at, line.exists ? 1 : 0, written)
  return lines.join("\n")
}

type SourceLine = { at: number; indent: number; text: string }

const contentLines = (lines: readonly string[]): SourceLine[] =>
  lines.flatMap((line, at) =>
    isBlankOrComment(line) ? [] : [{ at, indent: indentOf(line), text: line.trim() }],
  )

const opensEntry = (text: string, entry: string, sectionIndent: number): boolean =>
  sectionIndent !== -1 && text === `${entry}:`

/** Where the entry's key stands, or where its line belongs; null without the entry. */
function entryKeyLine(
  lines: readonly string[],
  { section, entry, key }: EntryKey,
): { at: number; indent: number; exists: boolean } | null {
  let sectionIndent = -1
  let entryIndent = -1
  for (const { at, indent, text } of contentLines(lines)) {
    if (text === `${section}:`) {
      sectionIndent = indent
      continue
    }
    if (indent <= sectionIndent) {
      sectionIndent = -1
      entryIndent = -1
    }
    if (entryIndent === -1) {
      if (opensEntry(text, entry, sectionIndent)) entryIndent = indent
      continue
    }
    if (indent <= entryIndent) return { at, indent: entryIndent + 2, exists: false }
    if (text.startsWith(`${key}:`)) return { at, indent, exists: true }
  }
  return entryIndent === -1 ? null : { at: lines.length, indent: entryIndent + 2, exists: false }
}
