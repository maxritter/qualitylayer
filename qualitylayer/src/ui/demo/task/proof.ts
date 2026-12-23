// The six results of the usage-billing story at each moment: the one place that says what is proven, read by
// the rows under the page, the facts line, the checks' list, Verify's files, the code viewer and the pull request.

import type { Checklist, CheckRow } from "../../../core/checklist.ts"
import type { ProofRow, ProofRowState } from "../../../core/stop/types.ts"
import { ACCEPTANCE_OUTPUT } from "../pictures.ts"
import { type RecordedScreen, screenFile } from "../recorded-screens.ts"
import { type DemoPoint, proofRow } from "../stops.ts"
import type { Moment } from "./moments.ts"
import { donePoints, proofWordsOf } from "./story-data.ts"
import { hasCap } from "./told.ts"

const output = (name: keyof typeof ACCEPTANCE_OUTPUT) => ({
  file: `records/${ACCEPTANCE_OUTPUT[name]}`,
  kind: "output" as const,
})
const picture = (name: RecordedScreen) => ({ file: screenFile(name), kind: "picture" as const })

/** What shows each result: the output of its test, or the two screens the result page has too. */
const evidenceOf = (capped: boolean): Record<number, DemoPoint["evidence"]> => ({
  1: [output("retry")],
  2: [output("replay")],
  3: [output("seats")],
  4: [output("overhead")],
  5: [output(capped ? "cap" : "limit")],
  6: [picture("account-built"), picture("account-support")],
})

const pointsOf = (capped: boolean): DemoPoint[] =>
  donePoints(capped).map((point) => ({
    n: point.n,
    title: point.text,
    ...proofWordsOf(point),
    evidence: evidenceOf(capped)[point.n] ?? [],
  }))

/** The result whose second email came late: found in the first round, fixed, and asked about again. */
export const OPEN_POINT = 5
export const OPEN_WORDS = "the email at 100 % arrived twenty minutes late, after the next total"

/** How far the independent review is: the first three are proven, the fourth is measured now. */
const WHILE_CHECKING = 3

const STATE: Partial<Record<Moment, (n: number) => ProofRowState>> = {
  "verify-checking": (n) => (n <= WHILE_CHECKING ? "proven" : "checking"),
  "verify-red": (n) => (n <= WHILE_CHECKING ? "proven" : "checking"),
  "verify-fixing": (n) => (n === OPEN_POINT ? "checking" : "proven"),
  "verify-asked": (n) => (n === OPEN_POINT ? "failed" : "proven"),
  "verify-rechecking": (n) => (n === OPEN_POINT ? "checking" : "proven"),
}

export const billingState = (n: number, moment: Moment): ProofRowState =>
  STATE[moment]?.(n) ?? "proven"

/** The rows as promised, or as they stand at a moment of Verify and after it. */
export const billingRows = (at: Moment | "planned", capped = hasCap()): ProofRow[] =>
  pointsOf(capped).map((point) =>
    proofRow(point, at === "planned" ? "planned" : billingState(point.n, at)),
  )

const CHECK: Partial<Record<ProofRowState, CheckRow["state"]>> = {
  proven: "passed",
  failed: "failed",
}

/** The same results as the server's checklist holds them, for the task's live words. */
export function checklistOf(rows: readonly ProofRow[], over: Partial<Checklist> = {}): Checklist {
  const checks = rows.map(
    (row): CheckRow => ({
      id: `done:${row.point}`,
      label: row.title,
      state: CHECK[row.state] ?? "running",
    }),
  )
  const count = (state: CheckRow["state"]) => checks.filter((row) => row.state === state).length
  return {
    groups: [{ id: "done", title: "Done means", rows: checks }],
    total: checks.length,
    passed: count("passed"),
    failed: count("failed"),
    user: [],
    minutes: { checks: 6, checking: 9 },
    now: [],
    rounds: 0,
    agents: 1,
    stale: [],
    ...over,
  }
}
