// The demonstration's Conversation: an illustrative session in the shape the server reads from an agent's
// own record. Nothing here runs an agent; a message typed in the demo only adds itself and a note.
import type {
  ConversationEvent,
  ConversationPage,
  ConversationSnapshot,
  ConversationUsage,
} from "../../core/conversation/types.ts"
import type { TurnChanges } from "../../core/run/turn-snapshots.ts"
import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { demoApproval } from "./approval.ts"
import type { DemoScene } from "./conversation-scene.ts"
import { galleryConversation, galleryTurnChanges } from "./gallery-conversation.ts"
import { placeOf } from "./story-place.ts"
import { asksForWaitLimit, WAIT_LIMIT_ANSWER } from "./wait-limit-request.ts"

/** The page's start: every time of the session counts back from it, so reads of it agree with each other. */
const START = Date.now()
/** A time this many seconds before the page opened, so the illustrated session reads as recent. */
const ago = (seconds: number) => new Date(START - seconds * 1000).toISOString()
const CWD = "~/code/qualitylayer-demo"

const READ_A = [
  ["services/payments/src/charge.ts", "77 lines"],
  ["services/payments/src/worker.ts", "96 lines"],
  ["services/payments/src/bank-message.ts", "62 lines"],
  ["services/payments/src/bank-status.ts", "48 lines"],
  ["services/checkout/src/pay.ts", "140 lines"],
  ["apps/admin/src/orders/PaymentSteps.tsx", "92 lines"],
] as const
const READ_B = [
  ["services/payments/src/ask-bank.ts", "126 lines"],
  ["services/payments/src/attempts.ts", "84 lines"],
  ["reviews/plan-second-opinion.md", "41 lines"],
] as const

function read(prefix: string, files: readonly (readonly [string, string])[], seconds: number) {
  return files.flatMap(([path, summary], index): ConversationEvent[] => [
    {
      id: `${prefix}-r${index}`,
      kind: "tool",
      callId: `${prefix}-r${index}`,
      name: "Read",
      tool: "read",
      target: `${CWD}/${path}`,
      at: ago(seconds),
    },
    {
      id: `${prefix}-r${index}-result`,
      kind: "tool-result",
      callId: `${prefix}-r${index}`,
      ok: true,
      summary,
    },
  ])
}

/** A shell call as the readers record it: the command, and only an exit code for a result. */
function shell(id: string, command: string, subcommand?: string): ConversationEvent[] {
  return [
    {
      id,
      kind: "tool",
      callId: id,
      name: "Bash",
      tool: subcommand ? "qualitylayer" : "shell",
      ...(subcommand ? { detail: subcommand } : {}),
      target: command,
    },
    { id: `${id}-result`, kind: "tool-result", callId: id, ok: true, summary: "exit 0" },
  ]
}

/** A task call: what it did, and the task's own words. */
function task(id: string, did: string, subject: string): ConversationEvent[] {
  return [
    {
      id,
      kind: "tool",
      callId: id,
      name: did === "created" ? "TaskCreate" : "TaskUpdate",
      tool: "todo",
      detail: did,
      target: subject,
    },
    { id: `${id}-result`, kind: "tool-result", callId: id, ok: true },
  ]
}

/** A call to a tool of an MCP server. */
function mcp(id: string, name: string, query: string): ConversationEvent[] {
  return [
    { id, kind: "tool", callId: id, name, tool: "mcp", target: query },
    { id: `${id}-result`, kind: "tool-result", callId: id, ok: true },
  ]
}

const PATCH = [
  "--- 01-plan.md",
  "+++ 01-plan.md",
  "@@ -41,3 +41,6 @@ How a payment travels",
  " Payments saves a key for the order, then sends the charge.",
  "-A timeout sends the charge again.",
  "+A retry keeps its key, so the bank takes the payment once.",
  "+While the bank is down the order waits; the worker then asks about the same key.",
  " ",
  "+```mermaid",
  "+sequenceDiagram",
].join("\n")

const PLAN = `${CWD}/docs/plans/demo/01-plan.md`

/** The session as the record would hold it; `running` leaves the last edit without its result, `waiting` stops before the answer. */
function session(running: boolean, waiting = false): ConversationEvent[] {
  const events: ConversationEvent[] = [
    { id: "u1", kind: "user", text: "Plan the payments fix with me.", at: ago(2400) },
    {
      id: "t1",
      kind: "thinking",
      seconds: 9,
      text: "The fix touches checkout, payments and the bank’s messages. Read the charge and its retry first, then what the worker does after a crash. Ask about rollout and cancelled orders before writing the Plan.",
    },
    ...read("a", READ_A, 2390),
    {
      id: "s1",
      kind: "tool",
      callId: "s1",
      name: "Grep",
      tool: "search",
      target: "sendCharge in services/",
    },
    {
      id: "s1-result",
      kind: "tool-result",
      callId: "s1",
      ok: true,
      summary: "14 matches in 6 files",
      output:
        "services/payments/src/charge.ts:12     const answer = await sendCharge(order)\nservices/payments/src/charge.ts:31     return sendCharge(order)\nservices/payments/src/worker.ts:44     await sendCharge(order)\n… 11 more",
    },
    ...task("k1", "created", "Charge each order once"),
    ...task("k1s", "started", "Charge each order once"),
    ...shell("g1", "git log --oneline -5 -- services/payments"),
    {
      id: "sub1",
      kind: "tool",
      callId: "sub1",
      name: "Task",
      tool: "subagent",
      detail: "codebase-locator",
      target: "Find where the bank's messages are kept and for how long",
    },
    {
      id: "sub1-a",
      kind: "tool",
      callId: "sub1-a",
      name: "Grep",
      tool: "search",
      target: "lifecycle in infra/",
      parent: "sub1",
    },
    {
      id: "sub1-a-result",
      kind: "tool-result",
      callId: "sub1-a",
      ok: true,
      summary: "3 matches",
      parent: "sub1",
    },
    {
      id: "sub1-b",
      kind: "tool",
      callId: "sub1-b",
      name: "Read",
      tool: "read",
      target: `${CWD}/infra/messages/lifecycle.tf`,
      parent: "sub1",
    },
    {
      id: "sub1-b-result",
      kind: "tool-result",
      callId: "sub1-b",
      ok: true,
      summary: "40 lines",
      parent: "sub1",
    },
    {
      id: "sub1-say",
      kind: "assistant",
      text: "The bank's messages are kept for ninety days, then deleted (infra/messages/lifecycle.tf).",
      parent: "sub1",
    },
    {
      id: "sub1-result",
      kind: "tool-result",
      callId: "sub1",
      ok: true,
      summary: "Done · 11 steps · 38 s",
    },
    {
      id: "a1",
      kind: "assistant",
      text: "I read checkout, payments and the bank's messages. The retry in `services/payments/src/charge.ts` has no key, so the bank takes it for a new payment.\n\nTwo choices need you before the Plan: how to roll out, and what happens to an order that is cancelled meanwhile.",
    },
    {
      id: "q1",
      kind: "tool",
      callId: "q1",
      name: "Bash",
      tool: "qualitylayer",
      detail: "question ask",
      target: "qualitylayer question ask",
    },
    {
      id: "q1-result",
      kind: "tool-result",
      callId: "q1",
      ok: true,
      summary: "2 questions in the Plan",
    },
    { id: "e1", kind: "turn-end", durationMs: 112_000, tokens: 38_000, at: ago(2288) },
    {
      id: "u2",
      kind: "user",
      text: "Explain how a retry and a crash stay safe.",
      at: ago(running ? 48 : 1100),
    },
    {
      id: "t2",
      kind: "thinking",
      seconds: 14,
      text: "The second opinion asked what happens when we crash right after the charge. Follow one payment through a timeout, a crash and the next worker, then put the answer into the Plan’s diagram.",
    },
    ...read("b", READ_B, running ? 40 : 1075),
    ...shell("st", "qualitylayer status --json --task demo", "status"),
    ...mcp("m1", "mcp__acme-docs__search", "idempotency keys"),
    ...task("k1d", "completed", "Charge each order once"),
    {
      id: "ed1",
      kind: "tool",
      callId: "ed1",
      name: "Edit",
      tool: "edit",
      target: PLAN,
      at: ago(running ? 30 : 1040),
    },
  ]
  // The window lists this helper itself while it runs, so the log does not draw its call a second time.
  events.push({
    id: "demo-replay-call",
    kind: "tool",
    callId: "demo-replay-call",
    name: "Task",
    tool: "subagent",
    detail: "Explore",
    target: "Find every place that closes a payment",
    at: ago(running ? 72 : 1000),
  })
  if (running) return events
  const settled: ConversationEvent[] = [
    ...events,
    {
      id: "demo-replay-call-result",
      kind: "tool-result",
      callId: "demo-replay-call",
      ok: true,
      summary: "Done · 9 steps · 1 min 12 s",
    },
    {
      id: "ed1-result",
      kind: "tool-result",
      callId: "ed1",
      ok: true,
      diff: { path: PLAN, added: 18, removed: 4, patch: PATCH },
    },
    {
      id: "v1",
      kind: "tool",
      callId: "v1",
      name: "Bash",
      tool: "qualitylayer",
      detail: "plan draft",
      target: "qualitylayer plan draft",
    },
    { id: "v1-result", kind: "tool-result", callId: "v1", ok: true, summary: "Plan validates" },
  ]
  // The agent asks before it answers: the turn has no answer and no end while the request waits.
  if (waiting) return settled
  return [
    ...settled,
    {
      id: "a2",
      kind: "assistant",
      text: "The diagram in `01-plan.md` now follows one payment through a timeout, a crash and the next worker.\n\n- The key is saved before the bank hears of it.\n- A retry sends the same key.\n- After a crash, `services/payments/src/worker.ts` asks the bank first.\n\nBoth findings are in the Plan, committed as `9ece81d`. It is ready for your approval.",
    },
    { id: "e2", kind: "turn-end", durationMs: 124_000, tokens: 41_000, at: ago(976) },
  ]
}

const WINDOWS = {
  "claude-code": 1_000_000,
  codex: 400_000,
  pi: 400_000,
  "oh-my-pi": 400_000,
  opencode: 400_000,
  cursor: 200_000,
  grok: 256_000,
  antigravity: 1_000_000,
  copilot: 200_000,
} as const

/** What each agent's session shows in the footer: its model as the agent reports it, and the context in use. */
const SESSIONS = {
  "claude-code": { model: "claude-opus-5-6", used: 180_000 },
  codex: { model: "gpt-6.3-astra", used: 331_000 },
  pi: { model: "openai-codex/gpt-6.3-astra", used: 61_000 },
  "oh-my-pi": { model: "openai-codex/gpt-6.3-astra", used: 58_000 },
  opencode: { model: "openai/gpt-6.3-astra", used: 94_000 },
  cursor: { model: "auto", used: 64_000 },
  grok: { model: "grok-4.7", used: 90_000 },
  antigravity: { model: "gemini-4-neon-high", used: 120_000 },
  copilot: { model: "claude-sonnet-5.5", used: 76_000 },
} as const

/** Pi and Oh My Pi sessions never raise a question in the demo. */
const PI_FAMILY: ReadonlySet<string> = new Set(["pi", "oh-my-pi"])

const ESTIMATES: Partial<Record<keyof typeof SESSIONS, number>> = {
  "claude-code": 0.84,
  pi: 0.31,
  opencode: 0.42,
  grok: 0.38,
}

export const demoSessionModel = (agent: keyof typeof SESSIONS): string => SESSIONS[agent].model

function usageOf(run: RunWindow): ConversationUsage | undefined {
  if (run.agent === "other") return undefined
  const claude = run.agent === "claude-code"
  const session = SESSIONS[run.agent]
  return {
    model: run.agent === "antigravity" ? (run.settings?.model ?? session.model) : session.model,
    // Cursor and Antigravity take their effort through the model ID.
    ...(run.agent === "cursor" || run.agent === "antigravity" ? {} : { effort: "high" }),
    contextWindow: WINDOWS[run.agent],
    contextUsed: session.used,
    input: claude ? 1_240_000 : 2_080_000,
    output: claude ? 48_200 : 61_700,
    cacheRead: claude ? 3_410_000 : 5_920_000,
    cacheWrite: claude ? 212_000 : 0,
    turns: 14,
    // What the session cost so far at list prices. Codex, Cursor and Antigravity have none: no price is
    // confirmed for the model, or the agent keeps tokens only.
    ...(ESTIMATES[run.agent] === undefined ? {} : { estimatedUsd: ESTIMATES[run.agent] }),
  }
}

/** Messages typed into the demonstration, by run: each adds itself and a note, and no agent reads it. */
const typed = new Map<string, ConversationEvent[]>()

/** A message belongs to the part of the story it was typed in: the next part has a session of its own. */
const typedIn = (run: RunWindow): string => `${run.id} ${placeOf(runTaskId(run))?.at ?? ""}`

/** What was typed into a window as a person pastes and presses Enter. */
export function demoMessage(run: RunWindow, input: string) {
  const text = input.replace("\x1b[200~", "").replace("\x1b[201~", "").replace(/\r$/, "").trim()
  if (!text) return
  const key = typedIn(run)
  const list = typed.get(key) ?? []
  const n = list.length / 2
  typed.set(key, [
    ...list,
    { id: `typed-${n}-u`, kind: "user", text, at: new Date().toISOString() },
    {
      id: `typed-${n}-a`,
      kind: "assistant",
      text: asksForWaitLimit(text)
        ? WAIT_LIMIT_ANSWER
        : "This demonstration runs no agent, so nothing reads this message.",
    },
  ])
}

/** Runs whose illustrated permission request the person has answered. */
const answered = new Set<string>()

/** The person answered the illustrated request: the demonstration moves on. */
export function demoAnswered(run: string) {
  answered.add(run)
}

/** Back to the start: the request waits again. */
export function demoForgetAnswers() {
  answered.clear()
}

/** Events one read of a long session carries; the rest waits behind "Show earlier". */
const PAGE_EVENTS = 300

/** A session of many short turns, a minute apart, as a very long one would hold them. */
function longSession(turns: number): ConversationEvent[] {
  return Array.from({ length: turns }, (_, n): ConversationEvent[] => [
    {
      id: `long-${n}-u`,
      kind: "user",
      text: `Question ${n + 1}: what became of payment ${n + 1}?`,
      at: ago((turns - n) * 60),
    },
    {
      id: `long-${n}-a`,
      kind: "assistant",
      text: `Answer ${n + 1}: its key in \`services/payments/src/attempts.ts\` keeps it charged once.`,
    },
  ]).flat()
}

const earlierOf = (all: readonly ConversationEvent[], first: number) => {
  const head = all[first]
  return head && first > 0
    ? { before: head.id, messages: first, ...(all[0]?.at ? { since: all[0].at } : {}) }
    : undefined
}

/** The page of a long session that ends before the event `before`, and what is left before it. */
export function demoEarlier(turns: number, before: string): ConversationPage | undefined {
  const all = longSession(turns)
  const end = all.findIndex((event) => event.id === before)
  if (end < 0) return undefined
  const start = Math.max(0, end - PAGE_EVENTS)
  const earlier = earlierOf(all, start)
  return { events: all.slice(start, end), ...(earlier ? { earlier } : {}) }
}

/** A message typed here ends the illustrated work, so the reply shows after it. */
const runningOf = (run: RunWindow) =>
  run.status === "running" && run.attention !== "waiting" && !typed.has(typedIn(run))

/**
 * What the second turn changed in the worktree, as the server's record of it would say. The Conversation
 * draws it only once that turn has ended, so the fixture can hold it from the start.
 */
export function demoTurnChanges(run: RunWindow, scene: DemoScene = {}): TurnChanges[] | undefined {
  if (run.agent === "other") return undefined
  if (scene.gallery) return galleryTurnChanges(scene.gallery)
  if (scene.turns) return []
  const file = (path: string, status: "added" | "modified", added: number, removed: number) => ({
    path,
    status,
    added,
    removed,
  })
  return [
    {
      turn: 2,
      since: ago(2288),
      at: ago(976),
      files: [
        file("docs/plans/demo/01-plan.md", "modified", 18, 4),
        file("docs/plans/demo/diagrams/retry-crash.mmd", "added", 24, 0),
        file("reviews/plan-second-opinion.md", "modified", 6, 2),
      ],
      added: 48,
      removed: 6,
      more: 0,
    },
  ]
}

export function demoConversation(
  run: RunWindow,
  after?: string,
  scene: DemoScene = {},
): ConversationSnapshot | undefined {
  if (run.agent === "other") return undefined
  const asks =
    !PI_FAMILY.has(run.agent) &&
    run.attention === "waiting" &&
    run.status === "running" &&
    !answered.has(run.id)
  const running = runningOf(run)
  const illustrated = scene.gallery ? galleryConversation(scene.gallery, scene.said) : undefined
  const long = scene.turns ? longSession(scene.turns) : undefined
  const events = [
    ...(illustrated?.events ?? long ?? session(running, asks)),
    ...(typed.get(typedIn(run)) ?? []),
  ]
  // Another part of the story is another record: the reader starts it from the top.
  const record = `demo-${scene.gallery ?? ""}${scene.said ?? ""}-`
  const cursor = `${record}${events.length}`
  const fresh = after === undefined || !after.startsWith(record)
  // A long session sends its newest events; the older ones are read on request.
  const first = long ? Math.max(0, events.length - PAGE_EVENTS) : 0
  const earlier = long ? earlierOf(events, first) : undefined
  return {
    agent: run.agent,
    source: "transcript",
    question: null,
    checklist: null,
    events: after === cursor ? [] : events.slice(first),
    ...(fresh ? { reset: true as const } : {}),
    ...(earlier && fresh ? { earlier } : {}),
    usage: usageOf(run),
    state: illustrated?.state ?? (running ? "working" : "idle"),
    cursor,
    truncated: false,
    // This native Claude fixture has linked helper history; other clients do not pretend to.
    workers:
      illustrated?.workers ??
      (run.agent === "claude-code" && running
        ? [
            {
              id: "demo-replay-worker",
              callId: "demo-replay-call",
              name: "Explore",
              task: "Find every place that closes a payment",
              activity: "Checking the bank's second message",
              startedAt: ago(72),
            },
          ]
        : []),
    ...(asks ? { approvals: [demoApproval(run.agent)] } : {}),
  }
}

export function demoWorkerConversation(
  run: RunWindow,
  worker: string,
  after?: string,
): ConversationSnapshot | undefined {
  if (run.agent !== "claude-code" || worker !== "demo-replay-worker" || run.status !== "running")
    return undefined
  const cursor = "demo-replay-worker-1"
  return {
    agent: run.agent,
    source: "transcript",
    question: null,
    checklist: null,
    state: "working",
    cursor,
    truncated: false,
    events:
      after === cursor
        ? []
        : [
            { id: "worker-request", kind: "user", text: "Find every place that closes a payment" },
            {
              id: "worker-read",
              kind: "tool",
              callId: "worker-read",
              name: "Read",
              tool: "read",
              target: "services/payments/src/bank-message.ts",
            },
            {
              id: "worker-read-result",
              kind: "tool-result",
              callId: "worker-read",
              ok: true,
              summary: "126 lines",
              output: "The bank sends charge.succeeded with the key of the payment.",
            },
            {
              id: "worker-answer",
              kind: "assistant",
              text: "The answer and the bank's message both close a payment. I am checking what a second message does next.",
            },
          ],
  }
}
