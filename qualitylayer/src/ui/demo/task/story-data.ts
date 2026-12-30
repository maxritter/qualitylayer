// The usage-billing story (docs/artifacts/demo-story.md) as data: the results the Plan promises, what the agent says
// while it builds and how far the code is. Every page, list, record and conversation of the demo task reads these, so
// all of them say the same at every moment.

/** What Northwind Traders may use in a month, and where the cap the person asks for ends the extra. */
export const LIMIT = { requests: "150,000", used: "121,604", share: "81 %", cap: "225,000" }

/** Why the change was made, in one sentence. */
export const DEMO_WHY =
  "API customers pay for what they use, while seat customers keep the invoices they know."

/** The six results, in the words of the approved example. The fifth changes when the person asks for a cap. */
export const donePoints = (capped: boolean): string[] => [
  "The same request sent five times is billed once",
  "Ninety days of logs give invoices within 0.1 % of the real ones",
  "A seat invoice is the same, byte for byte",
  "Counting adds less than 2 ms to a request",
  capped
    ? `At ${LIMIT.cap} requests the API answers 429, and the customer got both emails`
    : "Past the limit the API keeps answering, and the customer got both emails",
  "Finance can switch an account, and support staff can’t",
]

/** How far a build is: the minutes since it began, the files written and tasks ticked by now, and what the agent said last. */
export type BuildPoint = {
  minutes: number
  files: number
  ticked: number
  said: readonly string[]
}

/** The build a few minutes after the approval, and with about half of it done. */
export const BUILDS = {
  first: {
    minutes: 6,
    files: 4,
    ticked: 1,
    said: [
      "The gateway answers from three routes. One middleware behind them can count every request.",
      "Its test sends a request five times and expects one entry. It fails, as it should for now.",
    ],
  },
  third: {
    minutes: 40,
    files: 27,
    ticked: 7,
    said: [
      "The comparison with October is within the 0.1 % you agreed: one invoice was off by a cent.",
      "The limits page reads the account's use from the ledger, so it shows what the invoice will say.",
      "The test for a saved limit fails as expected. Now the route that saves it.",
    ],
  },
} as const satisfies Record<string, BuildPoint>

/** What it said while it built the rest. */
export const SAID_LAST = [
  "Both invoices stand side by side before the switch, and the audit log keeps who made it and why.",
  "All 398 seat invoices of October come out the same, byte for byte.",
]
