// A person's own change to one text of a page, written into its source. What the page sends is untrusted:
// words, line breaks and which of the text's own inner elements stand where. Those keep the tags they have
// in the source; no markup is ever taken from the page.

import { flatText, pageUnits, UNIT_TEXT_MAX, type UnitSource } from "./page-units.ts"
import {
  isPageStyle,
  type PageStyle,
  type SourceRange,
  styleValue,
  withStyle,
} from "./source-style.ts"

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

/** One thing the person changed by hand, as before and after. */
export type PageChange = {
  /** The heading it stands under; empty for one above them all. */
  under: string
  before: string
  after: string
  /** "aligned center", "24 px above": what else changed on it. */
  look?: string
}

const LOOKS: Record<PageStyle, (value: string) => string> = {
  "text-align": (value) => `aligned ${value}`,
  "margin-top": (value) => `${value.replace("px", " px")} of space above`,
}

function lookOf(before: UnitSource, after: UnitSource): string {
  return (Object.keys(LOOKS) as PageStyle[])
    .flatMap((property) => {
      const now = styleValue(after.tag.style, property)
      if (now === styleValue(before.tag.style, property)) return []
      return [now === undefined ? `its own ${property} again` : LOOKS[property](now)]
    })
    .join(", ")
}

function changedPair(before: UnitSource, after: UnitSource): PageChange[] {
  const look = lookOf(before, after)
  if (before.unit.text === after.unit.text && look === "") return []
  const change = { under: before.under, before: before.unit.text, after: after.unit.text }
  return [look === "" ? change : { ...change, look }]
}

const words = ({ unit }: UnitSource) => unit.text

/** One side's words the other does not have, by the shared words they stand after. */
function onlyHere(units: readonly UnitSource[], shared: ReadonlySet<string>) {
  const groups = new Map<string, UnitSource[]>()
  let after = ""
  for (const each of units) {
    if (shared.has(words(each))) after = words(each)
    else groups.set(after, [...(groups.get(after) ?? []), each])
  }
  return groups
}

const paired = (gone: readonly UnitSource[], came: readonly UnitSource[]): PageChange[] =>
  Array.from({ length: Math.max(gone.length, came.length) }, (_, at) => ({
    under: (gone[at] ?? came[at])?.under ?? "",
    before: gone[at]?.unit.text ?? "",
    after: came[at]?.unit.text ?? "",
  }))

/** A page whose elements moved: words that are gone and words that are new, paired where they stand. */
function unlike(before: readonly UnitSource[], after: readonly UnitSource[]): PageChange[] {
  const old = new Set(before.map(words))
  const shared = new Set(after.map(words).filter((text) => old.has(text)))
  const [gone, came] = [onlyHere(before, shared), onlyHere(after, shared)]
  return [...new Set([...gone.keys(), ...came.keys()])].flatMap((at) =>
    paired(gone.get(at) ?? [], came.get(at) ?? []),
  )
}

/** What differs between two versions of a page, text by text. */
export function pageChanges(before: string, after: string): PageChange[] {
  if (before === after) return []
  const [old, now] = [pageUnits(before), pageUnits(after)]
  const alike = old.length === now.length && old.every((u, at) => u.unit.tag === now[at]?.unit.tag)
  if (!alike) return unlike(old, now)
  return old.flatMap((unit, at) => changedPair(unit, now[at] as UnitSource))
}

const LONGEST = 600
const quoted = (text: string) =>
  text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text

function changeLines(change: PageChange, at: number): string {
  const { under, before, after, look } = change
  const place = under === "" ? "Top of the page" : under
  const words =
    before === after
      ? [`   ${quoted(after)}`]
      : [
          ...(before === "" ? [] : [`   Before: ${quoted(before)}`]),
          after === "" ? "   Now removed." : `   After: ${quoted(after)}`,
        ]
  return [`${at + 1}. ${quoted(place)}`, ...words, ...(look ? [`   Now ${look}.`] : [])].join("\n")
}

/**
 * The person's own changes as their agent gets them. At the Plan the page only presents what the document
 * agrees, so the document has to follow; later the words are a note beside the decision.
 */
export function changesMessage(
  changes: readonly PageChange[],
  { file, document }: { file: string; document?: string },
): string {
  const one = changes.length === 1
  const head = `I changed ${one ? "a text" : `${changes.length} texts`} on ${file} myself. The page already shows ${one ? "it" : "them"}; keep my words when you draw it again.`
  const follow =
    document === undefined
      ? ""
      : `\nBring ${document} in line where it says the same or decides it.`
  return `${head}${follow}\n\n${changes.map(changeLines).join("\n")}`
}
