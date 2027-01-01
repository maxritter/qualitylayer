// The seven results of the payments story at each moment: the one place that says what is proven, read by
// the rows under the page, the facts line, the checks' list, Verify's file and the pull request.

import type { ProofRow } from "../../../core/stop/types.ts"
import { ACCEPTANCE_OUTPUT } from "../pictures.ts"
import { type RecordedScreen, screenFile } from "../recorded-screens.ts"
import { type DemoPoint, proofRow } from "../stops.ts"
import type { Moment } from "./moments.ts"
import { donePoints } from "./story-data.ts"
import { hasWaitLimit } from "./told.ts"

const output = (name: keyof typeof ACCEPTANCE_OUTPUT) => ({
  file: `records/${ACCEPTANCE_OUTPUT[name]}`,
  kind: "output" as const,
})
const picture = (name: RecordedScreen) => ({ file: screenFile(name), kind: "picture" as const })

type Shown = Pick<DemoPoint, "command" | "evidence">

/** What shows each result: a command QualityLayer ran for it, or a screen the result page has too. */
const shown = (waitLimit: boolean): Shown[] => [
  { command: "npm run replay -- --month 2026-11", evidence: [output("replay")] },
  { command: "npm run break -- crash --times 500", evidence: [output("crash")] },
  { command: "npm run break -- early-message --times 500", evidence: [output("message")] },
  { command: "npm run break -- two-tabs --times 200", evidence: [output("tabs")] },
  {
    command: `npm run break -- bank-down --hours ${waitLimit ? 3 : 1}`,
    evidence: [output(waitLimit ? "bankDownLimited" : "bankDown"), picture("pending-built")],
  },
  {
    command: "npm run bench -- checkout --rps 400 --minutes 10",
    evidence: [output("checkout")],
  },
  { evidence: [picture("order-built")] },
]

const pointsOf = (waitLimit: boolean): DemoPoint[] =>
  donePoints(waitLimit).map((title, at) => ({
    n: at + 1,
    title,
    ...(shown(waitLimit)[at] as Shown),
  }))

/** The reviewer found that two workers could ask about one payment at once and both charge again: it looks at the fix. */
const TWO_WORKERS = 2
/** The person asked for the email about a cancelled order at once. */
const BANK_DOWN = 5
/** Why the same result stays open at `verify-left`. */
const NOT_SEEN =
  "the orders were cancelled in time, but the test mailbox was down, so nobody saw the emails arrive"

/** The results nothing shows yet: while the checks run, while the reviewer reads, and while it looks at a fix. */
const OPEN: Partial<Record<Moment, readonly number[]>> = {
  "verify-running": [2, 3, 4, 5, 6],
  "verify-checking": [5, 6],
  "verify-red": [5, 6],
  "verify-fixing": [TWO_WORKERS],
  "verify-rechecking": [BANK_DOWN],
}

/** Until the reviewer has spoken, a result rests on the command or the pictures that show it. */
const NOT_READ: ReadonlySet<Moment> = new Set(["verify-running", "verify-checking", "verify-red"])

/** The rows as they stand at a moment of Verify and after it. */
export const paymentRows = (at: Moment): ProofRow[] =>
  pointsOf(hasWaitLimit()).map((point) => {
    if (at === "verify-left" && point.n === BANK_DOWN)
      return proofRow(point, "not-shown", { left: NOT_SEEN })
    const open = OPEN[at]?.includes(point.n) === true
    return proofRow(point, open ? "checking" : "proven", { reviewed: !NOT_READ.has(at) })
  })
