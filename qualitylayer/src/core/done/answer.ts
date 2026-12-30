// A reviewer's answer, in plain text: a line per point, then a line per bug or `bugs: none`, as its brief
// asks (review-briefs.ts). Only those lines are read. Whatever else it holds is never guessed at, dropped
// or taken for a pass: the whole answer is then the session's to read.

import type { VerdictEntry, VerdictWord } from "../verdicts.ts"

type Ruling = Extract<VerdictWord, "pass" | "fail" | "user">

export type Answer = {
  points: { n: number; verdict: Ruling; text: string }[]
  /** What has to change, a severity first where it gave one. */
  bugs: string[]
  notes: string[]
  /** Every line was understood, and it says whether there is a bug: only then can it be clean. */
  readable: boolean
}

type Line =
  | { kind: "point"; n: number; verdict: Ruling | "unseen"; text: string }
  | { kind: "bug" | "note" | "unknown"; text: string }
  /** `none`: it found no bug. `label`: words that say nothing by themselves. */
  | { kind: "none" | "label"; text: "" }

/** Behind the verdict: nothing, or a mark and then the words. "pass with one problem" is no pass. */
const THEN = String.raw`(?:\s*[.!]?|\s*[:(]\s*(.*)|\s+[–—-]\s+(.*))$`
/** The worst first: a point that is ruled on twice has the worse word. */
const VERDICTS = [
  ["fail", "fail(?:s|ed)?|not (?:met|passed)"],
  ["user", "person|user"],
  ["unseen", "not (?:checked|verified|tested|looked at|reached|run)|unchecked|untested|skipped"],
  ["pass", "pass(?:es|ed)?"],
] as const
const WORDS = VERDICTS.map(
  ([verdict, forms]) => [verdict, new RegExp(`^(?:${forms})${THEN}`, "i")] as const,
)
const POINT = /^(?:point\s+)?#?(\d{1,3})(?:\s*[.):]\s*|\s+[–—-]\s+|\s+)(.*)$/i
const NONE = /^(?:bugs?\s*[:–—-]?\s*none|no bugs?(?: found)?|pass(?:ed)?)[\s.!]*$/i
const LABEL = /^(?:no (?:other|more|further) bugs?(?: found)?|(?:points|bugs|notes)\s*:?)[\s.!]*$/i
const BUG = /^bug(?:\s*:\s*|\s+)(.+)$/i
const NOTE = /^notes?(?:\s*:\s*|\s+)(.+)$/i
/** A code fence, or the line under a table's head. */
const FRAME = /^(?:```.*|~~~.*|[-|:\s—]+)$/

/** A line without its list mark, table bars and emphasis. */
const plain = (line: string): string =>
  line
    .replace(/^\s*(?:(?:[>*•+-]|#{1,6})\s+)+/, "")
    .replace(/^\s*\|\s*|\s*\|\s*$/g, "")
    .replace(/\s*\|\s*✅\uFE0F?\s*/gu, " pass: ")
    .replace(/\s*\|\s*❌\uFE0F?\s*/gu, " fail: ")
    .replace(/\s*\|\s*/g, " — ")
    .replace(/\*\*|__/g, "")
    .trim()

/** What a line rules on a point; null when it rules on none. */
function ruling(line: string, known: ReadonlySet<number>): Line | null {
  const [, number = "", rest = ""] = POINT.exec(line) ?? []
  const n = Number(number)
  for (const [verdict, form] of WORDS) {
    const found = form.exec(rest)
    if (found === null) continue
    const text = (found[1] ?? found[2] ?? "").replace(/^[\s—]+|\)$/g, "")
    if (known.has(n)) return { kind: "point", n, verdict, text }
    // Nobody asked about this one: what fails there counts all the same.
    return { kind: verdict === "fail" ? "bug" : "note", text: line }
  }
  return null
}

function readLine(line: string, known: ReadonlySet<number>): Line {
  if (NONE.test(line)) return { kind: "none", text: "" }
  if (LABEL.test(line)) return { kind: "label", text: "" }
  const bug = BUG.exec(line)?.[1]
  if (bug !== undefined) return { kind: "bug", text: bug }
  const note = NOTE.exec(line)?.[1]
  if (note !== undefined) return { kind: "note", text: note }
  return ruling(line, known) ?? { kind: "unknown", text: line }
}

/** Whether an indented line goes on with the one above; a pass has said what it says. */
const goesOn = (above: Line | undefined): above is Line & { text: string } =>
  above !== undefined &&
  (above.kind === "point"
    ? above.verdict !== "pass"
    : above.kind === "bug" || above.kind === "note")

function linesOf(text: string, known: ReadonlySet<number>): Line[] {
  const lines: Line[] = []
  let above: { line: Line; indent: number } | undefined
  for (const raw of text.split(/\r?\n/)) {
    const words = plain(raw)
    if (words === "") above = undefined
    if (words === "" || FRAME.test(words)) continue
    const line = readLine(words, known)
    const indent = raw.search(/\S/)
    if (line.kind === "unknown" && above && indent > above.indent && goesOn(above.line)) {
      above.line.text += ` ${words}`
      continue
    }
    lines.push(line)
    above = { line, indent }
  }
  return lines
}

export function readAnswer(text: string, numbers: readonly number[]): Answer {
  const lines = linesOf(text, new Set(numbers))
  const said = (...kinds: Line["kind"][]) =>
    lines.filter(({ kind }) => kinds.includes(kind)).map((line) => line.text)
  const points: Answer["points"] = []
  const unseen: string[] = []
  for (const n of numbers) {
    const own = lines.filter((line) => line.kind === "point").filter((line) => line.n === n)
    const worst = VERDICTS.flatMap(([word]) => own.filter(({ verdict }) => verdict === word))[0]
    if (worst === undefined) continue
    const { verdict, text: why } = worst
    if (verdict !== "unseen") points.push({ n, verdict, text: why })
    else unseen.push(`Point ${n} was not looked at${why === "" ? "" : `: ${why}`}`)
  }
  const bugs = said("bug")
  return {
    points,
    bugs,
    notes: [...unseen, ...said("note", "unknown")],
    readable: said("unknown").length === 0 && (bugs.length > 0 || said("none").length > 0),
  }
}

/** The answer as the lines the pages, the pull request and `done` read. */
export function entriesOf(answer: Answer, at: number): VerdictEntry[] {
  const line = (item: string, verdict: VerdictWord, text: string) => ({ at, item, verdict, text })
  return [
    ...answer.points.map(({ n, verdict, text }) => line(`done:${n}`, verdict, text)),
    ...answer.bugs.map((text) => line("review", "fail", text)),
    ...answer.notes.map((text) => line("review", "note", text)),
    ...(answer.readable && answer.bugs.length === 0
      ? [line("review", "pass", "No bug found.")]
      : []),
  ]
}
