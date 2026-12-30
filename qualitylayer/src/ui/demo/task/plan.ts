// The demo's content for the Plan of the task ("Usage-based billing"): the short agreement QualityLayer and the agent
// work from (`01-plan.md`), what the person decided, and what each moment of the Plan asks. The person reads the drawn
// page (`pages/usage-billing`); this file says the same in half a page. The person's comment asks for a cap on the
// extra: the Plan changes once, before the approval, and every later moment keeps it.

import type { TaskDetail } from "../../api.ts"
import { liveReportOf, signalsOf, todoOf } from "../live-rows.ts"
import { agreementText } from "../step-text.ts"
import type { Area } from "./area.ts"
import { answeredThrough, LIMIT_QUESTION, questionOf } from "./batch.ts"
import { TASK_FILES } from "./documents.ts"
import type { Moment } from "./moments.ts"
import { donePoints } from "./story-data.ts"
import { hasCap } from "./told.ts"

/** The sentence the person's comment is on, and what the agent adds after it once it folds the comment in. */
export const ALERT_SENTENCE =
  "Customers see their use against a limit they set, and at the limit the API keeps answering."
const CAP_SENTENCE = "The extra ends at 50 % above the limit; after that the API answers 429."

const REVIEWS = `**Second opinion · Codex, GPT-6.3 Astra** · REVISE: 9 items · 7 taken, 1 kept, 1 asked of you.
- Two regions can write the same window · Taken: the window key includes the region.
- A plan change mid-window prices the whole window at the new tier · Taken: the window splits at the change.
- The gateway reads the plan on every request · Kept: it is cached for 60 seconds, and the benchmark covers it.
- A late event could change an invoice already sent · Taken: it becomes a correction line on the next invoice.
- A Kafka outage loses events while the gateway waits · Taken: events go to an on-disk buffer and are sent later.
- The backfill can count a request twice · Taken: replayed events keep their request id.
- Support could switch a billing mode · Taken: only Finance can, and every switch is audited.
- Seat invoices have no regression proof · Taken: they are compared byte for byte with last month's.
- A customer over the limit has no agreed outcome · Asked of you: you chose to keep serving.`

/** The Plan before the person asked for a cap, and with it. */
export const planText = (withCap: boolean): string =>
  agreementText({
    title: "Usage-based billing",
    type: "feature",
    summary: `Every billable request is counted once and lands on the monthly invoice. Finance moves one account at a time from seats to usage, and customers on seats notice nothing. ${ALERT_SENTENCE}${withCap ? ` ${CAP_SENTENCE}` : ""}`,
    done: donePoints(withCap).map((point) => `${point}.`),
    out: ["Usage in the customer's own currency", "Alerts by text message"],
    decisions: [
      "The gateway counts each request by its own number, so a retry is never counted twice.",
      "A total closes every five minutes and is written once. A late event becomes a correction line on the next invoice.",
      "Usage lines leave through the outbox seat invoices already use, so nothing is charged twice.",
      "The gateway remembers each account's plan for 60 seconds: a lookup for each request would cost more than counting it.",
    ],
    decided: [
      [
        "Existing seat customers: move them, or keep them on seats?",
        "Keep them on seats until Finance moves them",
      ],
      [
        "Bill usage from the first request, or after a free allowance?",
        "A free allowance per plan",
      ],
      [
        "Late events older than seven days: rebill, or correct the next invoice?",
        "Correct the next invoice",
      ],
      ["Usage in the customer's own currency: now, or a later task?", "A later task"],
      [
        "Count a request at the gateway, or from the access logs?",
        "At the gateway, keyed by request id",
      ],
      [
        "Close a usage window on the clock, or when its events stop?",
        "Every five minutes; late events correct the next invoice",
      ],
      ["Ninety days of past use: rebuild them in this task, or later?", "In this task"],
      ["What happens when a customer reaches their limit?", LIMIT_QUESTION.choices[0]?.label ?? ""],
    ],
    reviews: REVIEWS,
    boundary: "gateway requests and the Finance-only billing-mode switch.",
    checks: ["npm run typecheck", "npm run lint", "npm test", "npm run build"],
  })

/** The Plan as it reads now. */
const billingPlan = (): string => planText(hasCap())

/** How many of the eight questions are answered at a moment that asks some of them. */
const ANSWERED: Partial<Record<Moment, number>> = { "plan-decide": 7 }
const ASKS: ReadonlySet<Moment> = new Set([
  "plan-reading",
  "plan-q",
  "plan-outside",
  "plan-choices",
])

/** The agent's own list while it writes the agreement and draws the page. */
const drawing = (now: number): TaskDetail["live"] =>
  liveReportOf(
    signalsOf("claude-code", now, {
      tool: { at: now - 2_000, words: "Editing artifacts/page-plan.html" },
      todo: todoOf(
        [
          "Write down what you decided",
          "Say what done means in six sentences",
          "Draw the page",
          "Look at it once in both themes",
        ],
        2,
        now,
      ),
    }),
  )

/** What the agent says while it plans, one line for each thing it turned to. */
const SAID: Partial<Record<Moment, string[]>> = {
  "plan-reading": [
    "I read how the gateway counts a request today.",
    "Two helpers read the ledger and the invoices meanwhile. I look for the place where a late event could be counted twice.",
  ],
  "plan-work": [
    "Your answers are written down. Now I say in six sentences what done means.",
    "I draw the page you approve: the bill before and after, and the request that goes over the limit.",
  ],
}

const saidAt = (moment: Moment): Pick<TaskDetail, "taskProgress"> => {
  const lines = SAID[moment]
  if (lines === undefined) return {}
  const now = Date.now()
  return {
    taskProgress: {
      lines: lines.map((line, at) => ({ line, at: now - (lines.length - at) * 90_000 })),
    },
  }
}

export const plan: Area = {
  documents: {
    get [TASK_FILES.plan]() {
      return billingPlan()
    },
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (ASKS.has(moment)) return { ...task, ...saidAt(moment) }
    return {
      ...task,
      ...saidAt(moment),
      answeredQuestions: answeredThrough(ANSWERED[moment] ?? LIMIT_QUESTION.number),
      ...(moment === "plan-decide" ? { question: questionOf(LIMIT_QUESTION, Date.now()) } : {}),
      ...(moment === "plan-work" ? { live: drawing(Date.now()) } : {}),
      ...(moment === "plan-changed"
        ? {
            events: [
              ...task.events,
              {
                event: "plan_amended",
                by: "agent",
                changed: [TASK_FILES.plan],
                note: "The extra now ends at 50 % above the limit: without an end, one runaway script could cost a customer a year's budget.",
                ts: Date.now() - 11 * 60_000,
              },
            ],
          }
        : {}),
    }
  },
}
