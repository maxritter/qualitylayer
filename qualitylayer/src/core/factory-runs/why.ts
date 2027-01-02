// The sentence that says why a stage's work went back or stopped: the person's words, the finding's
// title, or what the failed check printed. Never the engine's own "Routed via suite.failed".
// Browser-safe: the App and `factory runs` say the same.

import type { ComponentCheckRecord, StageAttemptRecord } from "../../factory-contracts.ts"

export type Reason = {
  why: string
  /** Where it was found, `src/export.ts:12`; absent when no place is known. */
  at?: string
  /** How many further findings there were. */
  more?: number
}

const LIMIT = 160
const SEVERITY: Readonly<Record<string, number>> = { critical: 0, high: 1, medium: 2, low: 3 }

function cut(text: string): string {
  if (text.length <= LIMIT) return text
  const start = text.slice(0, LIMIT)
  const word = start.lastIndexOf(" ")
  return `${(word > 0 ? start.slice(0, word) : start).trimEnd()}…`
}

/** The first sentence, without Markdown's emphasis. */
export function title(text: string): string {
  const plain = text.replaceAll("**", "").trim().split("\n")[0] ?? ""
  return cut(plain.split(/(?<=[.!?])\s+(?=[A-Z`"'])/)[0] ?? plain)
}

/** A reviewer's "bugs: none" is filed as a finding now and then; it is no reason to go back. */
const isFinding = ({ message }: { message: string }): boolean =>
  !/^\W*(bugs: none|review scope limited)/i.test(message)

function fromFindings(records: readonly ComponentCheckRecord[]): Reason | null {
  const found = records.flatMap((record) => record.findings).filter(isFinding)
  const rank = (each: (typeof found)[number]) =>
    (each.file ? 0 : 10) + (SEVERITY[each.severity ?? ""] ?? 4)
  const first = found.toSorted((a, b) => rank(a) - rank(b))[0]
  if (!first) return null
  const at = first.file ? `${first.file}${first.startLine ? `:${first.startLine}` : ""}` : undefined
  return {
    why: title(first.message),
    ...(at ? { at } : {}),
    ...(found.length > 1 ? { more: found.length - 1 } : {}),
  }
}

const DIAGNOSTIC = /^\s*(?:\S.*?\s)?([\w./-]+\.\w+:\d+)(?::\d+)?(?:\s*[|:]|\s)\s*(\S.*)$/
const FAILED_COUNT = /\b(\d+) (?:tests? )?failed\b/i
const FAIL_LINE = /^\s*(?:FAIL(?:ED)?\b|✗|✖|not ok\b|error[: ])/i

/** What a failed command printed, as one sentence: failed tests, the first line with a place, or the
 * first line that says it failed. */
function fromOutput(output: string): Reason | null {
  const lines = output.split("\n").filter((line) => line.trim())
  const place = lines.map((line) => DIAGNOSTIC.exec(line)).find((match) => match !== null)
  const failed = lines.map((line) => FAILED_COUNT.exec(line)).find((match) => match !== null)
  const at = place?.[1]
  if (failed && failed[1] !== "0") {
    const count = Number(failed[1])
    return { why: `${count} ${count === 1 ? "test" : "tests"} failed`, ...(at ? { at } : {}) }
  }
  if (place) return { why: title(place[2] ?? ""), at: place[1] ?? "" }
  const said = lines.findIndex((line) => FAIL_LINE.test(line))
  if (said < 0) return null
  const line = lines[said] ?? ""
  // A bare "FAIL name" is followed by what went wrong.
  const next = line.trim().split(/\s+/).length <= 2 ? lines[said + 1] : undefined
  return { why: cut([line, next].filter(Boolean).join(": ").replace(/\s+/g, " ").trim()) }
}

function fromCheck(record: ComponentCheckRecord): Reason {
  const exit = /: exit \d+$/.test(record.summary)
  const said = exit || !record.summary.trim() ? fromOutput(record.reason ?? "") : null
  if (said) return said
  const summary = record.summary.split("\n")[0]?.replace(/\s+/g, " ").trim()
  return { why: cut(summary ? `${record.stepId}: ${summary}` : `${record.stepId} failed`) }
}

function fromRecords(attempt: StageAttemptRecord): Reason | null {
  const failed = (attempt.checkRecords ?? []).filter((record) => record.outcome === "failed")
  const fact = attempt.transitionTaken?.fact
  const point = fact?.startsWith("reviews") ? "review" : fact?.startsWith("suite") ? "suite" : null
  const own = failed.filter((record) => point === null || record.point === point)
  const records = own.length > 0 ? own : failed
  const finding = fromFindings(records)
  if (finding) return finding
  // Reviews that found nothing real say nothing; the attempt's own error does.
  const check = records.find((record) => record.point !== "review")
  return check ? fromCheck(check) : null
}

/** Why this attempt sent its work back or stopped; null where its records say nothing. */
export function reasonOf(attempt: StageAttemptRecord): Reason | null {
  const asked = attempt.gates.find((gate) => gate.state === "changes-requested")
  if (asked) return { why: asked.remark ? title(asked.remark) : "The person asked for changes" }
  const found = fromRecords(attempt)
  if (found) return found
  const said = attempt.error ?? attempt.reason
  return said ? { why: title(said) } : null
}
