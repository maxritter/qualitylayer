// The demo Board's seed: the example project's ideas, sources and activity.

import { lastingDoc } from "../../core/artifact/format.ts"
import type { PartLive } from "../../core/board/progress-pull.ts"
import type { BoardCard, BoardContext, BoardState } from "../../core/board/types.ts"
import { DEMO_BOARD_PLANS } from "./board-plans.ts"
import { OLDER_WORK, shippedOn } from "./shipped-work.ts"

const SOURCES: BoardContext[] = [
  { kind: "artifact", text: "Checkout · Receipt", ref: lastingDoc("checkout", "receipt.html") },
  { kind: "artifact", text: "Checkout · Payment", ref: lastingDoc("checkout", "index.html") },
]
const receipt = SOURCES[0] as BoardContext
const payment = SOURCES[1] as BoardContext
const feedback = (text: string, source = "Beta group"): BoardContext => ({
  kind: "feedback",
  text,
  source,
})
/**
 * The one paired machine the demo Board knows, with both agents, so the Board stays calm. With
 * `?machine=offline` Codex is not running there: the Board says "Codex offline on Studio Mac" and
 * B-13, built there, reads "Codex · Offline".
 */
export const DEMO_MACHINE = {
  id: "studio-mac",
  name: "Studio Mac",
  agents: ["claude-code", "codex"],
}

/** Studio Mac's agents for this demo address. */
export const demoMachineAgents = (search: string): string[] =>
  new URLSearchParams(search).get("machine") === "offline" ? ["claude-code"] : DEMO_MACHINE.agents

export function card(id: number, title: string, patch: Partial<BoardCard> = {}): BoardCard {
  return {
    id: `B-${id}`,
    title,
    state: "idea",
    priority: "normal",
    agent: "codex",
    context: [],
    updated: id,
    ...patch,
  }
}

const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000

const shipped = (id: number, title: string, days: number, patch: Partial<BoardCard>) =>
  card(id, title, { state: "shipped", ...shippedOn(days), ...patch })

const part = (id: number, title: string, patch: Partial<BoardCard>) =>
  card(id, title, { partOf: "B-30", state: "scheduled", ...patch })

const merged: PartLive = {
  pull: { url: "https://github.com/acme/payments/pull/431", number: 431, state: "merged" },
}

/** The parts of one large change, one of them in another repository. */
const NEW_BANK: BoardCard[] = [
  part(31, "Speak to the new bank", {
    ...shippedOn(1),
    state: "shipped",
    landed: true,
    live: merged,
  }),
  part(32, "Write each payment to both", {
    ...{ state: "active", stage: "implement", status: "Building" },
    agent: "claude-code",
    dependsOn: ["B-31"],
  }),
  part(33, "Show the new bank at checkout", {
    ...{ state: "active", stage: "implement", status: "Building" },
    repository: "web",
    dependsOn: ["B-31"],
  }),
  part(34, "Compare both for a week", { dependsOn: ["B-32", "B-33"] }),
  part(35, "Switch the old bank off", { dependsOn: ["B-34"] }),
]

const EXAMPLE_CARDS: BoardCard[] = [
  card(24, "Export a month of invoices at once", {
    priority: "high",
    label: "2.4",
    context: [
      feedback("I opened 38 invoices one by one to download last month’s PDFs."),
      feedback("Can I download all April invoices in one go?", "Email"),
      { kind: "note", text: "Keep invoice numbers in the filenames." },
      ...DEMO_BOARD_PLANS.slice(0, 1),
    ],
  }),
  card(27, "Charge in the customer's currency", {
    question: {
      text: "Which exchange rate counts?",
      options: ["The day of the order", "The day of the payment"],
    },
  }),
  card(28, "Say when a webhook was given up", { overlaps: "B-25" }),
  card(29, "The receipt shows the wrong year", {
    issue: {
      url: "https://github.com/acme/payments/issues/418",
      number: 418,
      repository: "acme/payments",
    },
  }),
  card(23, "Recover a declined payment", {
    agent: "claude-code",
    label: "2.4",
    context: [payment, feedback("The bank rejected my card. What can I try next?")],
  }),
  card(25, "Say which webhook gave up", {
    addedBy: "claude-code",
    addedFrom: "B-17",
    context: [
      {
        kind: "note",
        text: "Found while building the retries: after the last try nobody is told.",
      },
    ],
  }),
  card(22, "Remember the currency filter", {
    priority: "low",
    context: [{ kind: "note", text: "Keep this choice per account." }],
  }),
  card(21, "Show the tax breakdown on receipts", {
    agent: "cursor",
    dependsOn: ["B-13"],
    context: [receipt],
  }),
  card(20, "Send receipts to the billing contact", {
    state: "scheduled",
    priority: "high",
    label: "2.4",
    context: [receipt, feedback("Please send a second copy to our accounts team.")],
  }),
  card(19, "Retry a payment without retyping the address", {
    state: "scheduled",
    agent: "claude-code",
    context: [payment, ...DEMO_BOARD_PLANS.slice(1)],
  }),
  card(30, "Move payments to the new bank", {
    state: "active",
    agent: "claude-code",
    stage: "implement",
    status: "Building",
    task: "bank",
  }),
  ...NEW_BANK,
  card(17, "Webhook retries", {
    state: "active",
    task: "webhook",
    agent: "claude-code",
    stage: "implement",
    status: "Building",
    label: "2.4",
    live: { slice: { at: 3, of: 6 }, now: "Back off between tries", since: minutesAgo(22) },
  }),
  card(13, "Invoice PDF totals", {
    state: "needs-you",
    machine: DEMO_MACHINE.id,
    task: "invoice",
    stage: "implement",
    status: "Start the build",
    live: { since: minutesAgo(4) },
  }),
  card(16, "Queue retry audit", {
    state: "active",
    task: "retry-audit",
    agent: "grok",
    stage: "plan",
    status: "Planning",
    live: { since: minutesAgo(2) },
  }),
  shipped(15, "Cache invoice previews", 0, { task: "previews", label: "2.4" }),
  shipped(14, "Audit log filters", 2, { task: "audit", agent: "claude-code" }),
  ...OLDER_WORK.map(({ id, title, days, task, label }) =>
    shipped(id, title, days, { task, label }),
  ),
  card(3, "Pay with gift cards", { state: "archived" }),
]

export function seed(project: string, example: string): BoardState {
  const payments = project === example
  return {
    revision: 1,
    paused: false,
    agents: ["codex", "claude-code", "cursor", "grok"],
    cards: payments ? structuredClone(EXAMPLE_CARDS) : [],
    sources: payments ? structuredClone(SOURCES) : [],
    activity: payments
      ? [
          {
            at: Date.now() - 900_000,
            actor: "You",
            text: "Moved B-20 to the top of Up next",
            card: "B-20",
          },
          {
            at: Date.now() - 3_600_000,
            actor: "Claude Code",
            text: "Attached Payment to B-19",
            card: "B-19",
          },
        ]
      : [],
  }
}
