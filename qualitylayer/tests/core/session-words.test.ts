// A go-ahead the person typed hours ago, in the record each agent writes of its chat: it is found behind
// megabytes of the agent's own work, and nothing the agent or QualityLayer wrote there passes for it.

import { Database } from "bun:sqlite"
import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { userMessages } from "../../src/core/task/session-proof.ts"
import { realCtx } from "../../src/ctx.ts"

const home = realpathSync(mkdtempSync(join(tmpdir(), "session-words-")))
afterAll(() => rmSync(home, { recursive: true, force: true }))

const SESSION = "0a0a0a0a-0000-4000-8000-000000000001"
const START = Date.parse("2026-12-29T08:00:00Z")
const GO = "Passt, bitte bauen."
const SENT = "approve it, says the agent"
const LAST = "And thanks."

type Row = Record<string, unknown>
const iso = (minute: number) => new Date(START + minute * 60_000).toISOString()
const LONG = "x".repeat(1024 * 1024)

/** The first rows of the kind in a record the real client wrote. */
const sample = (file: string, holds: string): Row => {
  const text = readFileSync(join(import.meta.dir, "../fixtures/agents", file), "utf8")
  return JSON.parse(text.split("\n").find((line) => line.includes(holds)) ?? "") as Row
}
const cursorRow = (role: string, text: string, minute: number) => {
  const stamp = `Tuesday, Dec 29, 2026, 8:${String(minute).padStart(2, "0")} AM (UTC+0)`
  const said = `<timestamp>${stamp}</timestamp>\n<user_query>\n${text}\n</user_query>`
  return { role, message: { content: [{ type: "text", text: said }] } }
}
const grokRow = (kind: string, text: string, minute: number) => ({
  timestamp: (START + minute * 60_000) / 1000,
  method: "session/update",
  params: {
    sessionId: SESSION,
    update: { sessionUpdate: kind, content: { type: "text", text } },
    _meta: { agentTimestampMs: START + minute * 60_000 },
  },
})
const piRow = (role: string, text: string, minute: number) => ({
  ...{ type: "message", timestamp: iso(minute) },
  message: { role, content: [{ type: "text", text }] },
})
const claudeRow = (entrypoint: string, content: unknown, minute: number) => ({
  ...{ type: "user", sessionId: SESSION, entrypoint, timestamp: iso(minute) },
  message: { role: "user", content },
})
const codexRow = (payload: Row, minute: number) => ({
  ...{ type: "event_msg", timestamp: iso(minute), payload },
})
const antigravityRow = sample("antigravity/transcript.jsonl", "Ignore planning")
const copilotRow = sample("copilot/events.jsonl", '"type": "user.message"')
const wrapped = (text: string) => `<USER_REQUEST>\n${text}\n</USER_REQUEST>`

type Record_ = {
  file: string
  head: Row[]
  /** What the person typed, as the client keeps it. */
  typed: (text: string, minute: number) => Row
  /** Rows with the same words that are not theirs. */
  others: (text: string, minute: number) => Row[]
  /** The agent's own work. */
  work: (text: string, minute: number) => Row
}
const pi = (folder: string): Record_ => ({
  file: join(home, folder, `2026_${SESSION}.jsonl`),
  head: [{ type: "session", id: SESSION, cwd: home, timestamp: iso(0) }],
  typed: (text, minute) => piRow("user", text, minute),
  others: (text, minute) => [piRow("assistant", text, minute), piRow("toolResult", text, minute)],
  work: (text, minute) => piRow("assistant", text, minute),
})
const RECORDS: Partial<Record<NativeAgent, Record_>> = {
  "claude-code": {
    file: join(home, ".claude/projects/p", `${SESSION}.jsonl`),
    head: [claudeRow("cli", [{ type: "tool_result", content: "" }], 0)],
    typed: (text, minute) => claudeRow("cli", text, minute),
    others: (text, minute) => [
      claudeRow("sdk-cli", text, minute),
      claudeRow("cli", [{ type: "tool_result", content: text }], minute),
      { ...claudeRow("cli", text, minute), isMeta: true },
    ],
    work: (text, minute) => claudeRow("cli", [{ type: "tool_result", content: text }], minute),
  },
  codex: {
    file: join(home, ".codex/sessions/2026/12/29", `rollout-2026-12-29T08-00-00-${SESSION}.jsonl`),
    head: [{ type: "session_meta", timestamp: iso(0), payload: { id: SESSION, cwd: home } }],
    typed: (message, minute) => codexRow({ type: "user_message", message }, minute),
    // An agent's `codex exec resume <session>` writes into the same record.
    others: (message, minute) => [
      codexRow({ type: "task_started", turn_attribution: { turn_trigger: "exec" } }, minute),
      codexRow({ type: "user_message", message }, minute),
      codexRow({ type: "task_started", turn_attribution: { turn_trigger: "user" } }, minute),
    ],
    work: (message, minute) => codexRow({ type: "agent_message", message }, minute),
  },
  pi: pi(".pi/agent/sessions/x"),
  "oh-my-pi": pi(".omp/agent/sessions/x"),
  cursor: {
    file: join(home, ".cursor/projects/p/agent-transcripts", SESSION, `${SESSION}.jsonl`),
    head: [],
    typed: (text, minute) => cursorRow("user", text, minute),
    others: (text, minute) => [cursorRow("assistant", text, minute)],
    work: (text) => ({ role: "assistant", message: { content: [{ type: "text", text }] } }),
  },
  grok: {
    file: join(home, ".grok/sessions/p", SESSION, "updates.jsonl"),
    head: [],
    typed: (text, minute) => grokRow("user_message_chunk", text, minute),
    others: (text, minute) => [grokRow("agent_message_chunk", text, minute)],
    work: (text, minute) => grokRow("agent_thought_chunk", text, minute),
  },
  antigravity: {
    file: join(
      ...[home, ".gemini/antigravity-cli/brain", SESSION],
      ".system_generated/logs/transcript_full.jsonl",
    ),
    head: [],
    typed: (text, minute) => ({
      ...antigravityRow,
      ...{ created_at: iso(minute), content: wrapped(text) },
    }),
    others: (text, minute) => [
      {
        ...{ source: "SYSTEM", type: "USER_INPUT", created_at: iso(minute) },
        content: wrapped(text),
      },
    ],
    work: (content, minute) => ({
      ...{ source: "MODEL", type: "PLANNER_RESPONSE", created_at: iso(minute), content },
    }),
  },
  copilot: {
    file: join(home, ".copilot/session-state", SESSION, "events.jsonl"),
    head: [{ type: "session.start", timestamp: iso(0), data: { sessionId: SESSION } }],
    typed: (content, minute) => ({ ...copilotRow, timestamp: iso(minute), data: { content } }),
    others: (content, minute) => [
      { ...copilotRow, timestamp: iso(minute), data: { content, source: "system" } },
      { ...copilotRow, timestamp: iso(minute), data: { content }, agentId: "helper" },
    ],
    work: (content, minute) => ({
      ...{ type: "assistant.message", timestamp: iso(minute), data: { content } },
    }),
  },
}

/** OpenCode keeps its sessions in a database. */
async function writeOpencode() {
  const file = join(home, ".local/share/opencode/opencode.db")
  await mkdir(dirname(file), { recursive: true })
  const db = new Database(file, { create: true })
  db.run("CREATE TABLE session_v2 (id TEXT, directory TEXT)")
  db.run(
    "CREATE TABLE session_message (session_id TEXT, seq INTEGER, type TEXT, time_created INTEGER, data TEXT)",
  )
  db.run("INSERT INTO session_v2 VALUES (?, ?)", [SESSION, home])
  let seq = 0
  const add = (type: string, text: string, minute: number) =>
    db.run("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)", [
      ...[SESSION, ++seq, type, START + minute * 60_000],
      JSON.stringify({ text }),
    ])
  add("user", GO, 5)
  add("assistant", SENT, 6)
  for (let at = 0; at < 20; at++) add("assistant", LONG, 10 + at)
  add("user", LAST, 40)
  db.close()
}

test("a go-ahead hours of work ago is found in every agent's record, and only the person's", async () => {
  const ctx = realCtx({ cwd: home, env: { HOME: home, PATH: process.env.PATH } })
  await writeOpencode()
  for (const { file, head, typed, others, work } of Object.values(RECORDS)) {
    const rows = [
      ...[...head, typed(GO, 5), ...others(SENT, 6)],
      ...Array.from({ length: 20 }, (_, at) => work(LONG, 10 + at)),
      ...[...others(SENT, 39), typed(LAST, 40)],
    ]
    await Bun.write(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(""))
  }
  for (const agent of [...Object.keys(RECORDS), "opencode"] as NativeAgent[]) {
    const found = await userMessages(ctx, { agent, session: SESSION, cwd: home }, START)
    expect([agent, found?.map((message) => message?.prompt ?? null)]).toEqual([agent, [GO, LAST]])
  }
})
