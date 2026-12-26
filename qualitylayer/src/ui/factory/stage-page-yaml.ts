// Writes a stage's own settings (its page, its memory) in factory.yaml, in the lines the author wrote.
import { escapeRegExp, indentOf, isBlankOrComment } from "./yaml-lines.ts"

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
  if (!standing) return line.replace("{", () => `{ ${key}: ${value},`)
  const [whole, before] = standing
  return `${line.slice(0, standing.index)}${before}${value}${line.slice(standing.index + whole.length)}`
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
