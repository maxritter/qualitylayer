// What Verify runs as rows: the project's checks, the scans and whoever reads the change. Free of
// imports from the server, so the App's browser bundle reads it as it is.

import type { VerifyLaneId } from "../flow.ts"

export type LaneState = "waiting" | "running" | "done" | "fail" | "you" | "skipped"

export type LaneRow = {
  id: VerifyLaneId
  /** Who runs it: "Codex · GPT-6.1 Sol", "QualityLayer". */
  who: string
  state: LaneState
  /** When a reviewer answered. */
  ended?: number
  /** What it found, in a few words; empty while it has not run. */
  result: string
  /** What was due here and did not run ("2 scans not run: not installed"): it never reads as passed. */
  notRun?: string
  /** What a reviewer wants changed and nobody has settled yet, in its words. */
  found?: string[]
}

/** "1 check", "3 checks". */
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`

/** Who read the change where helpers are set to this session: nobody fresh. */
export const BUILT_HERE = "the session that built it"

const STATE_WORDS = new Set([
  "done",
  "running",
  "waiting",
  "failed",
  "skipped",
  "not run",
  "needs you",
])

/** Until version 17: a result kept by 16.0 opens with its state, which the row's mark says already. */
export function withoutStateWord(result: string): string {
  return result
    .split("·")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !STATE_WORDS.has(part.toLowerCase()))
    .join(" · ")
}
