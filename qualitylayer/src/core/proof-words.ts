// How a Verify file says what proved each Done means point. Pure text: the App, the demo and the exports
// use it too.

import type { AcceptanceRow } from "./review/screen-evidence.ts"

export { otherwiseWords, provenOtherwise } from "./proof-kinds.ts"

/** Follows what a picture or a file shows when the code moved since. */
export const TAKEN_BEFORE = ", taken before the last change"
/** One line, and no backtick of its own: it stands between two. */
const oneLine = (command: string) => command.replace(/\s+/g, " ").replaceAll("`", "'").trim()

/** What the line of a proven result ends with, by what proved it. */
export const PROOF_MARKS = {
  command: (command = "") => ` · checked with \`${oneLine(command)}\``,
  reviewer: () => " · passed the independent review",
  person: () => " · confirmed by you",
  picture: () => " · shown in a picture",
} as const

/** What stands over the rows of proof, on the drawn page, in the App and in the exports. */
export const PROOF_HEADING = "How it was proven"

/** One Done means point's result, as the drawn page, the App and the exports say it. */
export const RESULT_WORDS = {
  checking: "Being checked",
  proven: "Proven",
  failed: "Failed",
  "not-run": "Not proven",
  "not-shown": "Not shown",
  yours: "Yours to confirm",
  confirmed: "Confirmed by you",
} as const

/** A picture proved the point, and the code moved since: never a bare “Proven”. */
export const PROVEN_EARLIER = "Proven earlier"

/** How one step was proven, for whoever reads the result; null while nothing proved it. */
export function stepRan({ by, mode, check }: AcceptanceRow): string | null {
  if (by === "person") return "Confirmed by you"
  if (mode !== undefined)
    return mode === "scripted" ? "Run by a script" : "Run by an agent, for real"
  if (check !== undefined) return "Run as a recorded check"
  return by === "review" ? "Tried by the reviewer" : null
}

/** A result somebody or something proved; the others are what is still open. */
export const holds = ({ state }: { state: keyof typeof RESULT_WORDS }): boolean =>
  state === "proven" || state === "confirmed"

/**
 * The judge's passes were given on an earlier commit than the code the person approved: its short
 * id (null when none is recorded), and whether the code moved since or the Plan and its review did.
 */
export type PassJudgedOn = { commit: string | null; code: boolean }
