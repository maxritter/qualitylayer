// The demo's reading of the code during the Plan ("Usage-based billing"): three research helpers read
// it without the goal and write their reports to `research/r1.md` … `r3.md`, as written. At `plan-reading` two helpers still read; at `plan-q`
// they started beside the first batch; at `plan-choices` all three are done.

import { RESEARCH_DIR } from "../../../core/docs/names.ts"
import type { Activity } from "../../../core/helpers.ts"
import type { Area } from "./area.ts"
import type { Moment } from "./moments.ts"

/** One finding of a helper: the report it stands in, its title and its text. */
type Finding = { title: string; text: string; report: number }

const FINDINGS: Finding[] = [
  {
    report: 1,
    title: "Request IDs survive retries, so they can key the meter",
    text: `- The gateway assigns the id before routing and keeps it on every retry from the SDKs (\`services/gateway/src/request-id.ts:12-58\`, \`sdk/js/src/retry.ts:20-64\`).
- No service counts requests today; the id is only logged.

**Tested today:** the id is kept on a retry; nothing counts by it.`,
  },
  {
    report: 1,
    title: "Kafka delivers events out of order, up to seven days late",
    text: `- The topic keeps events for seven days, and a consumer that falls behind reads them in partition order, not time order (\`infra/kafka/topics.tf:40-72\`, \`services/aggregator/src/consumer.ts:30-96\`).

**Tested today:** the consumer's offsets; not late events.`,
  },
  {
    report: 2,
    title: "The ledger writes once per key",
    text: `- A second write with the same key returns the first entry and changes nothing (\`services/ledger/src/write-once.ts:30-96\`).

**Tested today:** the duplicate write; not a replayed window.`,
  },
  {
    report: 2,
    title: "Invoices leave through an outbox, so a retry never recreates a charge",
    text: `- The billing service writes each invoice to an outbox table, and a worker sends it to Stripe with an idempotency key (\`services/billing/src/outbox.ts:20-140\`).

**Tested today:** a resend after a Stripe timeout; not a usage line.`,
  },
  {
    report: 3,
    title: "Seat invoices and usage lines would share one pricing function",
    text: `- \`price()\` builds every invoice line from the plan, so a change for usage could change a seat invoice (\`services/billing/src/pricing.ts:10-88\`).

**Tested today:** seat totals; not the invoice text.`,
  },
  {
    report: 3,
    title: "The account page groups plan and contact details",
    text: `- The existing account page keeps the plan above the contacts; the Plan keeps these ids when it adds the billing-mode field (\`apps/admin/src/accounts/AccountPage.tsx\`).

**Tested today:** the source demo renders these regions; no installed App check is claimed.`,
  },
  {
    report: 3,
    title: "The access logs keep ninety days",
    text: `- Logs go to the warehouse and expire after ninety days; each line carries the request id and the account (\`infra/logs/retention.tf:1-40\`, \`warehouse/models/access_log.sql:1-60\`).

**Tested today:** the retention rule; not a rebuild.`,
  },
]

/** The questions each helper was handed, by report. */
const QUESTIONS: Record<number, string[]> = {
  1: [
    "Where can a request be counted once, even when the client retries it?",
    "How do events leave the gateway for the aggregator, and in what order do they arrive?",
  ],
  2: [
    "How does the ledger keep an entry from being written twice?",
    "How do ledger entries become invoice lines, and how do they reach Stripe?",
  ],
  3: [
    "How are seat invoices priced, and what would a usage line share with them?",
    "Where does Finance change an account today, and who may do it?",
    "How far back do the access logs go, and can they rebuild usage?",
  ],
}

const reportFile = (n: number): string => `${RESEARCH_DIR}/r${n}.md`

/** A helper's report as it wrote it: its questions, then one numbered finding each. */
function report(n: number): string {
  const own = FINDINGS.filter((f) => f.report === n)
  return [
    `# Research helper ${n}`,
    "",
    ...(QUESTIONS[n] ?? []).map((q, index) => `${index + 1}. ${q}`),
    "",
    ...own.map((f, index) => `## ${index + 1}. ${f.title}\n\n${f.text}\n`),
  ].join("\n")
}

/** What each helper reads, as its row says it. */
const READS: Record<number, string> = {
  1: "Reads the gateway and the message queue",
  2: "Reads the ledger and the invoices",
  3: "Reads the logs and the admin",
}

const row = (
  n: number,
  state: Activity["state"],
  line: string | null,
  minutesAgo: number,
): Activity => ({
  id: `r${n}-demo`,
  kind: "helper",
  role: "research",
  label: READS[n] ?? null,
  state,
  started: Date.now() - minutesAgo * 60_000,
  line,
  at: line === null ? null : Date.now() - 30_000,
  findings: null,
  typical: null,
})

/** The three research helpers at a moment: reading, partly done, or finished. */
function helpersAt(moment: Moment): Activity[] {
  if (moment === "plan-q")
    return [
      row(1, "running", "following one request through the gateway", 2),
      row(2, "running", "reading how an invoice line is written", 2),
      row(3, "queued", null, 2),
    ]
  if (moment === "plan-reading")
    return [
      row(1, "running", "following a late event through the queue", 14),
      row(2, "running", "reading how an invoice line is written", 14),
      row(3, "done", "done", 14),
    ]
  if (moment === "plan-choices")
    return [row(1, "done", "done", 22), row(2, "done", "done", 22), row(3, "done", "done", 22)]
  return []
}

export const research: Area = {
  documents: Object.fromEntries([1, 2, 3].map((n) => [reportFile(n), report(n)])),
  patch: (task, moment) => {
    const helpers = helpersAt(moment)
    return helpers.length > 0 ? { ...task, helpers } : task
  },
}
