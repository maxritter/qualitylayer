// How a Verify file says what proved each Done means step, and how that is read back for the pull
// request. One file writes the words and reads them, so a new kind of proof cannot reach one and miss
// the other. Pure text: the App, the demo and the exports use it too.

import type { AcceptanceRow } from "./review/screen-evidence.ts"

export { otherwiseWords, provenOtherwise } from "./proof-kinds.ts"

const PASSED_IN = "Passed in "
const REVIEWED = "Passed the independent review."
const REVIEWED_ON_EVIDENCE = "Passed the independent review on the evidence it cited."
const CHECKED = "Each step passed a recorded check on this code; no fresh reviewer was due."

/** Whether a line says that every step under it is proven. */
const saysAllProven = (line: string): boolean =>
  line.startsWith(PASSED_IN) || [REVIEWED, REVIEWED_ON_EVIDENCE, CHECKED].includes(line)

const BY_REVIEW = " · passed the independent review"
const BY_PERSON = " · confirmed by you"
const BY_CHECK = " · checked with "
const BY_PICTURE = " · shown in a picture"
/** Follows what a picture or a file shows when the code moved since. */
export const TAKEN_BEFORE = ", taken before the last change"
/** One line, and no backtick of its own: the mark is read back between two. */
const oneLine = (command: string) => command.replace(/\s+/g, " ").replaceAll("`", "'").trim()

/** What the line of a proven result ends with, by what proved it. `readProof` reads it back. */
export const PROOF_MARKS = {
  command: (command = "") => `${BY_CHECK}\`${oneLine(command)}\``,
  reviewer: () => BY_REVIEW,
  person: () => BY_PERSON,
  picture: () => BY_PICTURE,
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

type Marked = { text: string; proven: boolean; check?: string; person?: true }

/** A step's line without its mark, and what the mark said. */
function readMark(line: string): Marked {
  const mark = [BY_REVIEW, BY_PERSON, BY_PICTURE].find((each) => line.endsWith(each))
  if (mark !== undefined) {
    const text = line.slice(0, -mark.length)
    return { text, proven: true, ...(mark === BY_PERSON ? { person: true } : {}) }
  }
  // Said in the pull request too: a current picture needs no word.
  if (line.endsWith(`${BY_PICTURE}${TAKEN_BEFORE}`)) return { text: line, proven: true }
  const at = line.lastIndexOf(`${BY_CHECK}\``)
  if (at === -1 || !line.endsWith("`")) return { text: line, proven: false }
  const check = line.slice(at + BY_CHECK.length + 1, -1)
  return { text: line.slice(0, at), proven: true, check }
}

export type ReadStep = Marked & { before?: string }
export type ReadPoint = { title: string | null; steps: ReadStep[] }

/** A Verify file's Done means as it was written: its points and steps, and which of them are proven. */
export function readProof(section: string): ReadPoint[] {
  const lines = section.split("\n").map((line) => line.trimEnd())
  const all = lines.some(saysAllProven)
  const points: ReadPoint[] = []
  const add = (raw: string) => {
    const step = readMark(raw)
    if (points.length === 0) points.push({ title: null, steps: [] })
    points.at(-1)?.steps.push(all ? { ...step, proven: true } : step)
  }
  for (const line of lines) {
    const title = /^### \d+\. (.+)$/.exec(line)?.[1]
    const own = /^- [A-Z]\d+ · (.+)$/.exec(line)?.[1]
    const flat = /^\d+\. (.+)$/.exec(line)?.[1]
    const before = /^ {2}- (Before the fix: .+)$/.exec(line)?.[1]
    if (title !== undefined) points.push({ title, steps: [] })
    else if (own !== undefined) add(own)
    else if (flat !== undefined) {
      points.push({ title: null, steps: [] })
      add(flat)
    } else if (before !== undefined) {
      const step = points.at(-1)?.steps.at(-1)
      if (step !== undefined) step.before = before
    }
  }
  return points
}

/**
 * The judge's passes were given on an earlier commit than the code the person approved: its short
 * id (null when none is recorded), and whether the code moved since or the Plan and its review did.
 */
export type PassJudgedOn = { commit: string | null; code: boolean }
