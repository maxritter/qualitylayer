// The payments story (docs/artifacts/demo-story.md) as data: the results the Plan promises, what the agent says
// while it builds and how far the code is. Every page, list, record and conversation of the demo task reads these, so
// all of them say the same at every moment.

/** Why the change was made, in one sentence. */
export const DEMO_WHY = "A bank that answers too late no longer charges a customer twice."

/** The seven results. The fifth changes when the person asks for a wait limit. */
export const donePoints = (waitLimit: boolean): string[] => [
  "All of November replayed: nobody is charged twice",
  "A worker killed right after the charge never charges again",
  "A bank message that comes early or twice closes a payment once",
  "The same order paid in two tabs is charged once",
  waitLimit
    ? "While the bank is down, orders wait up to two hours, then the customer is told"
    : "While the bank is down, orders wait and nobody pays again",
  "The slowest 5 % of checkouts stay under 700 ms",
  "Support sees every step of a payment",
]

/** How far a build is: the minutes since it began, the files written (generated ones too) and tasks ticked by now, and what the agent said last. */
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
      "The key is saved with the order now, before the bank hears of it.",
      "The test for the retry counts two charges, as it should for now. Next, the retry sends the same key.",
    ],
  },
  third: {
    minutes: 40,
    files: 19,
    ticked: 7,
    said: [
      "With the bank switched off, no charge leaves. The orders wait as payment pending.",
      "The bank's message closes a payment by its key now, even if the answer never came.",
      "The test for the early message fails as expected. Now the lock that fixes it.",
    ],
  },
} as const satisfies Record<string, BuildPoint>

/** What it said while it built the rest. */
export const SAID_LAST = [
  "Support reads all four steps of order 7731, each with its time.",
  "I charged one order twice on purpose, and the rollout stopped by itself.",
]
