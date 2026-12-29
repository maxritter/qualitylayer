// Shared page-state types and low-level Markdown formatting primitives for task documents.

import type { Marker } from "../docs/markers.ts"
import type { Limit } from "../limits-text.ts"
import type { PassJudgedOn } from "../proof-words.ts"
import type { Walkthrough } from "../review/walkthrough.ts"
import type { StopFacts } from "../stop/types.ts"
import { escapeMark } from "../text-boundaries.ts"
import type { StepRecords } from "./records.ts"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** When something was decided, as a person reads it: `4 Oct, 10:40`, in this machine's time. */
export function when(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A cell of a Markdown table: one line, its pipes escaped. */
const cell = (text: string) => escapeMark(text.replace(/[\r\n\t]+/g, " "), "|").trim()

/** A table row; an empty cell is one space wide. */
const row = (cells: string[]) => `|${cells.map((c) => (c === "" ? " " : ` ${c} `)).join("|")}|`

export const markdownTable = (head: string[], rows: string[][]): string =>
  [
    row(head),
    `|${head.map(() => "---").join("|")}|`,
    ...rows.map((cells) => row(cells.map(cell))),
  ].join("\n")

export type Answered = { kind: string; at: number; note?: string }

/** One question's evidence, as the step's agents file lists it. */
export type EvidenceRow = {
  n: number
  question: string
  /** The choice the person took, so its sources read first. */
  chosen: string
  rows: { choice: string | null; items: { label: string; href?: string }[] }[]
}

export type DonePoint = { n: number; outcome: string; how: string }

/** One slice as the Plan and the Implement page list it. */
export type SliceRow = {
  n: number
  title: string
  /** What works afterwards, in the Plan's words: the slice's first sentence. */
  plain: string
  tasks: number
  checked: number
  /** Where it stands in the build: done, task 4 of 7, waits for …, next, after 3. */
  now: string
}

export type ProofRow = {
  n: number
  outcome: string
  proof: string
  picture: { file: string; caption: string } | null
  status: "passed" | "failed" | "missing" | "yours to confirm" | "confirmed by you" | "checking"
}

/** A line of the last judgement's review the build session has to answer, with its answer. */
export type Finding = { text: string; answer?: Answered }

/** What the last judgement left failing: one point, scenario or task and what it says. */
export type FixNeed = { kind: string; subject: string; text: string }

/** A task's Plan review as its document names it: who read it, how it ended, what it found. */
export type PlanReviewState = {
  /** "Second opinion · Codex, GPT-6.1 Sol", or "Plan review · Sonnet 5.6 (no second vendor installed)". */
  label: string
  state: "running" | "done" | "failed" | "timed_out"
  /** When it failed: why, in plain words. The page says so on this line (D19). */
  reason?: string
  /** What did not run, when not the Plan's review: "The second opinion on the change". */
  subject?: string
  /** `APPROVE`, `REVISE: 2 items` or `BLOCK: …`, once it answered. */
  verdict: string | null
  /** A panel while it runs: the round it is in (1 reads the Plan, 2 answers the others' findings). */
  round?: 1 | 2
  findings: {
    what: string
    /** A panel's backing of the finding, as its review file says it (`all` and "Codex, Grok, Pi"). */
    panel?: { backing: "all" | "split" | "one"; who: string }
    stance?: "taken" | "kept" | "ask"
    answer?: string
  }[]
}

/** What the fresh checks of a task's Plan artifacts found: all their findings, and how many the planner took or kept. */
export type DesignReviewState = { findings: number; fixed: number; kept: number }

/** What the fallbacks are drawn from, read once per refresh (state.ts). */
export type PageState = {
  title: string
  checkedWithoutJudge?: boolean
  done: DonePoint[]
  /** The person's answer to Done means as a whole, once given. */
  doneAnswer?: Answered
  decided: { n: number; what: string; answer: string }[]
  /** The evidence behind the Plan's answered questions (its agents' file only). */
  evidence?: EvidenceRow[]
  /** Each artifact the Plan names, by name: its title and purpose, or null when it is not drawn. */
  artifacts: Record<
    string,
    { title: string; purpose: string; picture?: { file: string; state: string } } | null
  >
  /** The person's call on each engineering decision, by its `ql:decide` id. */
  decides: Record<string, Answered | undefined>
  /**
   * The decisions that are a Your call (`late: true`), by id; the others are documented decisions
   * that wait for no one. Absent when the state is built without the Plan: then every decision is asked.
   */
  yourCalls?: string[]
  slices: SliceRow[]
  /** The Plan's approval: waiting, approved or changes asked, and when. */
  approval: { state: "waiting" | "approved" | "changes"; at?: number }
  /**
   * The amendments the build recorded, each once with the slice it was made in (null: the Plan's);
   * `replaced` holds the earlier ones the amendment stands for.
   */
  decisions: { slice: number | null; text: string; replaced?: string[] }[]
  /** The review lines of the last judgement, with the build session's answer to each. */
  findings: Finding[]
  /** What the last judgement left failing; absent before the first judgement. */
  fixNeeds?: FixNeed[]
  proof: ProofRow[]
  /** The passes were given on earlier code or an earlier Plan than the change as it is now. */
  passedOn?: PassJudgedOn
  /** The checking agents' passes: the security review. */
  checks: { label: string; result: string }[]
  /** A task's Plan: its review, once one started. */
  planReview?: PlanReviewState
  /** A task's Plan: the design review of its artifacts, once a report stands. */
  designReview?: DesignReviewState
  /** A task's Plan: every answer the Plan rests on (its questions and the Your calls), with its kind. */
  byYou?: { step: string; what: string; answer: string }[]
  /** A task's Implement and Verify documents: the lanes, the checks, the summaries. */
  records?: StepRecords
  /** A task the person reviews: its change top to bottom, which Verify's generated sections write. */
  walkthrough?: Walkthrough
  /** The facts line over the proof while the person reviews (core/stop/proof.ts). */
  facts?: StopFacts
  /** What the drawn result page says, in its own words; absent without one, empty once approved without. */
  resultStory?: string
  /** The limits the build and its reviews recorded (`qualitylayer limit add`). */
  limits?: Limit[]
  ship: { branch: string | null; shipped: boolean; pr: number | null; approvedAt?: number }
}

/**
 * One `ql:` section's writer: its text from the state, or null to leave the marker as it is. `doc` is the
 * file it stands in, from the task folder.
 */
export type SectionWriter = (
  state: PageState,
  marker: Pick<Marker, "name" | "args">,
  doc: string,
) => string | null

/** The writers of one document's `ql:` sections, by marker name. */
export type SectionWriters = Record<string, SectionWriter>
