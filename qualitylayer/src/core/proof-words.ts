// How a Verify file says what proved each Done means step, and how that is read back for the pull
// request. One file writes the words and reads them, so a new kind of proof cannot reach one and miss
// the other. Pure text: the App, the demo and the exports use it too.

import { stepsProven } from "./proof-kinds.ts"
import type { AcceptanceAsRun, AcceptanceRow } from "./review/screen-evidence.ts"

export { otherwiseWords, provenOtherwise, stepsProven } from "./proof-kinds.ts"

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

/** What stands over the rows of proof, on the drawn page, in the App and in the exports. */
export const PROOF_HEADING = "How it was proven"

/** One Done means point's result, as the drawn page, the App and the exports say it. */
export const RESULT_WORDS = {
  checking: "Being checked",
  proven: "Proven",
  failed: "Failed",
  "not-run": "Not proven",
  yours: "Yours to confirm",
  confirmed: "Confirmed by you",
} as const

/** The steps that ran the other way than the run did: ", A3 in a real agent session"; empty when none. */
function otherWay(acceptance: AcceptanceAsRun): string {
  const others = acceptance.steps.filter(
    (step) => step.mode !== undefined && step.mode !== acceptance.mode,
  )
  if (others.length === 0) return ""
  const kind = acceptance.mode === "scripted" ? "a real agent session" : "a scripted run"
  return `, ${others.map((step) => step.id).join(", ")} in ${kind}`
}

/** What stands where nothing proves every step: how far the review got, or why none was due. */
export function openProofWords(acceptance: AcceptanceAsRun): string {
  if (acceptance.moved === true)
    return "The code or the Plan changed since the recorded checks passed."
  if (acceptance.unjudged !== undefined) {
    const why =
      acceptance.unjudged === "small" ? "the change is small" : "the review is off in Settings"
    return `No fresh reviewer judged these steps: ${why}.`
  }
  const passed = acceptance.steps.filter((step) => step.by !== undefined).length
  return passed === 0
    ? "No run has passed yet."
    : `The independent review passed ${passed} of ${acceptance.steps.length} steps.`
}

/** The line over the steps: what proved them all, or what is still open. */
export function proofLead(acceptance: AcceptanceAsRun): string {
  if (acceptance.mode !== null) {
    const kind = acceptance.mode === "scripted" ? "a scripted run" : "a real agent session"
    return `${PASSED_IN}${kind}${otherWay(acceptance)} (run ${acceptance.run}).`
  }
  if (acceptance.judged === true)
    return acceptance.steps.some((step) => step.by === "review" && step.evidence.length === 0)
      ? REVIEWED
      : REVIEWED_ON_EVIDENCE
  return stepsProven(acceptance, acceptance.steps) ? CHECKED : openProofWords(acceptance)
}

/** What a step's own line adds: the check that proves it, or who passed it where the lead cannot say. */
export function proofMark(acceptance: AcceptanceAsRun, step: AcceptanceRow): string {
  if (step.check !== undefined) return `${BY_CHECK}\`${step.check.command}\``
  if (step.by === "person") return BY_PERSON
  return step.by === "review" && acceptance.judged !== true ? BY_REVIEW : ""
}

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
  if (line.endsWith(BY_REVIEW)) return { text: line.slice(0, -BY_REVIEW.length), proven: true }
  if (line.endsWith(BY_PERSON))
    return { text: line.slice(0, -BY_PERSON.length), proven: true, person: true }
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

const CODE_MOVED = "the code changed since"
const BEFORE_CODE = "passed before the code changed"

/** How the points line ends when the passes were judged on other code than the approved one. */
export function judgedOnWords(judged: PassJudgedOn): string {
  if (judged.commit === null)
    return judged.code ? BEFORE_CODE : "passed before the Plan or its review changed"
  const moved = judged.code ? CODE_MOVED : "the Plan or its review changed since"
  return `passed on commit ${judged.commit}; ${moved}`
}
