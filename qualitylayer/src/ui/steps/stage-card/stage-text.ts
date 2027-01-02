// What a factory's own stage handed on, by what it is: one sentence, a log, data, or a document. Each
// becomes Markdown, so the one reader draws it and a passage of it can be commented on. Pure.

import { terminalText } from "../../reader/terminal-text.ts"

export type StageText = {
  /** `line` is said in larger type, `log` keeps its lines, `data` was JSON. */
  kind: "line" | "log" | "data" | "document"
  markdown: string
  /** The one line that stands for it in a list of steps; empty where none does. */
  gist: string
}

/** Longer than this, one paragraph is read as a document. */
const LINE_MAX = 240
const BLOCK_START = /^(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||`{3}|~{3}|<)/
const STAMP = /^\[?\d{1,4}[-:/.]\d{2}[-:/.T\dZ+]*\]?\s+/
const LEVEL = /^\[?(?:trace|debug|info|warn|warning|error|fatal)\]?[:\s]/i
const PROMPT = /^[$>] /

type Flat = Record<string, string | number | boolean | null>

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isFlat = (value: unknown): value is Flat =>
  isObject(value) && Object.values(value).every((each) => each === null || typeof each !== "object")

const cell = (value: unknown): string =>
  value == null
    ? ""
    : String(value)
        .replace(/[\\|*_`[\]<]/g, "\\$&")
        .replace(/\s+/g, " ")

/** `loadTime` and `load_time` are Load time. */
const heading = (key: string): string => {
  const words = key.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ")
  return cell(words.charAt(0).toUpperCase() + words.slice(1))
}

function table(rows: readonly Flat[]): string {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`
  const numbers = (key: string) => rows.every((row) => typeof row[key] === "number")
  return [
    line(columns.map(heading)),
    line(columns.map((key) => (numbers(key) ? "---:" : "---"))),
    ...rows.map((row) => line(columns.map((key) => cell(row[key])))),
  ].join("\n")
}

/** A list of flat objects, or one of them, as a table; null for anything deeper. */
function tableOf(value: unknown): string | null {
  const rows = Array.isArray(value) ? value : [value]
  const filled = rows.length > 0 && rows.every((row) => isFlat(row) && Object.keys(row).length > 0)
  return filled ? table(rows) : null
}

/** An object of such lists, each under its own name, after what the object says itself. */
function tablesOf(value: Record<string, unknown>): string | null {
  const own = Object.entries(value).filter(([, each]) => each === null || typeof each !== "object")
  const parts = Object.entries(value).filter(
    ([, each]) => each !== null && typeof each === "object",
  )
  const tables = parts.map(([key, each]) => [key, tableOf(each)] as const)
  if (tables.length === 0 || tables.some(([, drawn]) => drawn === null)) return null
  return [
    ...(own.length > 0 ? [table([Object.fromEntries(own) as Flat])] : []),
    ...tables.map(([key, drawn]) => `### ${heading(key)}\n\n${drawn}`),
  ].join("\n\n")
}

function fenced(language: string, text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = "`".repeat(longest + 1)
  return `${fence}${language}\n${text}\n${fence}`
}

/** The text's JSON, also as the only block of its Markdown; undefined when it is none. */
function jsonOf(text: string): object | undefined {
  const inside = /^```(?:json)?\n([\s\S]*)\n```$/.exec(text)?.[1] ?? text
  if (!/^[[{]/.test(inside.trim())) return undefined
  try {
    return JSON.parse(inside) as object
  } catch {
    return undefined
  }
}

const NO_PROSE = /^\s*(?:#|`{3}|~{3}|\||<|[-*+] \[[ xX]\])/
const MARKED = /^\s*(?:[-*+>]|\d+[.)])\s+/

/** What came out as a headline, and all else the stage wrote below it; null where it left no text. */
export function toldResult(output: string): { headline: string; rest: string } | null {
  const text = stageText(output)
  if (text === null) return null
  // The title is the headline itself, or only names the document.
  const body = text.markdown.replace(/^#{1,2} .*\n*/, "")
  const said = body.startsWith(text.gist) ? body.slice(text.gist.length) : body
  return { headline: text.gist, rest: said.trim() }
}

/** The document's title where it says what came out: a name of a few words tells nothing. */
function toldHeading(text: string): string {
  const title = /^\s*#{1,2} +(.+)/.exec(text)?.[1]?.trim() ?? ""
  return title.split(/\s+/).length > 4 ? title : ""
}

/** A document's first sentence, without the mark of its list or quote. */
function firstSentence(text: string): string {
  const lines = text.split("\n")
  const from = lines.findIndex((line) => line.trim() !== "" && !NO_PROSE.test(line))
  if (from === -1) return ""
  const rest = lines.slice(from + 1)
  const end = rest.findIndex(
    (line) => line.trim() === "" || NO_PROSE.test(line) || MARKED.test(line),
  )
  const paragraph = [
    lines[from]?.replace(MARKED, ""),
    ...rest.slice(0, end === -1 ? undefined : end),
  ]
  return (
    paragraph
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .split(/(?<=[.!?])\s/)[0] ?? ""
  )
}

/** What data is about: its lists' names, or how many rows it has. */
const dataGist = (json: object): string =>
  Array.isArray(json)
    ? `${json.length} ${json.length === 1 ? "row" : "rows"}`
    : Object.keys(json).map(heading).join(", ")

const isLogLine = (line: string): boolean =>
  [STAMP, LEVEL, PROMPT].some((mark) => mark.test(line.trim()))

const isLog = (lines: readonly string[]): boolean =>
  lines.length > 1 && lines.filter(isLogLine).length * 2 > lines.length

/** A log's last line without its date and time: it says how it went. */
const lastLine = (lines: readonly string[]): string =>
  (lines.at(-1) ?? "").trim().replace(STAMP, "").replace(STAMP, "")

/** null where the stage left no text. */
export function stageText(output: string): StageText | null {
  // A file of the task brings its own header along, which is for QualityLayer alone.
  const text = terminalText(output)
    .trim()
    .replace(/^---\n(?:.*\n)*?---\s*/, "")
  if (text === "") return null
  const json = jsonOf(text)
  if (json !== undefined) {
    const drawn = tableOf(json) ?? (isObject(json) ? tablesOf(json) : null)
    const markdown = drawn ?? fenced("json", JSON.stringify(json, null, 2))
    return { kind: "data", markdown, gist: dataGist(json) }
  }
  const lines = text.split("\n").filter((line) => line.trim() !== "")
  if (isLog(lines))
    return { kind: "log", markdown: fenced("text", text), gist: cell(lastLine(lines)) }
  const line = lines.length === 1 && text.length <= LINE_MAX && !BLOCK_START.test(text)
  return {
    kind: line ? "line" : "document",
    markdown: text,
    gist: toldHeading(text) || firstSentence(text),
  }
}
