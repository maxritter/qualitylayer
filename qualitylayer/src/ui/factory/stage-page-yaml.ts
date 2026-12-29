// Writes a stage's own settings (its page, its memory) in factory.yaml, in the lines the author wrote.
import { escapeRegExp } from "../../core/text-boundaries.ts"
import { indentOf, isBlankOrComment } from "./yaml-lines.ts"

/** Gives a stage its page: a `page:` line in its `x-qualitylayer`. */
export function addStagePageInYaml(yaml: string, stageId: string, page: string): string {
  return setStageKeyInYaml(yaml, stageId, { key: "page", value: page, what: "Name the page" })
}

/** A key of a stage's `x-qualitylayer`, and what the person does by hand where it cannot be written. */
type StageKey = { key: string; value: string; what: string }

/**
 * Writes a key into a stage's `x-qualitylayer`, comments and formatting kept. A factory that extends
 * another one names only what it changes, so its stage may not stand there yet.
 */
export function setStageKeyInYaml(
  yaml: string,
  stageId: string,
  { key, value, what }: StageKey,
): string {
  const lines = yaml.split("\n")
  const blueprint = lines.findIndex((line) => /^blueprint:\s*(?:#.*)?$/.test(line))
  const stages = blueprint === -1 ? -1 : findOrOpen(lines, blueprint, "stages")
  const stage = stages === -1 ? -1 : findOrOpen(lines, stages, stageId)
  // Written on one line, the way there has no line of its own to add to.
  if (stage === -1 || [stages, stage].some((at) => /:\s*[^\s#]/.test(lines[at] ?? "")))
    throw new Error(`${what} in factory.yaml first, on its ${stageId} stage: ${key}: ${value}`)
  const own = childLine(lines, stage, "x-qualitylayer")
  const line = lines[own] ?? ""
  if (own === -1) {
    const pad = " ".repeat(indentOf(lines[stage] ?? "") + 2)
    lines.splice(stage + 1, 0, `${pad}x-qualitylayer: { ${key}: ${value} }`)
  } else if (line.includes("{")) lines[own] = inlineKey(line, key, value)
  else lines.splice(own + 1, 0, `${" ".repeat(indentOf(line) + 2)}${key}: ${value}`)
  return lines.join("\n")
}

const QUOTED = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^']|'')*'`

/** The one-line `{ … }` with the key's value in it: in place of the old one, or as its first. */
export function inlineKey(line: string, key: string, value: string): string {
  const old = `(?:${QUOTED}|\\{[^}]*\\}|[^,{}]*[^,{}\\s])`
  // Quoted text is passed over whole: what looks like the key inside it is not the key.
  const parts = new RegExp(
    `([{,]\\s*["']?${escapeRegExp(key)}["']?:\\s*)${old}|[{,:[]\\s*(?:${QUOTED})`,
    "g",
  )
  const standing = [...line.matchAll(parts)].find(([, before]) => before !== undefined)
  if (!standing) {
    const inside = line.indexOf("{") + 1
    return inside === 0 ? line : `${line.slice(0, inside)} ${key}: ${value},${line.slice(inside)}`
  }
  const [whole, before] = standing
  return `${line.slice(0, standing.index)}${before}${value}${line.slice(standing.index + whole.length)}`
}

/** The value of a key in a one-line `{ … }`, without its quotes and any comment. */
export function inlineValue(line: string, key: string): string | undefined {
  const named = new RegExp(
    `[{,]\\s*["']?${escapeRegExp(key)}["']?:\\s*(${QUOTED}|[^,{}#]*)|[{,:[]\\s*(?:${QUOTED})`,
    "g",
  )
  const text = [...line.matchAll(named)].find(([, value]) => value !== undefined)?.[1]?.trim()
  if (text === undefined) return undefined
  if (text.startsWith('"')) return JSON.parse(text) as string
  return text.startsWith("'") ? text.slice(1, -1).replaceAll("''", "'") : text
}

/** Where a stage's `x-qualitylayer` stands; -1 without it. */
function stageOwnLine(lines: readonly string[], stageId: string): { stage: number; own: number } {
  const blueprint = lines.findIndex((line) => /^blueprint:\s*(?:#.*)?$/.test(line))
  const stages = blueprint === -1 ? -1 : childLine(lines, blueprint, "stages")
  const stage = stages === -1 ? -1 : childLine(lines, stages, stageId)
  return { stage, own: stage === -1 ? -1 : childLine(lines, stage, "x-qualitylayer") }
}

/** The line that holds a stage's key: its own one, or the `{ … }` it stands in; -1 without it. */
function stageKeyLine(lines: readonly string[], stageId: string, key: string): number {
  const { stage, own } = stageOwnLine(lines, stageId)
  const beside = stage === -1 ? -1 : childLine(lines, stage, key)
  if (beside !== -1 || own === -1) return beside
  return (lines[own] ?? "").includes("{") ? own : childLine(lines, own, key)
}

/** The value of a stage's own key, wherever its author put it. */
export function stageKeyInYaml(yaml: string, stageId: string, key: string): string | undefined {
  const lines = yaml.split("\n")
  const line = lines[stageKeyLine(lines, stageId, key)]?.trim()
  if (line === undefined) return undefined
  return inlineValue(line.startsWith(`${key}:`) ? `{ ${line} }` : line, key)
}

/** Takes a key out of a stage; the file it named stays where it is. */
export function dropStageKeyInYaml(yaml: string, stageId: string, key: string): string {
  const lines = yaml.split("\n")
  const at = stageKeyLine(lines, stageId, key)
  const line = lines[at]
  if (line === undefined) return yaml
  if (line.trim().startsWith(`${key}:`)) lines.splice(at, 1)
  else {
    const entry = `["']?${escapeRegExp(key)}["']?:\\s*(?:${QUOTED}|[^,{}]*)`
    lines[at] = line.replace(new RegExp(`${entry},\\s*|,\\s*${entry}(?=\\s*\\})|${entry}`), "")
  }
  return lines.join("\n")
}

/** Names a parameter of the extended factory with a default of its own. */
export function addParameterInYaml(yaml: string, id: string, value: string): string {
  const lines = yaml.split("\n")
  const own = lines.findIndex((line) => /^x-qualitylayer:\s*(?:#.*)?$/.test(line))
  const section = own === -1 ? -1 : findOrOpen(lines, own, "parameters")
  if (section === -1 || /:\s*[^\s#]/.test(lines[section] ?? ""))
    throw new Error(`Name ${id} under x-qualitylayer › parameters in factory.yaml first.`)
  const entry = openChild(lines, section, id)
  lines.splice(entry + 1, 0, `${" ".repeat(indentOf(lines[entry] ?? "") + 2)}default: ${value}`)
  return lines.join("\n")
}

/** The line of `key` directly under line `parent`; -1 when it is not there. */
function childLine(lines: readonly string[], parent: number, key: string): number {
  const named = new RegExp(`^${escapeRegExp(key)}:(?:\\s|$)`)
  const outer = indentOf(lines[parent] ?? "")
  let inner = -1
  for (let at = parent + 1; at < lines.length; at++) {
    const line = lines[at] ?? ""
    if (isBlankOrComment(line)) continue
    const indent = indentOf(line)
    if (indent <= outer) return -1
    if (inner === -1) inner = indent
    if (indent === inner && named.test(line.trim())) return at
  }
  return -1
}

/** Writes `key:` as the last line under line `parent`, indented as what stands there. */
function openChild(lines: string[], parent: number, key: string): number {
  const outer = indentOf(lines[parent] ?? "")
  let inner = -1
  let last = parent
  for (let at = parent + 1; at < lines.length; at++) {
    const indent = indentOf(lines[at] ?? "")
    if (indent === -1) continue
    if (indent <= outer) break
    if (inner === -1) inner = indent
    last = at
  }
  lines.splice(last + 1, 0, `${" ".repeat(inner === -1 ? outer + 2 : inner)}${key}:`)
  return last + 1
}

function findOrOpen(lines: string[], parent: number, key: string): number {
  const found = childLine(lines, parent, key)
  return found === -1 ? openChild(lines, parent, key) : found
}
