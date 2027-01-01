// What one line of a reviewer's answer says: it rules on a point, names a bug, notes something, says that
// there is no bug, or nothing QualityLayer can sort.

import type { VerdictWord } from "../verdicts.ts"
import { after, behindDash, DASHES, startsWithOne, withoutEnd } from "./answer-words.ts"

export type Ruling = Extract<VerdictWord, "pass" | "fail" | "user">

export type Line =
  | { kind: "point"; n: number; verdict: Ruling | "unseen"; text: string }
  /** `none`: it found no bug, with what it says beside that. */
  | { kind: "bug" | "note" | "unknown" | "none"; text: string }
  /** Words that say nothing by themselves. */
  | { kind: "label"; text: "" }

/** The worst first: a point that is ruled on twice has the worse word. Of two forms the longer first. */
export const VERDICTS: readonly (readonly [Ruling | "unseen", readonly string[]])[] = [
  ["fail", ["failed", "fails", "fail", "not met", "not passed"]],
  ["user", ["person", "user"]],
  [
    "unseen",
    [
      ...["checked", "verified", "tested", "looked at", "reached", "run"].map(
        (did) => `not ${did}`,
      ),
      ...["unchecked", "untested", "skipped"],
    ],
  ],
  ["pass", ["passed", "passes", "pass"]],
]
const NO_BUG = new Set(["no bug", "no bugs", "no bug found", "no bugs found", "pass", "passed"])
const LABELS = new Set(["points", "bugs", "notes"])
const NO_MORE = new Set(
  ["other", "more", "further"].flatMap((word) =>
    ["bug", "bugs", "bug found", "bugs found"].map((what) => `no ${word} ${what}`),
  ),
)

/** The number a line opens with and what follows it: `2 `, `2. `, `point #2 - `; null without one. */
function numbered(line: string): { n: number; rest: string } | null {
  const named = after(line, "point")
  const from = named !== null && named !== named.trimStart() ? named.trimStart() : line
  const text = from.startsWith("#") ? from.slice(1) : from
  const number = /^\d{1,3}/.exec(text)?.[0]
  if (number === undefined) return null
  const tail = text.slice(number.length)
  const told = tail.trimStart()
  if (startsWithOne(told, ".):")) return { n: Number(number), rest: told.slice(1).trimStart() }
  return told === tail ? null : { n: Number(number), rest: behindDash(tail) ?? told }
}

/** Behind the verdict: nothing, or a mark and then the words. "pass with one problem" is no pass. */
function reason(rest: string): string | null {
  const told = rest.trimStart()
  if (["", ".", "!"].includes(told)) return ""
  return startsWithOne(told, ":(") ? told.slice(1).trimStart() : behindDash(rest)
}

/** What the reviewer says behind one of `forms`; null where the line opens with none of them. */
function ruledBy(forms: readonly string[], line: string): string | null {
  for (const form of forms) {
    const rest = after(line, form)
    const why = rest === null ? null : reason(rest)
    if (why !== null) return why.replace(/^[\s—]+/, "").replace(/\)$/, "")
  }
  return null
}

/** What a line rules on a point; null when it rules on none. */
function ruling(line: string, known: ReadonlySet<number>): Line | null {
  const point = numbered(line)
  if (point === null) return null
  for (const [verdict, forms] of VERDICTS) {
    const text = ruledBy(forms, point.rest)
    if (text === null) continue
    if (known.has(point.n)) return { kind: "point", n: point.n, verdict, text }
    // Nobody asked about this one: what fails there counts all the same.
    return { kind: verdict === "fail" ? "bug" : "note", text: line }
  }
  return null
}

/** What stands behind `bug` or `note`, after a colon or a space; null for any other line. */
function told(line: string, words: readonly string[]): string | null {
  for (const word of words) {
    const rest = after(line, word)
    if (rest === null) continue
    const text = rest.trimStart()
    const said = text.startsWith(":") ? text.slice(1).trimStart() : ""
    if (said !== "") return said
    if (text !== "" && text !== rest) return text
  }
  return null
}

/** The end of a sentence, or the start of the next one: what follows `none` does not take it back. */
const NEXT_SENTENCE = /^(?:$|[.!;:(]|\s+(?:[(–—-]|\p{Lu}))/u

/** What stands beside `bugs: none` or `Bug - none`; null for a line that does not say so by itself. */
function noneNamed(line: string): string | null {
  const rest = after(line, "bugs") ?? after(line, "bug")
  if (rest === null) return null
  const text = rest.trimStart()
  const beside = after(startsWithOne(text, `:${DASHES}`) ? text.slice(1).trimStart() : text, "none")
  return beside !== null && NEXT_SENTENCE.test(beside) ? beside.replace(/^[\s.!;:–—-]+/, "") : null
}

/** A line that says nothing by itself: the head of a list, or that there is nothing more. */
function isLabel(words: string): boolean {
  const label = words.endsWith(":") ? words.slice(0, -1).trimEnd() : words
  return NO_MORE.has(words) || LABELS.has(label)
}

export function readLine(line: string, known: ReadonlySet<number>): Line {
  const words = withoutEnd(line).toLowerCase()
  const none = NO_BUG.has(words) ? "" : noneNamed(line)
  if (none !== null) return { kind: "none", text: none }
  if (isLabel(words)) return { kind: "label", text: "" }
  const bug = told(line, ["bug"])
  if (bug !== null) return { kind: "bug", text: bug }
  const note = told(line, ["notes", "note"])
  if (note !== null) return { kind: "note", text: note }
  return ruling(line, known) ?? { kind: "unknown", text: line }
}
