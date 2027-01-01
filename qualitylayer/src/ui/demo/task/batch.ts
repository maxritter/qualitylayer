// The demo's content for the batch area of the task: the Plan's two batches. The first asks 4
// questions about the scope and what done means (`plan-q`); the second asks the 3 choices the code
// leaves open (`plan-choices`), each resting on a finding of a research helper's report. The batch is the
// task's `batch` (the strip) beside its first open question; `advanceBatch` hands the next member to
// the card as the demo takes an answer, and the strip ticks the one answered.

import { NAMES } from "../../../core/docs/names.ts"
import type { Question } from "../../../core/task/question.ts"
import type { BatchMember, BatchStrip } from "../../../interaction/contracts.ts"
import type { TaskDetail } from "../../api.ts"
import type { Area } from "./area.ts"
import type { Moment } from "./moments.ts"

const PLAN_DOC = NAMES.plan
/** The titles of the findings the choices rest on, as the helpers' reports name them. */
export const FINDING_KEY = "The bank takes a key only once and says what became of it"
export const FINDING_ORDER = "An order and its payment share one database"
export const FINDING_RECORDS = "Every payment of November is recorded with the bank's answer time"

type Seed = Omit<Question, "asked" | "agent" | "session">

const about = (section: string) => ({ doc: PLAN_DOC, section })

// What happens to an order while the bank is silent or down, and how the fix goes live: a person's to say.
const SCOPE: Seed[] = [
  {
    id: "q1",
    number: 1,
    grade: 2,
    question: "The bank does not answer. What does the customer see?",
    why: "Today the page says that the payment failed and offers “Try again”. In November 9,406 payments had no answer in time, and 412 customers paid twice.",
    about: about("Done means"),
    // The screen the question is about: the card draws it above the choices.
    artifact: "artifacts/payment-pending.html",
    recommended: 0,
    choices: [
      {
        label: "“We are confirming your payment”, then the result",
        facts: [
          "Nobody is invited to pay again",
          "The result shows by itself, mostly within seconds",
        ],
      },
      {
        label: "“Payment failed”, and a button to try again",
        facts: ["As today", "Wrong whenever the bank has taken the money"],
      },
      {
        label: "“Thank you”, and an email if it failed",
        facts: ["The customer never waits", "Some hear later that they have not bought anything"],
      },
    ],
  },
  {
    id: "q2",
    number: 2,
    grade: 3,
    question: "The bank is down for an hour. Do we still take orders?",
    why: "On a busy evening about 2,000 orders come in while the bank is away.",
    about: about("Done means"),
    recommended: 0,
    choices: [
      {
        label: "Keep taking orders, and charge them when the bank is back",
        facts: ["No order is lost", "An order waits as “payment pending”"],
        diagram:
          'flowchart LR\n  o["Order"] --> w["Payment pending"] -->|"bank is back"| c["Charged once"]',
        evidence: [{ label: "services/checkout/src/pay.ts:1-40" }],
      },
      {
        label: "Close the checkout until the bank is back",
        facts: ["Nothing waits", "An hour without a sale"],
        diagram: 'flowchart LR\n  o["Order"] --x c["Checkout closed"]',
      },
      {
        label: "Send the payments to a second bank",
        facts: ["Customers notice nothing", "A new contract, and two banks to compare every day"],
        diagram:
          'flowchart LR\n  o["Order"] --> b{"Bank up?"} -->|"yes"| one["Our bank"]\n  b -->|"no"| two["Second bank"]',
      },
    ],
  },
  {
    id: "q3",
    number: 3,
    grade: 3,
    question: "A customer cancels while the bank's answer is still open. What then?",
    why: "At that moment nobody knows whether there is money to give back.",
    about: about("Done means"),
    finding: FINDING_KEY,
    recommended: 0,
    choices: [
      {
        label: "Ask the bank first, and refund if it was paid",
        facts: [
          "No money is kept for a cancelled order",
          "The refund may start a few seconds later",
        ],
        diagram:
          'flowchart LR\n  x["Cancel"] --> q{"Was it paid?"} -->|"yes"| r["Refund"]\n  q -->|"no"| n["Never sent again"]',
        evidence: [{ label: "services/checkout/src/cancel.ts:1-9" }],
      },
      {
        label: "Refund at once",
        facts: ["Fastest for the customer", "We also pay back what was never paid"],
        diagram: 'flowchart LR\n  x["Cancel"] --> r["Refund €84.00"] --> l["Maybe never paid"]',
      },
      {
        label: "No cancelling until the answer is there",
        facts: ["Nothing to build", "While the bank is down, nobody can cancel"],
        diagram: 'flowchart LR\n  x["Cancel"] -.->|"waits"| a["Bank answers"] --> c["Cancelled"]',
      },
    ],
  },
  {
    id: "q4",
    number: 4,
    grade: 2,
    question: "Go live for everyone at once, or for a few orders first?",
    why: "The replay shows what would have happened in November. Live payments show what it could not.",
    about: about("Done means"),
    recommended: 0,
    choices: [
      {
        label: "5 % first, and it stops by itself at a double charge",
        facts: [
          "Half after a day, all after three days",
          "Old and new run side by side for three days",
        ],
      },
      {
        label: "Everyone at once",
        facts: ["No double charge from the first day", "A mistake reaches every customer"],
      },
      {
        label: "Our own staff first",
        facts: ["No customer is touched", "Too few orders to meet a slow bank"],
      },
    ],
  },
]

export const CHOICES: Seed[] = [
  // The question the demo's pictures open on: each choice drawn as what happens to one silent payment.
  {
    id: "r1",
    number: 5,
    grade: 3,
    question: "How do we learn what became of a charge without an answer?",
    why: "After 10 silent seconds the money may have moved or not. Today we guess that it has not.",
    about: about("Done means"),
    finding: FINDING_KEY,
    recommended: 0,
    choices: [
      {
        label: "Ask the bank by the payment's key",
        facts: ["Known 2 seconds after the timeout", "Needs a key on every charge"],
        diagram:
          "sequenceDiagram\n  participant P as Payments\n  participant B as Bank\n  P->>B: charge €84.00, key 7731\n  B--xP: no answer for 10 s\n  P->>B: what became of 7731?\n  B->>P: paid, once",
        evidence: [
          { label: "docs/bank/openapi.json:212-260" },
          { label: "services/payments/src/charge.ts:6-16" },
        ],
        // The screen this choice leads to: every step of the payment, for support.
        artifact: "artifacts/order-payments.html",
      },
      {
        label: "Wait for the bank's message",
        facts: ["No extra request", "It comes after minutes, and sometimes never"],
        diagram:
          "sequenceDiagram\n  participant P as Payments\n  participant B as Bank\n  P->>B: charge €84.00\n  B--xP: no answer for 10 s\n  Note over P: the customer waits\n  B->>P: charge.succeeded, minutes later",
        evidence: [{ label: "services/payments/src/bank-message.ts:1-6" }],
      },
      {
        label: "Read the bank's list at the end of the day",
        facts: ["The bank sends it already", "The customer knows the next morning"],
        diagram:
          'flowchart LR\n  c["No answer"] -->|"all day"| l[("Bank\'s daily list")] --> r["Paid or not"]',
      },
    ],
  },
  {
    id: "r2",
    number: 6,
    grade: 3,
    question: "Where is the key kept, so that a crash cannot lose it?",
    why: "A worker can stop right after the charge. The next one has to find the same key, or it pays again.",
    about: about("Done means"),
    finding: FINDING_ORDER,
    recommended: 0,
    choices: [
      {
        label: "In the orders database, saved together with the order",
        facts: ["No order without a key, no key without an order", "One more row for each order"],
        diagram:
          'flowchart LR\n  subgraph t["one transaction"]\n    o["Order 7731"]\n    k["Key 7731"]\n  end\n  t --> b["Charge at the bank"]',
        evidence: [{ label: "services/checkout/src/pay.ts:5-9" }],
      },
      {
        label: "In Redis, next to the sessions",
        facts: ["Fast to read", "A restart of Redis can lose the last second of keys"],
        diagram:
          'flowchart LR\n  o["Order"] --> d[("Orders")]\n  o --> r[("Redis")] -.->|"restart"| x["Key lost"]',
        evidence: [{ label: "infra/redis.tf:8-21" }],
      },
      {
        label: "In the worker's memory",
        facts: ["Nothing to store", "Gone with the worker that crashes"],
        diagram: 'flowchart LR\n  w["Worker, key 7731"] -->|"crash"| n["Next worker, new key"]',
      },
    ],
  },
  {
    id: "r3",
    number: 7,
    grade: 2,
    question: "Prove it on all of November, or on made-up payments?",
    why: "November's records hold 1.2 million payments and the time of every answer, also of the 412 double charges.",
    about: about("Done means"),
    finding: FINDING_RECORDS,
    recommended: 0,
    choices: [
      {
        label: "Replay all of November",
        facts: ["The same timeouts at the same moments", "Runs for about 20 minutes"],
      },
      {
        label: "Made-up payments",
        facts: ["Done in seconds", "Shows only the failures we think of"],
      },
      {
        label: "Only the 412 double charges",
        facts: ["Shows that they are gone", "Misses a payment that goes wrong in a new way"],
      },
    ],
  },
]

const BATCHES = {
  scope: {
    id: "b1",
    step: "plan",
    title: "Scope and the agreed result",
    ahead: "Then the choices the code leaves open",
    seeds: SCOPE,
  },
  choices: {
    id: "b2",
    step: "plan",
    title: "Choices the code leaves open",
    ahead: "The last questions before the Plan is written",
    seeds: CHOICES,
  },
} as const

/** The last question before the page is drawn: how sure we have to be before we charge again is the person's to say. */
export const LAST_QUESTION: Seed = {
  id: "plan-charge-again",
  number: 8,
  grade: 3,
  question: "The bank gives no answer. When may we charge again?",
  why: "Waiting can cost an order. Guessing can cost a customer the money twice.",
  about: about("Done means"),
  recommended: 0,
  choices: [
    {
      label: "Only when the bank says that nothing was paid",
      facts: ["Never a second payment on a guess", "While the bank is silent, the order waits"],
      diagram:
        'flowchart LR\n  n["No answer"] --> q{"What became of 7731?"} -->|"nothing paid"| c["Charge again"]\n  q -->|"still silent"| w["Wait and ask again"]',
      evidence: [{ label: "docs/bank/openapi.json:212-260" }],
    },
    {
      label: "After three tries without an answer",
      facts: [
        "Every order is settled within a minute",
        "Charges twice when the bank only answers late",
      ],
      diagram:
        'flowchart LR\n  n["No answer"] --> t["Ask three times"] -->|"still silent"| c["Charge again"]',
      evidence: [{ label: "services/payments/src/charge.ts:6-16" }],
    },
  ],
}

const ALL: Seed[] = [...SCOPE, ...CHOICES, LAST_QUESTION]

/** Every answer the person gave up to question `last`, the recommended choice each time. */
export const answeredThrough = (
  last: number,
  now = Date.now(),
): NonNullable<TaskDetail["answeredQuestions"]> =>
  ALL.filter((seed) => seed.number <= last).map((seed) => ({
    id: seed.id,
    number: seed.number,
    question: seed.question,
    choice: seed.choices[seed.recommended ?? 0]?.label ?? "",
    at: now - (260 - seed.number * 4) * 60_000,
    via: "app" as const,
    delivered: true,
    choices: seed.choices.map((choice) => choice.label),
    recommended: seed.recommended,
  }))

export const questionOf = (seed: Seed, at: number): Question => ({
  ...seed,
  asked: at,
  agent: "claude-code",
  session: null,
})

const stripOf = (key: keyof typeof BATCHES, answers: Record<string, string>): BatchStrip => {
  const batch = BATCHES[key]
  const members: BatchMember[] = batch.seeds.map((seed, index) => ({
    id: seed.id,
    number: index + 1,
    text: seed.question,
    recommended: seed.recommended,
    ...(seed.recommendedChoices
      ? { recommendedChoices: [...seed.recommendedChoices], multi: seed.multi }
      : {}),
    ...(answers[seed.id] !== undefined ? { answer: answers[seed.id] as string } : {}),
  }))
  return { id: batch.id, step: batch.step, title: batch.title, ahead: batch.ahead, members }
}

/** Hand the next open member of the task's batch to the card, once `id` was answered with `label`. */
export function advanceBatch(task: TaskDetail, id: string, label: string, now = Date.now()): void {
  const strip = task.batch
  if (strip == null) return
  const key = (Object.keys(BATCHES) as (keyof typeof BATCHES)[]).find(
    (k) => BATCHES[k].id === strip.id,
  )
  if (key === undefined) return
  const members = strip.members.map((m) => (m.id === id ? { ...m, answer: label } : m))
  const next = members.find((m) => m.answer === undefined)
  const seed = BATCHES[key].seeds.find((s) => s.id === next?.id)
  // A batch all answered keeps its strip: the card then lists the answers, with Change.
  task.batch = { ...strip, members }
  task.question = seed === undefined ? null : questionOf(seed, now)
}

/** The strip's number was picked: the card shows that open member (the person's choice of order). */
export function focusMember(task: TaskDetail, id: string, now = Date.now()): void {
  const strip = task.batch
  const key = (Object.keys(BATCHES) as (keyof typeof BATCHES)[]).find(
    (k) => BATCHES[k].id === strip?.id,
  )
  const seed = key === undefined ? undefined : BATCHES[key].seeds.find((s) => s.id === id)
  if (seed === undefined || strip?.members.find((m) => m.id === id)?.answer !== undefined) return
  task.question = questionOf(seed, now)
}

function patch(task: TaskDetail, moment: Moment): TaskDetail {
  const now = Date.now()
  // The same batch asked in the person's terminal (`outside.ts` marks the task as answered there).
  if (moment === "plan-q" || moment === "plan-outside") {
    return {
      ...task,
      batch: stripOf("scope", {}),
      question: questionOf(SCOPE[0] as Seed, now),
      answeredQuestions: [],
    }
  }
  if (moment === "plan-choices") {
    return {
      ...task,
      batch: stripOf("choices", {}),
      question: questionOf(CHOICES[0] as Seed, now),
      answeredQuestions: answeredThrough(SCOPE.length),
    }
  }
  return task
}

export const batch: Area = { patch }
