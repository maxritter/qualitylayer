// The six results of the usage-billing story at each moment: the one place that says what is proven, read by
// the rows under the page, the facts line, the checks' list, Verify's file and the pull request.

import type { ProofRow } from "../../../core/stop/types.ts"
import { ACCEPTANCE_OUTPUT } from "../pictures.ts"
import { type RecordedScreen, screenFile } from "../recorded-screens.ts"
import { type DemoPoint, proofRow } from "../stops.ts"
import type { Moment } from "./moments.ts"
import { donePoints } from "./story-data.ts"
import { hasCap } from "./told.ts"

const output = (name: keyof typeof ACCEPTANCE_OUTPUT) => ({
  file: `records/${ACCEPTANCE_OUTPUT[name]}`,
  kind: "output" as const,
})
const picture = (name: RecordedScreen) => ({ file: screenFile(name), kind: "picture" as const })

type Shown = Pick<DemoPoint, "command" | "evidence">

/** What shows each result: a command QualityLayer ran for it, or the two screens the result page has too. */
const shown = (capped: boolean): Shown[] => [
  {
    command: "npm run replay -- --request req_8f2a --times 5 --stop kafka:2",
    evidence: [output("retry")],
  },
  { command: "npm run compare -- --days 90 --against invoices", evidence: [output("replay")] },
  {
    command: "npm run invoices:diff -- --mode seats --against 2026-10",
    evidence: [output("seats")],
  },
  {
    command: "npm run bench -- gateway --rps 2000 --minutes 10",
    evidence: [output("overhead")],
  },
  {
    command: "npm run e2e -- limit --limit 150000",
    evidence: [output(capped ? "cap" : "limit")],
  },
  { evidence: [picture("account-built"), picture("account-support")] },
]

const pointsOf = (capped: boolean): DemoPoint[] =>
  donePoints(capped).map((title, at) => ({ n: at + 1, title, ...(shown(capped)[at] as Shown) }))

/** The result whose second email came late: the reviewer found it, and looks at the fix. */
const LATE_EMAIL = 5
/** Why the same result stays open at `verify-left`. */
const NOT_SEEN = "both emails were sent, but the test mailbox was down, so nobody saw them arrive"

/** The results nothing shows yet: while the checks run, while the reviewer reads, and while it looks at a fix. */
const OPEN: Partial<Record<Moment, readonly number[]>> = {
  "verify-running": [2, 3, 4, 5],
  "verify-checking": [4, 5],
  "verify-red": [4, 5],
  "verify-fixing": [LATE_EMAIL],
  "verify-rechecking": [LATE_EMAIL],
}

/** Until the reviewer has spoken, a result rests on the command or the pictures that show it. */
const NOT_READ: ReadonlySet<Moment> = new Set(["verify-running", "verify-checking", "verify-red"])

/** The rows as they stand at a moment of Verify and after it. */
export const billingRows = (at: Moment): ProofRow[] =>
  pointsOf(hasCap()).map((point) => {
    if (at === "verify-left" && point.n === LATE_EMAIL)
      return proofRow(point, "not-shown", { left: NOT_SEEN })
    const open = OPEN[at]?.includes(point.n) === true
    return proofRow(point, open ? "checking" : "proven", { reviewed: !NOT_READ.has(at) })
  })
