// The demo's content for the Plan of the task ("Usage-based billing"): the exact agreement QualityLayer and
// the agents work from (`01-plan.md`), what the person decided, and what each moment of the Plan asks. The
// person reads the drawn page (`pages/usage-billing`); this file is the same agreement as a document. The
// results it promises are `story-data.ts`'s. The person's comment asks for a cap on the extra: the Plan
// changes once, before the approval, and every later moment keeps it.

import { EVIDENCE_HEADING } from "../../../core/pages/render.ts"
import type { TaskDetail } from "../../api.ts"
import { liveReportOf, signalsOf, todoOf } from "../live-rows.ts"
import type { Area } from "./area.ts"
import { answeredThrough, LIMIT_QUESTION, questionOf } from "./batch.ts"
import { TASK_AGENT_FILES, TASK_FILES } from "./documents.ts"
import type { Moment } from "./moments.ts"
import { choicesEvidence, FINDINGS_LINES } from "./research.ts"
import { donePoints, SLICES, TASK_COUNT } from "./story-data.ts"
import { hasCap } from "./told.ts"

/** Today and after the change: the request's path through the gateway, drawn left to right. */
const BEFORE_AFTER = `flowchart LR
  subgraph today["Today"]
    t1["Request"] --> t2["Gateway and service"]
  end
  subgraph after["After the change"]
    a1["Request"] --> a2["Gateway and service"]
    a2 -.->|"meter event"| a3[("Usage ledger")] --> a4["Invoice outbox"]
  end`

/** How one request is counted once, even when the client retries it. */
const COUNT_ONCE = `sequenceDiagram
  participant C as API client
  participant G as Gateway
  participant K as Kafka
  participant L as Ledger
  C->>G: request req_8f2a
  G->>K: meter event req_8f2a
  C->>G: retry req_8f2a
  G->>K: meter event req_8f2a again
  K->>L: window written once`

/** *Done means*: each result with the sentence on how it is proven and its step. */
const doneMeans = (withCap: boolean): string =>
  donePoints(withCap)
    .map(({ n, text, how, step }) =>
      [
        `### ${n}. ${text}`,
        "",
        how,
        "",
        "| Step | Action | Expected |",
        "|---|---|---|",
        `| A${n} | ${step.action} | ${step.expected} |`,
        "",
      ].join("\n"),
    )
    .join("\n")

/** The Plan before the person asked for a cap, and with it. */
export const planText = (withCap: boolean): string => `---
title: Usage-based billing
type: feature
stage: plan
layout: three
---

# Plan: bill API customers for what they use

## Summary

Every billable request is counted once and lands on the monthly invoice. Finance moves one account at a time from seats to usage, and customers on seats notice nothing. ${ALERT_SENTENCE}${withCap ? ` ${CAP_SENTENCE}` : ""}

**Size:** ${SLICES.length} slices and ${TASK_COUNT} tasks; each step can go live on its own.
**Trust boundary:** gateway requests and the Finance-only billing-mode switch.
**Risk:** Duplicate charges — Replaying the same usage event could charge a customer twice.
**Integrations:** Gateway, Ledger

## Success measure

Ninety days of access logs replayed through the new path give invoices within 0.1 % of the real ones, and a retry storm in staging leaves the count unchanged.

## Problem

- Nine services touch a request, and none counts it once.
- A retry, an outage or a late event can turn it into a duplicate or a missing charge.
- Seat customers must keep the invoices they know.

## Done means

${doneMeans(withCap)}
Runs as: a scripted run on the built App with a fixture repository; no live Stripe account

## Scope

### In scope

- Gateway metering and stream aggregation
- The usage ledger and tiered invoicing
- Customer limits and alerts
- A ninety-day backfill

### Out of scope

- Usage in the customer's own currency
- Alerts by text message

## First release

API customers are billed for what they use after a free allowance. Seat customers keep the invoices they know.

## Diagrams

### Before and after

\`\`\`mermaid
${BEFORE_AFTER}
\`\`\`

One new path beside the request: the gateway adds an event, nothing in the response changes.

### A retried request counts once

\`\`\`mermaid
${COUNT_ONCE}
\`\`\`

The retry carries the same id, so the window holds it once.

## Interface

Two screens change. Finance switches an account between seats and usage on its own page, with both invoices side by side before the switch. The customer's invoice gains usage lines, priced by tier.

<!-- ql:artifact billing-mode -->
<!-- /ql:artifact -->

<!-- ql:artifact usage-invoice -->
<!-- /ql:artifact -->

## Approach

**Chosen:** count at the gateway, keyed by the request id, and bill through the existing outbox.
**Gives:** usage within five minutes, a retry never counted twice, seat invoices on their current path.
**Costs:** about 1 ms per request at the gateway, and a correction line for events that arrive late.

- **The gateway counts each billable request once.** It emits one meter event per request, keyed by the request id, so a retry is never counted twice.
- **Usage windows close every five minutes.** An aggregator sums the events and the ledger writes each window once, through the existing outbox.
- **Finance switches an account between seats and usage.** The billing-mode page shows both invoices before the switch. Seat accounts keep their current path.
- **Customers see their use against their limits.** The invoice gains usage lines priced by tier, and an email goes out at 80 % and at 100 %.

## Decided with you

<!-- ql:decided-by-you -->
- Plan · Existing seat customers: move them, or keep them on seats? — Keep them on seats until Finance moves them
- Plan · Bill usage from the first request, or after a free allowance? — A free allowance per plan
- Plan · Late events older than seven days: rebill, or correct the next invoice? — Correct the next invoice
- Plan · Usage in the customer's own currency: now, or a later task? — A later task
- Plan · Count a request at the gateway, or from the access logs? — At the gateway, keyed by request id
- Plan · Close a usage window on the clock, or when its events stop? — Every five minutes; late events correct the next invoice
- Plan · Ninety days of past use: rebuild them in this task, or later? — In this task
- Plan · What happens when a customer reaches their limit? — ${LIMIT_QUESTION.choices[0]?.label}
<!-- /ql:decided-by-you -->

## Decisions made for you

- A usage window closes every five minutes — usage shows soon, and a late event becomes a correction line.
- The gateway caches each account's plan for 60 seconds — a plan lookup per request would cost more than the meter.

## Prerequisites

| # | Prerequisite | Met by | Status |
|---|---|---|---|
| P1 | Permission to run the agreed build | you, at approval | at approval |

## Later

- Usage in the customer's own currency: a later task decides it.

## Launch

Seat customers stay on seats until Finance moves each account. Usage invoices start with the next billing cycle.

## Worth it when

API customers' invoices follow what they use, and nobody pays twice for the same request.

## Reference

The pricing sheet Finance approved on 2 October.

## Reviews

<!-- ql:reviews -->
**Second opinion · Codex, GPT-6.3 Astra** · REVISE: 9 items · 7 taken, 1 kept, 1 asked of you.
- Two regions can write the same window · Taken: the window key includes the region.
- A plan change mid-window prices the whole window at the new tier · Taken: the window splits at the change.
- The gateway reads the plan on every request · Kept: it is cached for 60 seconds, and the benchmark covers it.
- A late event could change an invoice already sent · Taken: it becomes a correction line on the next invoice.
- A Kafka outage loses events while the gateway waits · Taken: events go to an on-disk buffer and are sent later.
- The backfill can count a request twice · Taken: replayed events keep their request id.
- Support could switch a billing mode · Taken: only Finance can, and every switch is audited.
- Seat invoices have no regression proof · Taken: they are compared byte for byte with last month's.
- A customer over the limit has no agreed outcome · Asked of you: you chose to keep serving.
<!-- /ql:reviews -->

## Data and interfaces

| Name | Where | Values |
|---|---|---|
| \`meter event\` | Kafka topic | \`{ requestId, account, meter, plan, at }\` |
| \`usage window\` | ledger | keyed by account, meter, region and start |
| \`billing mode\` | account | \`seats\` or \`usage\`, set by Finance |

## Engineering decisions

### Count at the gateway, keyed by request id

Every billable request passes the gateway once. Its id survives retries, so a retry is counted once. Not chosen: counting from the access logs, which shows usage an hour late.

<!-- ql:decide d1 -->
<!-- /ql:decide -->

### The ledger writes each window once

A window is open while events arrive, closed after five minutes and invoiced once. Not chosen: closing a window when its events stop, which may never happen for a busy account.

**Lens:** state

\`\`\`mermaid
stateDiagram-v2
  direction LR
  [*] --> Open
  Open --> Closed: five minutes pass
  Closed --> Invoiced: the cycle ends
  Closed --> Corrected: a late event arrives
  Corrected --> Invoiced: the next cycle ends
\`\`\`

<!-- ql:decide d2 -->
<!-- /ql:decide -->

### Usage invoices go through the existing outbox

A usage line is written to the same outbox seat invoices use, so a retry never charges twice. Not chosen: a second path to Stripe.

**Lens:** architecture

\`\`\`mermaid
flowchart LR
  ledger[("Ledger")] -->|"usage windows"| price["price()"]
  plans[("Plans")] -->|"seat plans"| price
  price -->|"invoice lines"| outbox[("Invoice outbox")]
  outbox -->|"once per invoice"| stripe["Stripe"]
\`\`\`

<!-- ql:decide d3 -->
<!-- /ql:decide -->

### At the limit the API keeps answering

You chose to keep serving: a check in front of every request would stop customers' products and slow the gateway. The extra is billed at the same price${withCap ? ", up to 50 % above the limit" : ""}. Not chosen: blocking at the limit.

<!-- ql:decide d4 -->
<!-- /ql:decide -->
`

/** The Plan's agents' file (agents/01-plan.md): the request, what the build reads first, the findings and the risks the Plan accepts with their tests. */
const PLAN_AGENTS = `# For agents: count each request once and bill it

## Your request

> Bill API customers for usage while keeping seat customers on the invoices they know, and keep the gateway fast.

## Read first

- \`services/ledger/README.md\`: how the write-once ledger keys its entries.
- \`artifacts/billing-mode.html\` and \`artifacts/usage-invoice.html\`, the two designs the Interface shows.

## Constraints

- Every request passes through the gateway: the meter runs after the response is sent.

## Findings

${FINDINGS_LINES}

## ${EVIDENCE_HEADING}

<!-- ql:evidence -->
${choicesEvidence()}
<!-- /ql:evidence -->

## Contracts

### One meter event per billable request

The gateway emits \`{ requestId, account, meter, plan, at }\` once per billable request, after the response is sent.

### A usage window is keyed by account, meter, region and start

The key makes a replayed window a no-op in the ledger. A closed window changes only through a correction line.

### Finance switches the mode for the next cycle

The switch is stored with who made it and when, and takes effect at the next renewal.

## Code to imitate

- \`services/ledger/src/write-once.ts:30\` keys every entry; the usage window uses the same path.

## Start and test

Run \`npm test -- services/ledger\` for one service and \`npm run test:integration -- billing\` for the path from the gateway to the ledger (about ninety seconds).

## Checks

- \`npm run typecheck\`
- \`npm run lint\`
- \`npm test\`

**Project checks:** \`npm run typecheck\`, \`npm run lint\`, \`npm test\`

## Rejected approaches

- Counting from the access logs: usage would show an hour late.
- A second path to Stripe: the outbox already retries safely.

## Risks

- A slow meter slows every request. Guarded by: the plan cache (60 seconds) and the p99 benchmark under two milliseconds.
- A double charge. Guarded by: the window key in the ledger, tested by the replayed-window test.
- A changed seat invoice. Guarded by: the byte-for-byte comparison with last month's invoices.
- How the warehouse partitioned logs before 2026 is not traced; it only affects the backfill. Guarded by: the backfill's 0.1 % comparison.

## Pitfalls

- \`price()\` builds seat and usage lines; a change for usage must not move a seat total.
- The meter runs on every request: keep it after the response is sent.

## Proven before the gate

| Depends on | Proven how | Result |
|---|---|---|
| The request id survives the gateway's retries | a retry storm against staging on 2026-10-07 | one id on every attempt · \`records/p1-retry.txt\` |
| Stripe accepts metered prices on the existing products | created one in test mode on 2026-10-07 | accepted · \`records/p2-stripe.txt\` |
`

/** The sentence the person's comment is on, and what the agent adds after it once it folds the comment in. */
export const ALERT_SENTENCE =
  "Customers see their use against a limit they set, and at the limit the API keeps answering."
const CAP_SENTENCE = "The extra ends at 50 % above the limit; after that the API answers 429."

/** The Plan as it reads now. */
export const billingPlan = (): string => planText(hasCap())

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
          "Agree with the code how each result is proven",
          "Draw the page",
          "Look at it once in both themes",
        ],
        2,
        now,
      ),
    }),
  )

export const plan: Area = {
  documents: {
    get [TASK_FILES.plan]() {
      return billingPlan()
    },
    [TASK_AGENT_FILES.plan]: PLAN_AGENTS,
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (ASKS.has(moment)) return task
    return {
      ...task,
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
