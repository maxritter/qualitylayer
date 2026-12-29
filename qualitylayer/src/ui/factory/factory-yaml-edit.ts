// Edits of one value in a factory's raw YAML that keep its comments and formatting.
import type { MemoryStagePolicy } from "../../factory-contracts.ts"
import { addParameterInYaml, inlineKey, inlineValue, setStageKeyInYaml } from "./stage-page-yaml.ts"
import { indentOf, isBlankOrComment } from "./yaml-lines.ts"

/** Sets a stage's memory where it stands, else in its `x-qualitylayer`; comments and formatting stay. */
export function updateStageMemoryInYaml(
  yaml: string,
  stageId: string,
  policy: MemoryStagePolicy,
): string {
  const target = { section: "stages", entry: stageId, key: "memory" }
  const value = typeof policy === "string" ? scalar(policy) : JSON.stringify(policy)
  return entryKeyLine(yaml.split(/\r?\n/), target)?.exists
    ? setEntryKey(yaml, target, value)
    : setStageKeyInYaml(yaml, stageId, { key: "memory", value, what: "Set the memory" })
}

/** Updates a declared parameter's `default:` value in raw YAML without stripping comments. */
export function updateParameterDefaultInYaml(
  yaml: string,
  paramId: string,
  value: string | boolean | number,
): string {
  const target = { section: "parameters", entry: paramId, key: "default" }
  const written = scalar(value)
  const lines = yaml.split(/\r?\n/)
  const stands = oneLineEntry(lines, target) !== undefined || entryKeyLine(lines, target) !== null
  if (stands) return setEntryKey(yaml, target, written)
  if (paramId === RUNS_KEY) return setRunsInYaml(lines, written)
  // A factory that extends another one names only what it changes: the parameter is written with it.
  return /^[ \t]+extends:/m.test(yaml) ? addParameterInYaml(yaml, paramId, written) : yaml
}

/** How the factory runs: a key of the factory itself, shown among its settings. */
export const RUNS_KEY = "runs"

/** Where `key` stands among the factory's own keys, or where a new one goes, and their indentation. */
function factoryKey(lines: readonly string[], key: string) {
  const root = lines.findIndex((line) => /^x-qualitylayer:\s*(?:#.*)?$/.test(line))
  if (root === -1) return null
  const after = lines.slice(root + 1)
  const end = after.findIndex((line) => !isBlankOrComment(line) && indentOf(line) === 0)
  const own = end === -1 ? after : after.slice(0, end)
  const indent = " ".repeat(indentOf(own.find((line) => !isBlankOrComment(line)) ?? "  "))
  const at = (name: string) => own.findIndex((line) => line.startsWith(`${indent}${name}:`))
  const stands = at(key)
  return { exists: stands !== -1, at: root + 1 + (stands === -1 ? at("kind") + 1 : stands), indent }
}

function setRunsInYaml(lines: string[], value: string): string {
  const key = factoryKey(lines, RUNS_KEY)
  if (!key) throw new Error("Set it in the YAML: this factory has no x-qualitylayer block.")
  lines.splice(key.at, key.exists ? 1 : 0, `${key.indent}${RUNS_KEY}: ${value}`)
  return lines.join("\n")
}

/** How the text has the factory run; undefined where it says nothing about it. */
export function runsInYaml(yaml: string): string | undefined {
  const lines = yaml.split(/\r?\n/)
  const key = factoryKey(lines, RUNS_KEY)
  return key?.exists ? inlineValue(`{ ${(lines[key.at] ?? "").trim()} }`, RUNS_KEY) : undefined
}

/** Words YAML reads as true, false or nothing when they stand without quotes. */
const YAML_WORD = /^(?:true|false|null|yes|no|on|off|y|n)$/i
/** Text that means itself without quotes, in a block and between `{ … }`. */
const PLAIN_TEXT = /^[a-z][\w./ -]*$/i
const isPlain = (text: string) =>
  PLAIN_TEXT.test(text) && !text.includes("  ") && !text.endsWith(" ")

const scalar = (value: string | boolean | number): string =>
  typeof value === "string" && (YAML_WORD.test(value) || !isPlain(value))
    ? JSON.stringify(value)
    : String(value)

/** One key of one entry in a section: `memory` of `plan` under `stages:`. */
export type EntryKey = { section: string; entry: string; key: string }

/** Writes `key: value` into the entry: over its line, as its last one, or between its `{ … }`. */
function setEntryKey(yaml: string, target: EntryKey, value: string): string {
  const lines = yaml.split(/\r?\n/)
  const onOneLine = oneLineEntry(lines, target)
  if (onOneLine !== undefined) {
    lines[onOneLine] = inlineKey(lines[onOneLine] ?? "", target.key, value)
    return lines.join("\n")
  }
  const line = entryKeyLine(lines, target)
  if (line === null) return yaml
  const written = `${" ".repeat(line.indent)}${target.key}: ${value}`
  lines.splice(line.at, line.exists ? endOfValue(lines, line) - line.at : 0, written)
  return lines.join("\n")
}

/** The text of one key of an entry, without its quotes; undefined where it does not stand. */
export function valueInYaml(yaml: string, target: EntryKey): string | undefined {
  const lines = yaml.split(/\r?\n/)
  const onOneLine = oneLineEntry(lines, target)
  if (onOneLine !== undefined) return inlineValue(lines[onOneLine] ?? "", target.key)
  const line = entryKeyLine(lines, target)
  return line?.exists ? inlineValue(`{ ${(lines[line.at] ?? "").trim()} }`, target.key) : undefined
}

type SourceLine = { at: number; indent: number; text: string }

const contentLines = (lines: readonly string[]): SourceLine[] =>
  lines.flatMap((line, at) =>
    isBlankOrComment(line) ? [] : [{ at, indent: indentOf(line), text: line.trim() }],
  )

/** The line after a key's value: one written as a block has its lines below, indented further. */
function endOfValue(lines: readonly string[], key: { at: number; indent: number }): number {
  const after = contentLines(lines).filter(({ at }) => at > key.at)
  const next = after.findIndex(({ indent }) => indent <= key.indent)
  const own = next === -1 ? after : after.slice(0, next)
  return (own.at(-1)?.at ?? key.at) + 1
}

/** The line after the entry's last own one: blank lines and comments above `next` belong to `next`. */
function endOfEntry(lines: readonly string[], next: number, entryIndent: number): number {
  let end = next
  while (
    end > 0 &&
    isBlankOrComment(lines[end - 1] ?? "") &&
    indentOf(lines[end - 1] ?? "") <= entryIndent
  )
    end -= 1
  return end
}

/** Where the entry `opens` among the content lines of its section; -1 without it. */
function entryIndex(
  content: readonly SourceLine[],
  section: string,
  opens: (text: string) => boolean,
): number {
  let sectionIndent = -1
  return content.findIndex(({ indent, text }) => {
    if (indent <= sectionIndent) sectionIndent = -1
    if (sectionIndent !== -1) return opens(text)
    if (text === `${section}:`) sectionIndent = indent
    return false
  })
}

/** The line of an entry written whole on it, `scope: { type: boolean }`. */
function oneLineEntry(lines: readonly string[], { section, entry }: EntryKey): number | undefined {
  const content = contentLines(lines)
  const opens = (text: string) => text.startsWith(`${entry}: {`) && text.includes("}")
  return content[entryIndex(content, section, opens)]?.at
}

/** Where the entry's key stands, or where its line belongs; null without the entry. */
function entryKeyLine(
  lines: readonly string[],
  target: EntryKey,
): { at: number; indent: number; exists: boolean } | null {
  const content = contentLines(lines)
  const index = entryIndex(content, target.section, (text) => text === `${target.entry}:`)
  const opening = content[index]
  if (opening === undefined) return null
  const rest = content.slice(index + 1)
  // The first line of what follows the entry, or its own line of that key when it comes before.
  const line = rest.find(
    ({ indent, text }) => indent <= opening.indent || text.startsWith(`${target.key}:`),
  )
  if (line && line.indent > opening.indent)
    return { at: line.at, indent: line.indent, exists: true }
  const at = line ? endOfEntry(lines, line.at, opening.indent) : lines.length
  return { at, indent: opening.indent + 2, exists: false }
}
