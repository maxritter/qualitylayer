// The demo Board's seed: the example project's ideas, sources, feedback and activity.

import { lastingDoc } from "../../core/artifact/format.ts"
import type { BoardCard, BoardContext, BoardState } from "../../core/board/types.ts"
import { DEMO_BOARD_PLANS } from "./board-plans.ts"

const SOURCES: BoardContext[] = [
  { kind: "artifact", text: "Checkout · Receipt", ref: lastingDoc("checkout", "receipt.html") },
  { kind: "artifact", text: "Checkout · Payment", ref: lastingDoc("checkout", "index.html") },
]
const receipt = SOURCES[0] as BoardContext
const payment = SOURCES[1] as BoardContext
export const feedback = (text: string, source = "Beta group"): BoardContext => ({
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

const EXAMPLE_CARDS: BoardCard[] = [
  card(24, "Export a month of invoices at once", {
    priority: "high",
    context: [
      feedback("I opened 38 invoices one by one to download last month’s PDFs."),
      feedback("Can I download all April invoices in one go?", "Email"),
      { kind: "note", text: "Keep invoice numbers in the filenames." },
      ...DEMO_BOARD_PLANS.slice(0, 1),
    ],
  }),
  card(23, "Recover a declined payment", {
    agent: "claude-code",
    context: [payment, feedback("The bank rejected my card. What can I try next?")],
  }),
  card(22, "Remember the currency filter", {
    priority: "low",
    context: [{ kind: "note", text: "Keep this choice per account." }],
  }),
  card(21, "Show the tax breakdown on receipts", {
    agent: "cursor",
    dependsOn: "B-13",
    context: [receipt],
  }),
  card(20, "Send receipts to the billing contact", {
    state: "scheduled",
    priority: "high",
    context: [receipt, feedback("Please send a second copy to our accounts team.")],
  }),
  card(19, "Retry a payment without retyping the address", {
    state: "scheduled",
    agent: "claude-code",
    context: [payment, ...DEMO_BOARD_PLANS.slice(1)],
  }),
  card(17, "Webhook retries", {
    state: "active",
    task: "webhook",
    agent: "claude-code",
    stage: "implement",
    status: "Building",
  }),
  card(13, "Invoice PDF totals", {
    state: "needs-you",
    machine: DEMO_MACHINE.id,
    task: "invoice",
    stage: "implement",
    status: "Start the build",
  }),
  card(16, "Queue retry audit", {
    state: "active",
    task: "retry-audit",
    agent: "grok",
    stage: "plan",
    status: "Planning",
  }),
  card(15, "Cache invoice previews", { state: "shipped", task: "previews", shipped: "Today" }),
  card(14, "Audit log filters", {
    state: "shipped",
    task: "audit",
    shipped: "2 days ago",
    agent: "claude-code",
  }),
]

export function seed(project: string, example: string): BoardState {
  const payments = project === example
  return {
    revision: 1,
    paused: false,
    agents: ["codex", "claude-code", "cursor", "grok"],
    cards: payments ? structuredClone(EXAMPLE_CARDS) : [],
    sources: payments ? structuredClone(SOURCES) : [],
    inbox: payments
      ? [
          {
            id: "R-1",
            source: "Beta group",
            text: "Can I download all invoices for the quarter in one go?",
          },
          {
            id: "R-2",
            source: "Support",
            text: "I need a zip of April receipts for my accountant.",
          },
          {
            id: "R-3",
            source: "Sales call",
            text: "Can I send a receipt to more than one address?",
          },
        ]
      : [],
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
