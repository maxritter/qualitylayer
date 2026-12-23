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
export const FINDING_METER = "Request IDs survive retries, so they can key the meter"
export const FINDING_WINDOW = "Kafka delivers events out of order, up to seven days late"
export const FINDING_LOGS = "The access logs keep ninety days"

type Seed = Omit<Question, "asked" | "agent" | "session">

const about = (section: string) => ({ doc: PLAN_DOC, section })

// The first question is the one only a person can answer: what happens to the customers who pay by seat today.
const SCOPE: Seed[] = [
  {
    id: "q2",
    number: 1,
    grade: 2,
    question: "Existing seat customers: move them, or keep them on seats?",
    why: "About 400 accounts pay for seats today. Moving them changes invoices they know; keeping them leaves two billing modes side by side.",
    about: about("Done means"),
    recommended: 0,
    choices: [
      {
        label: "Keep them on seats until Finance moves them",
        facts: ["400 accounts keep the invoices they know", "Two billing modes run side by side"],
      },
      {
        label: "Move everyone at renewal",
        facts: ["One billing mode after twelve months", "Every seat invoice changes once"],
      },
      {
        label: "Offer both plans side by side",
        facts: ["Each customer chooses", "Two price lists to explain and to test"],
      },
    ],
  },
  {
    id: "q1",
    number: 2,
    grade: 2,
    question: "Bill usage from the first request, or after a free allowance?",
    why: "The pricing page promises a free tier but names no number. A free allowance per plan keeps that promise; billing from the first request is simpler.",
    about: about("Done means"),
    // The screen the question is about: the card draws it above the choices.
    artifact: "artifacts/plan-limits.html",
    recommended: 0,
    choices: [
      {
        label: "A free allowance per plan",
        facts: ["Keeps the pricing page's free tier", "One number per plan to maintain"],
      },
      {
        label: "From the first request",
        facts: ["The simplest pricing rule", "The free tier on the pricing page goes"],
      },
      {
        label: "Let Finance set it per account",
        facts: ["Fits negotiated contracts", "A manual step for every new account"],
      },
    ],
  },
  // The question the demo's pictures open on: a data decision, each choice drawn as what happens to
  // one late event.
  {
    id: "q3",
    number: 3,
    grade: 3,
    question: "Late events older than seven days: rebill, or correct the next invoice?",
    why: "A broker outage can deliver events after their invoice has gone out.",
    about: about("Done means"),
    finding: FINDING_WINDOW,
    recommended: 0,
    choices: [
      {
        label: "Correct the next invoice",
        facts: [
          "A sent invoice never changes",
          "The late usage is its own line, with the day it happened",
        ],
        diagram:
          'flowchart LR\n  e["Event · 9 days late"] -->|"correction line"| n["Next invoice"]\n  s["Sent invoice"] -.->|"unchanged"| c["Customer"]',
        evidence: [
          { label: "infra/kafka/topics.tf:40-72" },
          { label: "services/billing/src/outbox.ts:20-140" },
        ],
        // The screen this choice leads to: the invoice with its correction line.
        artifact: "artifacts/usage-invoice.html",
      },
      {
        label: "Reissue the closed invoice",
        facts: [
          "Each invoice matches its month exactly",
          "The customer gets a second invoice for a closed month",
          "A credit note in Stripe for every reissue",
        ],
        diagram:
          'flowchart LR\n  e["Event · 9 days late"] -->|"reissue"| s["Sent invoice"] -->|"again"| c["Customer"]',
        evidence: [{ label: "services/billing/src/outbox.ts:20-140" }],
      },
      {
        label: "Drop them",
        facts: ["Nothing to build", "Usage after a broker outage is never billed"],
        diagram: 'flowchart LR\n  e["Event · 9 days late"] -->|"dropped, logged"| x["Not billed"]',
      },
    ],
  },
  {
    id: "q4",
    number: 4,
    grade: 1,
    question: "Usage in the customer's own currency: now, or a later task?",
    why: "Invoices are in US dollars today. Local currency needs exchange rates and tax rules; the metering does not need it.",
    about: about("Done means"),
    recommended: 0,
    choices: [{ label: "A later task" }, { label: "In this task" }, { label: "Not at all" }],
  },
]

export const CHOICES: Seed[] = [
  {
    id: "r1",
    number: 5,
    grade: 3,
    question: "Count a request at the gateway, or from the access logs?",
    why: "The request id survives retries. The access logs have every request too, an hour later.",
    about: about("Done means"),
    finding: FINDING_METER,
    recommended: 0,
    choices: [
      {
        label: "At the gateway, keyed by request id",
        facts: ["Usage within five minutes", "Adds about 1 ms per request"],
        diagram:
          "sequenceDiagram\n  participant C as API client\n  participant G as Gateway\n  participant W as 5-minute window\n  participant L as Usage ledger\n  C->>G: request req_8f2a\n  G->>W: meter event req_8f2a\n  C->>G: retry req_8f2a\n  G->>W: same id, counted once\n  W->>L: one entry, written once",
        evidence: [{ label: "services/gateway/src/request-id.ts:12-58" }],
      },
      {
        label: "From the access logs every hour",
        facts: ["Nothing added to the gateway", "Usage up to an hour late"],
        diagram:
          'flowchart LR\n  g["Gateway"] --> s[("Access logs")] -->|"hourly job"| l[("Usage ledger")]',
        evidence: [{ label: "infra/logs/retention.tf:1-40" }],
      },
      {
        label: "Both, compared nightly",
        facts: [
          "Same meter as the first",
          "A nightly job compares it with the logs",
          "Adds about two days",
        ],
        diagram:
          'flowchart LR\n  g["Gateway meter"] --> l[("Usage ledger")] --> c{"Match?"}\n  s[("Access logs")] -->|"nightly"| c',
      },
    ],
  },
  {
    id: "r2",
    number: 6,
    grade: 3,
    question: "Close a usage window on the clock, or when its events stop?",
    why: "Kafka delivers events out of order, sometimes days late. The rule decides when a window's count is final.",
    about: about("Done means"),
    finding: FINDING_WINDOW,
    recommended: 0,
    choices: [
      {
        label: "Every five minutes; late events correct the next invoice",
        facts: ["Usage shows within five minutes", "A late event becomes a correction line"],
        diagram:
          'flowchart LR\n  o["Open"] -->|"5 min"| c["Closed"] --> i["Invoiced"]\n  e["Late event"] -.->|"correction line"| n["Next invoice"]',
        evidence: [{ label: "infra/kafka/topics.tf:40-72" }],
      },
      {
        label: "When events stop arriving",
        facts: ["Fewest corrections", "A busy account's window may never close"],
        diagram:
          'flowchart LR\n  e["Another event"] -.->|"stays open"| o["Open"]\n  o -->|"quiet 5 min"| c["Closed"]',
      },
      {
        label: "Every hour",
        facts: ["Fewer ledger writes", "Customers wait up to an hour to see usage"],
        diagram: 'flowchart LR\n  o["Open"] -->|"60 min"| c["Closed"] --> i["Invoiced"]',
      },
    ],
  },
  {
    id: "r3",
    number: 7,
    grade: 2,
    question: "Ninety days of past use: rebuild them in this task, or later?",
    why: "The access logs keep ninety days. Counting them again and comparing with the real invoices is one of four steps.",
    about: about("Done means"),
    finding: FINDING_LOGS,
    recommended: 0,
    choices: [
      {
        label: "In this task",
        facts: ["Proves the count on real invoices before anyone is switched", "One final review"],
      },
      {
        label: "In a later task",
        facts: ["Counting ships about a day sooner", "The first real invoice is the first proof"],
      },
      {
        label: "Not at all",
        facts: ["Smallest build", "Usage starts from zero on launch day"],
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

/** The last question before the page is drawn: what a customer's product does at the limit is theirs to say. */
export const LIMIT_QUESTION: Seed = {
  id: "plan-limit-call",
  number: 8,
  grade: 3,
  question: "What happens when a customer reaches their limit?",
  why: "Blocking protects budgets but can stop customers' products. Choose how limits work.",
  about: about("Done means"),
  recommended: 0,
  choices: [
    {
      label: "Keep serving, bill the extra, and send an email at 80 % and at 100 %",
      facts: ["Requests keep their current path", "The extra is billed at the same price"],
      diagram:
        'flowchart LR\n  r["Request"] --> g["Gateway"] --> a["Your API"]\n  g -.->|"after"| b["Extra billed"]',
      evidence: [{ label: "services/billing/src/limits.ts:1-40" }],
    },
    {
      label: "Block at the limit: the gateway answers 429",
      facts: ["Every request reads the usage counter", "No bill above the limit"],
      diagram:
        'flowchart LR\n  r["Request"] --> c{"Limit left?"} -->|"yes"| a["Your API"]\n  c -->|"no"| s["429"]',
      evidence: [{ label: "services/gateway/src/plans.ts:1-24" }],
    },
  ],
}

const ALL: Seed[] = [...SCOPE, ...CHOICES, LIMIT_QUESTION]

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
