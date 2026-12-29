// The lines a reviewer records (`qualitylayer verdict`), one per call, and how an item is named. The
// latest line of an item stands.

import { ownValue } from "./own-value.ts"
import type { EvidenceMode } from "./review/screen-evidence.ts"
import { acceptanceVerdicts, passedRun, readVerdicts } from "./verdicts-read.ts"

export { acceptanceVerdicts, passedRun, readVerdicts }

/** What a judge says of one item. `user` is a point only the person can confirm. */
export const VERDICT_WORDS = ["pass", "fail", "missing", "user", "note"] as const
export type VerdictWord = (typeof VERDICT_WORDS)[number]

export type VerdictEntry = {
  at: number
  /**
   * `acceptance:A1` and `review` make a round complete on a points Plan; `scenario:2`, `done:8`,
   * `dod:T3` and `check` are accepted, and required on a flat Plan.
   */
  item: string
  verdict: VerdictWord
  text: string
  /** A file under evidence/, from the task folder. */
  evidence?: string
  /** The run of the acceptance test this verdict judged, and how that run happened. */
  run?: string
  mode?: EvidenceMode
  /** The parallel judge share that recorded this verdict, when a round is split into shares. */
  share?: number
}

const KINDS: Record<string, RegExp> = {
  scenario: /^\d+$/,
  done: /^\d+$/,
  dod: /^[Tt]\d+$/,
  acceptance: /^[Aa]\d+$/,
}

/**
 * The one name of an item, whatever its spelling: `scenario 2`, `scenario:2` and `Scenario-2` are
 * `scenario:2`; `dod t3` is `dod:T3`. Null when it is no item of a judge's record.
 */
export function itemId(raw: string): string | null {
  const text = raw.trim()
  if (/^(?:review|check)$/i.test(text)) return text.toLowerCase()
  const parts = /^([A-Za-z]+)[\s:_-]+([A-Za-z\d]+)$/.exec(text)
  const kind = parts?.[1]?.toLowerCase()
  const subject = parts?.[2]
  if (kind === undefined || subject === undefined) return null
  const rule = ownValue(KINDS, kind)
  if (rule === undefined || !rule.test(subject)) return null
  return `${kind}:${kind === "dod" || kind === "acceptance" ? subject.toUpperCase() : subject.toLowerCase()}`
}

/**
 * The card a `review` line names when it opens with it: `[MISSING] review: T3 the help text omits
 * the flag` is T3's. Null for a line that names none.
 */
export function reviewCard(text: string): string | null {
  const found = /^\s*([Tt]\d+)\b/.exec(text)
  return found?.[1] === undefined ? null : found[1].toUpperCase()
}
