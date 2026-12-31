// Reads the numbered findings of a review file, with the working agent's answer to each.

import { findingAnswerLine } from "../docs/record-lines.ts"
import { backingLine, verdictLine } from "../review/line-readers.ts"
import { clipText, plainText } from "./items-helpers.ts"

/**
 * One finding of the other agent's review, with the working agent's own answer under it, when it
 * has one. `ask`: the agent could not settle it and asks the person; `answer` is its question.
 */
export type Finding = {
  what: string
  detail: string
  panel?: { backing: "all" | "split" | "one"; who: string }
  stance?: "taken" | "kept" | "ask"
  answer?: string
}

/** The heading of a review's closing section: `*Not checked:*`, `**Not checked:**` or `*Not checked*`. */
const NOT_CHECKED_LINE = /^\s*(\*{1,2})Not checked:?\1/i

/** A link as its words: its address alone can be longer than what a line shows. */
const withoutAddresses = (text: string): string => text.replace(/\[([^[\]]+)\]\([^()\s]+\)/g, "$1")

function parseFindingBlock(lines: string[]): Finding {
  const [title, ...details] = lines
  const asked = title === undefined ? [] : [title]
  let answer: { stance?: "taken" | "kept" | "ask"; text: string } | undefined
  let panel: Finding["panel"]
  for (const line of details) {
    const backed = backingLine(line)
    if (backed !== null) {
      panel = {
        backing: (backed[1] ?? "").toLowerCase() as "all" | "split" | "one",
        who: (backed[2] ?? "").trim(),
      }
      continue
    }
    const said = findingAnswerLine(line)
    if (said !== null) answer = { ...said, text: plainText(said.text) }
    else asked.push(line)
  }
  const joined = plainText(withoutAddresses(asked.join(" ")))
  const first = joined.split(/(?<=[.!?])\s/)[0] ?? joined
  return {
    what: clipText(first, 200),
    detail: clipText(joined.slice(first.length).trim(), 360),
    ...(panel !== undefined ? { panel } : {}),
    ...(answer !== undefined && answer.text !== ""
      ? { answer: answer.text, ...(answer.stance !== undefined ? { stance: answer.stance } : {}) }
      : {}),
  }
}

/** What the reader holds while it walks a review file's lines. */
type Reading = {
  /** The lines of each finding so far. */
  blocks: string[][]
  /** Whether the lines that follow still belong to the last finding. */
  open: boolean
  /** Whether the lines stand under an "Answers" heading of their own. */
  answers: boolean
  /** The next finding an unnumbered answer may belong to. */
  cursor: number
  answered: Set<number>
}

type ReviewLine = {
  raw: string
  number?: string
  /** The line without its number or bullet. */
  body: string
  /** The line as an `Answer: …` line; under an "Answers" heading that word may be missing. */
  answer: string
  /** Whether it says how the agent settled a finding. */
  settles: boolean
}

function readLine(raw: string, answers: boolean): ReviewLine {
  const lead = /^\s*(\d+)[.)](?=\s)/.exec(raw)
  const body = lead ? raw.slice(lead[0].length).trimStart() : raw.replace(/^\s*[-+*]\s+/, "")
  const answer = answers && !/^\s*Answer\b/i.test(body) ? `Answer: ${body}` : body
  const settles = Boolean(findingAnswerLine(answer)?.stance)
  return { raw, ...(lead ? { number: lead[1] } : {}), body, answer, settles }
}

/** Puts an answer that stands apart from its finding under it: by its number, else in order. */
function placeAnswer(reading: Reading, line: ReviewLine): void {
  while (reading.answered.has(reading.cursor)) reading.cursor++
  const index = line.number !== undefined ? Number(line.number) - 1 : reading.cursor
  const block = reading.blocks[index]
  if (!block) return
  block.push(line.answer)
  reading.answered.add(index)
}

/** A finding's own line: its numbered start, a line under it, or the closing section that ends it. */
function addFindingLine(reading: Reading, line: ReviewLine): void {
  if (line.number !== undefined) {
    reading.blocks.push([line.body])
    reading.open = true
  } else if (NOT_CHECKED_LINE.test(line.raw)) reading.open = false
  else if (reading.open) {
    if (line.settles) reading.answered.add(reading.blocks.length - 1)
    reading.blocks.at(-1)?.push(line.raw)
  }
}

const ANSWERS = /^#{1,6}\s+(?:(?:planner\s+)?answers|responses)\s*:?$/i

/**
 * The lines of a review that asks for changes and numbers none of them, with a number where each
 * point starts: every bullet under the verdict, or the verdict itself with all that follows. Null for
 * any other review.
 */
function numberedReview(lines: readonly string[]): string[] | null {
  const at = lines.findIndex((line) => /^(?:REVISE|BLOCK)$/.test(verdictLine(line)?.[1] ?? ""))
  if (at < 0) return null
  const answers = lines.findIndex((line, i) => i > at && ANSWERS.test(line.trim()))
  const end = answers < 0 ? lines.length : answers
  const bullet = (line: string) => /^[-*•]\s+/.test(line) && findingAnswerLine(line) === null
  const listed = lines.slice(at, end).some(bullet)
  let n = 0
  return lines.map((line, i) => {
    if (i < at || i >= end) return line
    if (listed) return bullet(line) ? `${++n}. ${line.replace(/^[-*•]\s+/, "")}` : line
    return i === at ? `1. ${line}` : line.replace(/^\s*#{1,6}\s+/, "")
  })
}

/**
 * The numbered findings of a review file, each with the `Answer: Taken · …`, `Answer: Kept · …` or
 * `Answer: Ask · <the question>` line the working agent wrote under it. The header line and the
 * verdict line are not findings, unless the review asks for changes and numbers none.
 */
export function reviewFindings(markdown: string): Finding[] {
  const lines = markdown.split(/\r?\n/)
  const found = findingsAmong(lines)
  const numbered = found.length === 0 ? numberedReview(lines) : null
  return numbered === null ? found : findingsAmong(numbered)
}

function findingsAmong(lines: readonly string[]): Finding[] {
  const reading: Reading = {
    blocks: [],
    open: false,
    answers: false,
    cursor: 0,
    answered: new Set(),
  }
  for (const raw of lines) {
    if (/^\s*#{1,6}\s/.test(raw)) {
      reading.answers = ANSWERS.test(raw.trim())
      reading.open = false
      continue
    }
    const line = readLine(raw, reading.answers)
    if (reading.answers || (line.number !== undefined && line.settles)) {
      if (line.settles) placeAnswer(reading, line)
      reading.open = false
    } else addFindingLine(reading, line)
  }
  return reading.blocks.map(parseFindingBlock)
}
