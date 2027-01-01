// The demo's reading of the code during the Plan ("No double charges"): three research helpers read
// it without the goal and write their reports to `research/r1.md` … `r3.md`, as written. At `plan-reading` two helpers still read; at `plan-q`
// they started beside the first batch; at `plan-choices` all three are done.

import { RESEARCH_DIR } from "../../../core/docs/names.ts"
import type { Activity } from "../../../core/helpers.ts"
import type { Area } from "./area.ts"
import { FINDING_KEY, FINDING_ORDER, FINDING_RECORDS } from "./batch.ts"
import type { Moment } from "./moments.ts"

/** One finding of a helper: the report it stands in, its title and its text. */
type Finding = { title: string; text: string; report: number }

const FINDINGS: Finding[] = [
  {
    report: 1,
    title: FINDING_KEY,
    text: `- A charge may carry a key. Sent a second time, the key returns the first charge and moves no money (\`docs/bank/openapi.json:140-188\`).
- \`GET /v2/charges?key=\` gives the charge under a key, or an empty list (\`docs/bank/openapi.json:212-260\`). The bank allows 50 questions a second.
- We send no key today (\`services/payments/src/charge.ts:6-16\`).

**Tested today:** the charge itself; no test has a bank that stays silent.`,
  },
  {
    report: 1,
    title: "The retry sends a second charge after 10 silent seconds",
    text: `- \`charge()\` sends the same amount up to three times, each as a new payment (\`services/payments/src/charge.ts:6-16\`).
- The worker charges every order without a payment again, also after a crash (\`services/payments/src/worker.ts:5-7\`).

**Tested today:** a retry after a refused connection, where no money had moved.`,
  },
  {
    report: 2,
    title: FINDING_ORDER,
    text: `- Checkout saves the order, then calls payments. Both use the orders database, so one transaction can hold the order and a key (\`services/checkout/src/pay.ts:5-9\`).

**Tested today:** saving an order; not a crash between the order and the charge.`,
  },
  {
    report: 2,
    title: "The bank's message marks an order as paid without looking",
    text: `- \`charge.succeeded\` sets the order to paid each time it comes, and each time sends the confirmation (\`services/payments/src/bank-message.ts:4-6\`).
- The bank sends it at least once and in any order (\`docs/bank/messages.md:12-30\`).

**Tested today:** one message after the answer; not an early one, not two.`,
  },
  {
    report: 3,
    title: FINDING_RECORDS,
    text: `- Each charge is logged with its order, the time it was sent and the time of the answer, if one came (\`services/payments/src/log.ts:10-34\`).
- November has 1,204,118 payments. 9,406 had no answer in time, and 412 customers were charged twice.

**Tested today:** the log's format; nothing plays it again.`,
  },
  {
    report: 3,
    title: "Support sees only “paid” or “not paid”",
    text: `- The order page has one line about the payment. Support asks a developer for the rest (\`apps/admin/src/orders/OrderPage.tsx:18-20\`).

**Tested today:** the order page draws; not what it says of a payment that failed.`,
  },
]

/** The questions each helper was handed, by report. */
const QUESTIONS: Record<number, string[]> = {
  1: [
    "What happens today when the bank does not answer a charge?",
    "Can the bank tell two sendings of one payment apart, and say what became of it?",
  ],
  2: [
    "When is an order saved, and when is it charged?",
    "What does the bank's message change, and what if it comes twice?",
  ],
  3: ["What is recorded of each payment, and how far back?", "What does support see of a payment?"],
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
  1: "Reads the charge, its retry and the bank's rules",
  2: "Reads the order and the bank's messages",
  3: "Reads the payment log and the admin",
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
      row(1, "running", "following one charge that gets no answer", 2),
      row(2, "running", "reading what the bank's message changes", 2),
      row(3, "queued", null, 2),
    ]
  if (moment === "plan-reading")
    return [
      row(1, "running", "following a worker that stops right after the charge", 14),
      row(2, "running", "reading what the bank's message changes", 14),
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
