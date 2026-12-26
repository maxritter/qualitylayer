// A person's own change to one text of a page, written into its source. What the page sends is untrusted:
// words, line breaks and which of the text's own inner elements stand where. Those keep the tags they have
// in the source; no markup is ever taken from the page.

import { flatText, pageUnits, UNIT_TEXT_MAX, type UnitSource } from "./page-units.ts"
import { isPageStyle, type PageStyle, type SourceRange, withStyle } from "./source-style.ts"

/** Words, a new line break, or an inner element by its number, with what it holds now. */
export type InlineRun = string | { line: true } | { part: number; runs?: InlineRun[] }

export type TextChange = {
  kind: "text"
  unit: string
  /** The words that stood there when the person began: another text there now is not theirs to replace. */
  was: string
  runs: InlineRun[]
}
export type StyleChange = {
  kind: "style"
  unit: string
  was: string
  property: PageStyle
  value: string
}

const MOVED = "This text changed since you opened it. Look at the page as it is now."
const NOT_WHOLE = "Keep the pictures and buttons inside this text, or change it in the source."
const RUNS_MAX = 2000
const DEPTH_MAX = 12

const escapeText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

function runOf(value: unknown, depth: number, budget: { left: number }): InlineRun {
  budget.left -= 1
  if (budget.left < 0 || depth > DEPTH_MAX) throw Error("This change is too long. Use the source.")
  if (typeof value === "string") return value.replaceAll("\0", "")
  const run = (value ?? {}) as Record<string, unknown>
  if (run.line === true) return { line: true }
  if (typeof run.part !== "number" || !Number.isInteger(run.part) || run.part < 0)
    throw Error("Change the words, then save again.")
  return run.runs === undefined
    ? { part: run.part }
    : { part: run.part, runs: listOf(run.runs, depth + 1, budget) }
}

function listOf(value: unknown, depth: number, budget: { left: number }): InlineRun[] {
  if (!Array.isArray(value)) throw Error("Change the words, then save again.")
  return value.map((each) => runOf(each, depth, budget))
}

/** What the page says a text holds now, or an error for anything that is not one. */
export const inlineRuns = (value: unknown): InlineRun[] => listOf(value, 0, { left: RUNS_MAX })

const wordsOf = (runs: readonly InlineRun[]): string =>
  runs
    .map((run) => {
      if (typeof run === "string") return run
      return "part" in run ? wordsOf(run.runs ?? []) : " "
    })
    .join("")

class Writer {
  private readonly used = new Set<number>()
  private readonly texts: UnitSource["texts"]

  constructor(
    private readonly html: string,
    private readonly source: UnitSource,
  ) {
    this.texts = [...source.texts]
  }

  write(runs: readonly InlineRun[]): string {
    return runs.map((run) => this.run(run)).join("")
  }

  /** Every picture, button or drawing of the text is still in it. */
  keptFixed = () => this.source.parts.every((part, at) => !part.fixed || this.used.has(at))

  private run(run: InlineRun): string {
    if (typeof run === "string") return this.text(run)
    if (!("part" in run)) return "<br>"
    const part = this.source.parts[run.part]
    if (!part || this.used.has(run.part)) throw Error("Change the words, then save again.")
    this.used.add(run.part)
    if (part.inner === null) return this.slice(part.range)
    const { startOffset, endOffset } = part.inner
    const open = this.html.slice(part.range.startOffset, startOffset)
    return open + this.write(run.runs ?? []) + this.html.slice(endOffset, part.range.endOffset)
  }

  private text(words: string): string {
    const at = this.texts.findIndex((each) => each.value === words)
    return at < 0 ? escapeText(words) : (this.texts.splice(at, 1)[0]?.raw ?? "")
  }

  private slice = ({ startOffset, endOffset }: SourceRange) =>
    this.html.slice(startOffset, endOffset)
}

function unitAt(html: string, id: string, was: string): UnitSource {
  const found = pageUnits(html).find(({ unit }) => unit.id === id)
  if (!found || found.unit.text !== flatText(was)) throw Error(MOVED)
  return found
}

export function changePageText(html: string, change: Omit<TextChange, "kind">): string {
  const source = unitAt(html, change.unit, change.was)
  const words = wordsOf(change.runs)
  if (words.length > UNIT_TEXT_MAX) throw Error("This text is too long to change here.")
  const hasFixed = source.parts.some((part) => part.fixed)
  if (words.trim() === "" && !hasFixed) throw Error("A text needs words. Remove it in the source.")
  const writer = new Writer(html, source)
  const written = writer.write(change.runs)
  if (!writer.keptFixed()) throw Error(NOT_WHOLE)
  return html.slice(0, source.inner.startOffset) + written + html.slice(source.inner.endOffset)
}

export function changePageStyle(html: string, change: Omit<StyleChange, "kind">): string {
  if (!isPageStyle(change.property, change.value))
    throw Error("Choose left, center or right, or a space from 0 to 200 px.")
  return withStyle(html, unitAt(html, change.unit, change.was).tag, change.property, change.value)
}
