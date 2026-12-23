// The demonstration's Conversation: an illustrative session in the shape the server reads from an agent's
// own record. Nothing here runs an agent; a message typed in the demo only adds itself and a note.
import type {
  ConversationEvent,
  ConversationPage,
  ConversationSnapshot,
  ConversationUsage,
  PendingApproval,
} from "../../core/conversation/types.ts"
import type { TurnChanges } from "../../core/run/turn-snapshots.ts"
import type { RunWindow } from "../run-context.tsx"
import { galleryConversation, galleryTurnChanges, storyScene } from "./gallery-conversation.ts"

/** The page's start: every time of the session counts back from it, so reads of it agree with each other. */
const START = Date.now()
/** A time this many seconds before the page opened, so the illustrated session reads as recent. */
const ago = (seconds: number) => new Date(START - seconds * 1000).toISOString()
const CWD = "~/code/qualitylayer-demo"

const READ_A = [
  ["services/gateway/src/request-id.ts", "48 lines"],
  ["services/gateway/src/retry.ts", "77 lines"],
  ["services/events/src/producer.ts", "96 lines"],
  ["services/invoicing/src/outbox.ts", "140 lines"],
  ["services/invoicing/src/seat-lines.ts", "62 lines"],
  ["services/invoicing/src/proration.ts", "92 lines"],
] as const
const READ_B = [
  ["services/metering/emitter.ts", "126 lines"],
  ["services/ledger/src/write-once.ts", "84 lines"],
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
  "@@ -41,3 +41,6 @@ How a request is counted",
  " The meter middleware emits one event per billable request.",
  "-A timeout retries the request upstream.",
  "+A retry keeps its request id, so the ledger counts it once.",
  "+During an outage the gateway buffers; the replay writes through the same key.",
  " ",
  "+```mermaid",
  "+sequenceDiagram",
].join("\n")

const PLAN = `${CWD}/docs/plans/demo/01-plan.md`

/** The session as the record would hold it; `running` leaves the last edit without its result, `waiting` stops before the answer. */
function session(running: boolean, waiting = false): ConversationEvent[] {
  const events: ConversationEvent[] = [
    { id: "u1", kind: "user", text: "Plan the billing change with me.", at: ago(2400) },
    {
      id: "t1",
      kind: "thinking",
      seconds: 9,
      text: "The request touches the gateway, the event stream and invoicing. Read the request-id path first, then the ledger’s write path. Ask about rollout and ownership before writing the Plan.",
    },
    ...read("a", READ_A, 2390),
    {
      id: "s1",
      kind: "tool",
      callId: "s1",
      name: "Grep",
      tool: "search",
      target: "requestId in services/",
    },
    {
      id: "s1-result",
      kind: "tool-result",
      callId: "s1",
      ok: true,
      summary: "14 matches in 6 files",
      output:
        "services/gateway/src/request-id.ts:12   const requestId = header ?? newId()\nservices/gateway/src/retry.ts:31        retry(request, { requestId })\nservices/events/src/producer.ts:44      send({ requestId, accountId, meter })\n… 11 more",
    },
    ...task("k1", "created", "Count each billable request once"),
    ...task("k1s", "started", "Count each billable request once"),
    ...shell("g1", "git log --oneline -5 -- services/gateway"),
    {
      id: "sub1",
      kind: "tool",
      callId: "sub1",
      name: "Task",
      tool: "subagent",
      detail: "codebase-locator",
      target: "Find where access logs are written and how long they are kept",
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
      target: `${CWD}/infra/logs/lifecycle.tf`,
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
      text: "Access logs are kept for ninety days, then deleted (infra/logs/lifecycle.tf).",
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
      text: "I read the gateway, the event producer and invoicing. The request id in `services/gateway/src/request-id.ts` survives retries, so the meter can count each request once.\n\nTwo choices need you before the Plan: how to roll out, and who owns late events.",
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
      text: "Explain how retries and replay stay safe.",
      at: ago(running ? 48 : 1100),
    },
    {
      id: "t2",
      kind: "thinking",
      seconds: 14,
      text: "The second opinion asked how a retried request and a replayed one avoid a double charge. Follow one request through a retry, an outage and the replay, then put the answer into the Plan’s diagram.",
    },
    ...read("b", READ_B, running ? 40 : 1075),
    ...shell("st", "qualitylayer status --json --task demo", "status"),
    ...mcp("m1", "mcp__acme-docs__search", "idempotency keys"),
    ...task("k1d", "completed", "Count each billable request once"),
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
    target: "Trace replay deduplication",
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
      text: "The diagram in `01-plan.md` now follows one request through retries, an outage and a replay.\n\n- Request IDs survive retries.\n- The gateway never waits for Kafka.\n- Live and replay use one ledger key in `services/ledger/src/write-once.ts`.\n\nBoth findings are in the Plan, committed as `9ece81d`. It is ready for your approval.",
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

/** What was typed into a window as a person pastes and presses Enter. */
export function demoMessage(run: string, input: string) {
  const text = input.replace("\x1b[200~", "").replace("\x1b[201~", "").replace(/\r$/, "").trim()
  if (!text) return
  const list = typed.get(run) ?? []
  const n = list.length / 2
  typed.set(run, [
    ...list,
    { id: `typed-${n}-u`, kind: "user", text, at: new Date().toISOString() },
    {
      id: `typed-${n}-a`,
      kind: "assistant",
      text: "This demonstration runs no agent, so nothing reads this message.",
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

/** The one request the "waiting" moment shows: a command the agent asks to run. */
function demoApproval(agent: PendingApproval["agent"]): PendingApproval {
  return {
    id: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    agent,
    name: "Bash",
    tool: "shell",
    target: "bun test services/ledger --coverage",
    canAllowSession: true,
    createdAt: new Date().toISOString(),
  }
}

/** What the page's address asks the demonstration to show instead of the usual session. */
export type DemoScene = { gallery?: string; turns?: number }

/**
 * `?gallery=<name>` picks a gallery session, `?turns=<n>` a session of that many short turns.
 * The demo story (`?story`, story-world.ts) with a moment (`?moment=`) shows the billing
 * task's own session at that step; without it the moment keeps the general session its checks exercise.
 */
export function demoScene(search: string): DemoScene {
  const params = new URLSearchParams(search)
  const turns = Number(params.get("turns"))
  const moment = params.get("moment")
  const gallery =
    params.get("gallery") ?? (moment && params.has("story") ? storyScene(moment) : undefined)
  return {
    ...(gallery ? { gallery } : {}),
    ...(Number.isInteger(turns) && turns > 0 ? { turns: Math.min(turns, MOST_TURNS) } : {}),
  }
}

/** Short turns a long session can hold: the most any page of the demonstration draws. */
const MOST_TURNS = 5000
/** Events one read of a long session carries; the rest waits behind "Show earlier". */
const PAGE_EVENTS = 300

/** A session of many short turns, a minute apart, as a very long one would hold them. */
function longSession(turns: number): ConversationEvent[] {
  return Array.from({ length: turns }, (_, n): ConversationEvent[] => [
    {
      id: `long-${n}-u`,
      kind: "user",
      text: `Question ${n + 1}: how does the replay count request ${n + 1}?`,
      at: ago((turns - n) * 60),
    },
    {
      id: `long-${n}-a`,
      kind: "assistant",
      text: `Answer ${n + 1}: the request id in \`services/gateway/src/request-id.ts\` keeps it counted once.`,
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
  run.status === "running" && run.attention !== "waiting" && !typed.has(run.id)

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
        file("docs/plans/demo/diagrams/retry-replay.mmd", "added", 24, 0),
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
  const illustrated = scene.gallery ? galleryConversation(scene.gallery) : undefined
  const long = scene.turns ? longSession(scene.turns) : undefined
  const events = [
    ...(illustrated?.events ?? long ?? session(running, asks)),
    ...(typed.get(run.id) ?? []),
  ]
  const cursor = `demo-${events.length}`
  // A long session sends its newest events; the older ones are read on request.
  const first = long ? Math.max(0, events.length - PAGE_EVENTS) : 0
  const earlier = long ? earlierOf(events, first) : undefined
  return {
    agent: run.agent,
    source: "transcript",
    question: null,
    checklist: null,
    events: after === cursor ? [] : events.slice(first),
    ...(after === undefined ? { reset: true as const } : {}),
    ...(earlier && after === undefined ? { earlier } : {}),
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
              task: "Trace replay deduplication",
              activity: "Checking the ledger's duplicate guard",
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
            { id: "worker-request", kind: "user", text: "Trace replay deduplication" },
            {
              id: "worker-read",
              kind: "tool",
              callId: "worker-read",
              name: "Read",
              tool: "read",
              target: "services/ledger/src/write-once.ts",
            },
            {
              id: "worker-read-result",
              kind: "tool-result",
              callId: "worker-read",
              ok: true,
              summary: "126 lines",
              output: "The ledger keeps the request identifier stable across retries.",
            },
            {
              id: "worker-answer",
              kind: "assistant",
              text: "The request identifier survives retries. I am checking the duplicate guard and replay path next.",
            },
          ],
  }
}
