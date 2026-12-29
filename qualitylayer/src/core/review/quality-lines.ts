import { recordLineTail } from "../docs/record-lines.ts"
import type { QualityItem, Severity } from "../polish.ts"
import { trimmedLineTail } from "../text-boundaries.ts"

/** `- [ ] S1 high · …`, and the ways reviewers vary it: `**S1** High`, `S1: critical`, `1. S1 (high)`. */
const FINDING =
  /^(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?[*_`]*(S\d+)[*_`:()\s·–—-]*(critical|high|medium|low)\b[*_`:)\s·]*/i
/** Lines that may name a severity without being a finding: the block's own labels, and what was ruled out. */
const NO_FINDING = /^[\s>*_+-]*(?:result|boundaries|not checked|dropped|no|none|nothing)\b/i
const RATED = /\b(?:critical|high|medium)\b(?!-)/i
/** What stands before a finding's number: a list's or quote's mark, its own number, its box, emphasis. */
const BEFORE_NUMBER = [/^[\s>*_`+|#-]+/, /^\d+[.)]\s+/, /^\[[ xX]\]\s*/, /^[*_`]+/]
const RESULT = "**Result:**"

export function qualityFinding(line: string): QualityItem | null {
  const finding = line.match(FINDING)
  if (finding === null) return null
  const text = recordLineTail(line, finding[0].length, 0, true)
  if (text === null) return null
  return {
    id: (finding[2] ?? "").toUpperCase(),
    severity: (finding[3] ?? "high").toLowerCase() as Severity,
    ticked: finding[1] === "x" || finding[1] === "X",
    text,
  }
}

const namesOne = (line: string): boolean =>
  RATED.test(line) ||
  /^S\d+\b/i.test(BEFORE_NUMBER.reduce((rest, mark) => rest.replace(mark, ""), line))

/**
 * A line that was read as nothing else and still speaks of a finding, or nothing. An indented line
 * under a finding goes on with it.
 */
export function unreadFinding(line: string, underFinding: boolean): string[] {
  const goesOn = underFinding && /^\s{2,}/.test(line)
  return namesOne(line) && !NO_FINDING.test(line) && !goesOn ? [line.trim()] : []
}

export function qualityHeading(line: string): string | undefined {
  return line.startsWith("###") ? trimmedLineTail(line, 3, 1)?.toLowerCase() : undefined
}

export function qualityResult(line: string): string | null {
  return line.startsWith(RESULT) ? trimmedLineTail(line, RESULT.length, 0) : null
}
