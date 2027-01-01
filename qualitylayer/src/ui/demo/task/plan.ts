// The demo's content for the Plan of the task ("No double charges"): the short agreement QualityLayer and the agent
// work from (`01-plan.md`), what the person decided, and what each moment of the Plan asks. The person reads the drawn
// page (`pages/double-charges`); this file says the same in half a page. The person's comment asks for a limit on
// the wait: the Plan changes once, before the approval, and every later moment keeps it.

import type { TaskDetail } from "../../api.ts"
import { liveReportOf, signalsOf, todoOf } from "../live-rows.ts"
import { agreementText } from "../step-text.ts"
import type { Area } from "./area.ts"
import { answeredThrough, LAST_QUESTION, questionOf } from "./batch.ts"
import { TASK_FILES } from "./documents.ts"
import type { Moment } from "./moments.ts"
import { donePoints } from "./story-data.ts"
import { hasWaitLimit } from "./told.ts"

/** The sentence the person's comment is on, and what the agent adds after it once it folds the comment in. */
export const WAIT_SENTENCE =
  "While the bank is down, orders wait as “payment pending” and nobody pays again."
const LIMIT_SENTENCE =
  "After two hours the order is cancelled, nothing is charged and the customer gets an email."

/** The nine points of the second opinion, each with what became of it. */
export const PLAN_POINTS: readonly (readonly [point: string, outcome: string])[] = [
  [
    "A worker can stop right after the charge, before it has written anything down",
    "Taken: the key is saved with the order, and the next worker asks the bank about it.",
  ],
  [
    "The bank's message can arrive before its answer",
    "Taken: both lock the payment's row, and the first one closes it.",
  ],
  ["The bank can send a message twice", "Taken: the second one finds the payment closed."],
  [
    "Two open tabs can pay the same order",
    "Taken: an order can have only one open or paid attempt.",
  ],
  [
    "A customer can cancel while the answer is open",
    "Taken: we ask the bank first and refund what was paid.",
  ],
  [
    "Every charge fails slowly while the bank is down",
    "Taken: after five failures in a row nothing is sent, and the orders wait.",
  ],
  [
    "The rollout has no way back",
    "Taken: it starts with 5 % and stops by itself at the first double charge.",
  ],
  [
    "The key could live in Redis, which is faster",
    "Kept in the orders database: it is saved together with the order, and one more row costs about a millisecond.",
  ],
  [
    "The Plan does not say when we may charge again after silence",
    "Asked of you: only when the bank says that nothing was paid.",
  ],
]

const REVIEWS = [
  "**Second opinion · Codex, GPT-6.3 Astra** · REVISE: 9 items · 7 taken, 1 kept, 1 asked of you.",
  ...PLAN_POINTS.map(([point, outcome]) => `- ${point} · ${outcome}`),
].join("\n")

/** The Plan before the person asked for a wait limit, and with it. */
export const planText = (waitLimit: boolean): string =>
  agreementText({
    title: "No double charges",
    type: "feature",
    summary: `When the bank gives no answer for 10 seconds, today's retry sends a second charge and the bank takes both. In November 412 customers paid twice. After this every payment has a key that is saved first, and without an answer we ask the bank about that key before we charge again. ${WAIT_SENTENCE}${waitLimit ? ` ${LIMIT_SENTENCE}` : ""}`,
    done: donePoints(waitLimit).map((point) => `${point}.`),
    out: [
      "Apple Pay and Google Pay, which use another provider",
      "Refunds for November, which support has already sent",
    ],
    decisions: [
      "The key is saved in the transaction of the order, in `payment_attempts`. An index allows one open or paid attempt for an order.",
      "Without an answer we ask `GET /v2/charges?key=`. Only “nothing was paid” leads to another charge, with the same key.",
      "The bank's answer and its message lock the same row. The first one closes the payment, the second changes nothing.",
      "After five failures in a row nothing is sent. The bank is asked every 15 seconds whether it is back.",
      "New orders move over in steps: 5 %, half after a day, all after three days. The first double charge stops it.",
    ],
    decided: answeredThrough(LAST_QUESTION.number).map(({ question, choice }) => [
      question,
      choice,
    ]),
    reviews: REVIEWS,
    boundary: "payments, and the messages the bank sends to us.",
    checks: ["npm run typecheck", "npm run lint", "npm test", "npm run build"],
  })

/** The Plan as it reads now. */
const paymentsPlan = (): string => planText(hasWaitLimit())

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
          "Say what done means in seven sentences",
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
    "I read what happens today when the bank does not answer.",
    "Two helpers follow the charge and the bank's messages meanwhile. I look for what is left when a worker stops right after the charge.",
  ],
  "plan-work": [
    "Your answers are written down. Now I say in seven sentences what done means.",
    "I draw the page you approve: the silent bank today and after this, and what happens when we crash.",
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
      return paymentsPlan()
    },
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (ASKS.has(moment)) return { ...task, ...saidAt(moment) }
    return {
      ...task,
      ...saidAt(moment),
      answeredQuestions: answeredThrough(ANSWERED[moment] ?? LAST_QUESTION.number),
      ...(moment === "plan-decide" ? { question: questionOf(LAST_QUESTION, Date.now()) } : {}),
      ...(moment === "plan-work" ? { live: drawing(Date.now()) } : {}),
      ...(moment === "plan-changed"
        ? {
            events: [
              ...task.events,
              {
                event: "plan_amended",
                by: "agent",
                changed: [TASK_FILES.plan],
                note: "An order now waits for the bank for two hours at most. Then it is cancelled, nothing is charged and the customer is told.",
                ts: Date.now() - 11 * 60_000,
              },
            ],
          }
        : {}),
    }
  },
}
