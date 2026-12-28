// The usage-billing story (docs/artifacts/demo-story.md) as data: the results the Plan promises, its four
// steps and what the build settled on its own. Every page, list, record and conversation of the demo task
// reads these, so all of them say the same at every moment.

import { promisedLabel, withoutPromise } from "../../../core/docs/proof-kind.ts"

export type StoryPoint = {
  n: number
  /** The result in the person's words: the row under the drawn page. */
  text: string
  /** The Plan's sentence on how it is proven; it opens with the kind of proof. */
  how: string
  /** The step table's one row in `01-plan.md`. */
  step: { action: string; expected: string }
}

/** What Northwind Traders may use in a month, and where the cap the person asks for ends the extra. */
export const LIMIT = { requests: "150,000", used: "121,604", share: "81 %", cap: "225,000" }

/** The fifth result before and after the person asks for a cap: the Plan changes with the answer. */
const AT_THE_LIMIT = {
  serving: {
    text: "Past the limit the API keeps answering, and the customer got both emails",
    how: "By a test: an account goes past its limit; its requests are answered, and the emails at 80 % and 100 % arrive once each.",
    step: {
      action: `Send ${LIMIT.requests} requests for one account, then one more`,
      expected: "the extra request is answered and billed; one email at 80 %, one at 100 %",
    },
  },
  capped: {
    text: `At ${LIMIT.cap} requests the API answers 429, and the customer got both emails`,
    how: "By a test: an account runs into its cap; the next request is refused, and the emails at 80 % and 100 % arrive once each.",
    step: {
      action: `Send ${LIMIT.cap} requests for one account, then one more`,
      expected: "the last one is refused with 429; one email at 80 %, one at 100 %",
    },
  },
}

const point = (
  n: number,
  text: string,
  how: string,
  action: string,
  expected: string,
): StoryPoint => ({ n, text, how, step: { action, expected } })

/** The six results, in the words of the approved example. */
export const donePoints = (capped: boolean): StoryPoint[] => [
  point(
    1,
    "The same request sent five times is billed once",
    "By a test: a retry carries the same number, so it is counted once, also while the message queue is down.",
    "Send request req_8f2a five times, twice of them while Kafka is stopped",
    "one entry in the ledger and one request on the invoice",
  ),
  point(
    2,
    "Ninety days of logs give invoices within 0.1 % of the real ones",
    "By a test on real logs: August to October are counted again from the access logs and compared with what was invoiced.",
    "Count ninety days of access logs again and compare every invoice",
    "no invoice is off by more than 0.1 %",
  ),
  point(
    3,
    "A seat invoice is the same, byte for byte",
    "By a test: last month's seat invoices are built again and compared with the ones that were sent.",
    "Build last month's seat invoices again and compare them with the sent ones",
    "no difference in any file",
  ),
  point(
    4,
    "Counting adds less than 2 ms to a request",
    "By a load test: the slowest one in a hundred requests, at 2,000 requests a second.",
    "Run the gateway at 2,000 requests a second for ten minutes",
    "counting adds less than 2 ms to the slowest one in a hundred",
  ),
  { n: 5, ...(capped ? AT_THE_LIMIT.capped : AT_THE_LIMIT.serving) },
  point(
    6,
    "Finance can switch an account, and support staff can’t",
    "By screenshots of both: the switch as Finance sees it, and greyed out for support.",
    "Open the account page as support, then as Finance, and switch the account",
    "support cannot switch; Finance can, and the audit log shows who did it and why",
  ),
]

/** The results as approved: with the cap. */
export const DONE_MEANS: StoryPoint[] = donePoints(true)

/** How a result is proven, in a word or two and in a sentence, as the App reads it from the Plan. */
export const proofWordsOf = ({ how }: StoryPoint) => ({
  label: promisedLabel(how),
  how: withoutPromise(how),
})

export type StoryStep = {
  n: number
  title: string
  words: string
  tasks: string[]
  dependsOn?: number[]
  dependsReason?: string
  /** The results this step makes true. */
  points: number[]
}

/** The Plan's four steps, each of which can go live on its own. */
export const SLICES: StoryStep[] = [
  {
    n: 1,
    title: "Count every request once",
    words:
      "The gateway counts each request by its own number, so a retry is counted once. Every five minutes the counts become one total for each account. It runs silently beside today’s billing.",
    tasks: [
      "Count a request at the gateway",
      "Add up usage every five minutes",
      "Keep each total in the ledger",
      "Count a retry once",
      "Drop a repeated request number",
      "Write each total only once",
      "Keep counting while the message queue is down",
      "Remember each account’s plan for a minute",
      "Measure what counting costs a request",
    ],
    points: [1, 4],
  },
  {
    n: 2,
    title: "Compare with ninety days of real invoices",
    words:
      "August to October are counted again from the access logs and compared with the invoices that were sent.",
    tasks: [
      "Read ninety days of access logs",
      "Count them the way the gateway does",
      "Report every invoice that is off",
    ],
    dependsOn: [1],
    dependsReason: "counts the logs with the same rules",
    points: [2],
  },
  {
    n: 3,
    title: "Show usage to Finance and customers",
    words:
      "Customers see their use against a limit they set and get an email at 80 % and at 100 %. Finance sees which requests stand behind each line of an invoice.",
    tasks: [
      "Give the pages each account’s use and limit",
      "Save a limit on the Plan and limits page",
      "Apply a saved limit within five minutes",
      "Send the emails at 80 % and 100 %",
      "Show the notice on the page",
      "Handle requests past the limit",
      "Link each invoice line to its requests",
      "Show the requests behind a line",
    ],
    dependsOn: [1],
    dependsReason: "shows the totals the first step keeps",
    points: [5],
  },
  {
    n: 4,
    title: "Switch on, account by account",
    words:
      "Finance compares both invoices and switches one account from the first of the next month. Seat invoices stay as they are. The last task tidies up the whole change.",
    tasks: [
      "Price usage by tier",
      "Send usage lines with the invoice",
      "Split the invoice when a plan changes in mid-month",
      "Compare seat invoices byte for byte",
      "Keep seat accounts off the new path",
      "Switch an account at the next month",
      "Show both invoices before the switch",
      "Write down who switched and why",
      "Tidy up the whole change",
    ],
    dependsOn: [2, 3],
    dependsReason: "switches only what was compared and can be seen",
    points: [3, 6],
  },
]

/** A step's tasks with their numbers, which run through the whole build: `T14`. */
export const tasksOf = (step: StoryStep): { id: string; title: string }[] => {
  const before = SLICES.filter((each) => each.n < step.n).reduce((n, s) => n + s.tasks.length, 0)
  return step.tasks.map((title, at) => ({ id: `T${before + at + 1}`, title }))
}

export const TASK_COUNT = SLICES.reduce((n, step) => n + step.tasks.length, 0)

/** How far a build is: the tasks done in each step, and the task its builder is on. */
export type BuildPoint = {
  done: readonly number[]
  step: number
  task: string
  /** Its place among the tasks of its step. */
  at: number
  /** What the builder does right now, in the words of its last line. */
  line: string
  /** Minutes since the build began. */
  minutes: number
}

/** The build a few minutes after the approval, and with two of its four steps done. */
export const BUILDS = {
  first: {
    done: [2, 0, 0, 0],
    step: 1,
    task: "T3",
    at: 3,
    line: "keeping each total in the ledger",
    minutes: 6,
  },
  third: {
    done: [9, 3, 1, 0],
    step: 3,
    task: "T14",
    at: 2,
    line: "saving a limit on the Plan and limits page",
    minutes: 40,
  },
} as const satisfies Record<string, BuildPoint>

/** Since when the step in work is worked on: less than the first build has run. */
export const STEP_MINUTES = 5

export const doneOf = (build: BuildPoint, step: StoryStep): number => build.done[step.n - 1] ?? 0

/**
 * What the build settled; the first three stand on the result page too. `plan`: it changed the Plan, on
 * the agents' own word or with the person's; the others stay in the agents' file.
 */
export const BUILD_DECISIONS: { step: number; what: string; plan?: "amended" | "agreed" }[] = [
  { step: 3, what: "A new limit counts from the next five-minute total" },
  { step: 1, what: "During an outage the gateway keeps its counts on disk for up to an hour" },
  { step: 4, what: "Each invoice line is rounded to the cent, as seat invoices are" },
  {
    step: 1,
    what: "The region is part of a total’s key, so two regions never share one",
    plan: "amended",
  },
  {
    step: 2,
    what: "The logs are read day by day, so the warehouse stays quick for others",
    plan: "agreed",
  },
]
