// A reviewer's answer, in plain text: a line per point, then a line per bug or `bugs: none`, as its brief
// asks (review-briefs.ts). Those lines are its verdict, and whatever else it holds is a note beside it. An
// answer without one is not taken: its reviewer hands it in again, or did not run.

import type { VerdictEntry, VerdictWord } from "../verdicts.ts"
import { type Line, type Ruling, readLine, VERDICTS } from "./answer-line.ts"
import { plain } from "./answer-words.ts"

export type Answer = {
  points: { n: number; verdict: Ruling; text: string }[]
  /** What has to change, a severity first where it gave one. */
  bugs: string[]
  notes: string[]
  /** It names a bug, or says that there is none. */
  verdict: boolean
}

/** What a reviewer hears whose answer says neither. */
export const NO_VERDICT =
  "Nothing was recorded: the answer says neither what is wrong nor that nothing is. Hand it in again with a line `bug <file>:<line> <what goes wrong>` for each bug, or with `bugs: none` on a line of its own. If you did not read the change, stop here: the session goes on without you."

/** Every way a text ends a line, so nothing hides behind a rare one. */
const LINE_END = /\r\n|[\n\r\u2028\u2029]/
/** A code fence, or the line under a table's head. */
const FRAME = /^(?:```.*|~~~.*|[-|:\s—]+)$/

/** Whether an indented line goes on with the one above; a pass has said what it says. */
const goesOn = (above: Line | undefined): above is Line & { text: string } =>
  above !== undefined &&
  (above.kind === "point"
    ? above.verdict !== "pass"
    : above.kind === "bug" || above.kind === "note")

function linesOf(text: string, known: ReadonlySet<number>): Line[] {
  const lines: Line[] = []
  let above: { line: Line; indent: number } | undefined
  for (const raw of text.split(LINE_END)) {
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
    notes: [...unseen, ...said("note", "unknown", "none").filter(Boolean)],
    verdict: bugs.length > 0 || said("none").length > 0,
  }
}

/** The answer as the lines the pages, the pull request and `done` read. */
export function entriesOf(answer: Answer, at: number): VerdictEntry[] {
  const line = (item: string, verdict: VerdictWord, text: string) => ({ at, item, verdict, text })
  return [
    ...answer.points.map(({ n, verdict, text }) => line(`done:${n}`, verdict, text)),
    ...answer.bugs.map((text) => line("review", "fail", text)),
    ...answer.notes.map((text) => line("review", "note", text)),
    ...(answer.verdict && answer.bugs.length === 0
      ? [line("review", "pass", "No bug found.")]
      : []),
  ]
}
