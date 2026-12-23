import { Database } from "bun:sqlite"
import { afterEach, describe, expect, test } from "bun:test"
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cursorProjectSlug } from "../../src/core/conversation/locate.ts"
import { acceptedTurnBoundary } from "../../src/core/run/bind.ts"
import type { RunEvent } from "../../src/core/run/contracts.ts"
import { idleRunBoundary } from "../../src/core/run/idle.ts"
import { createRun, processIdentity, readRun, updateRun } from "../../src/core/run/registry.ts"
import { settleRecordedTurn } from "../../src/core/run/turn-record.ts"
import { readTurnState } from "../../src/core/run/turn-state.ts"
import { discoverAntigravitySession, watchTurnRecord } from "../../src/core/run/turn-watch.ts"
import { realCtx } from "../../src/ctx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const FIXTURES = join(import.meta.dir, "..", "fixtures", "agents")
const lines = (name: string) => readFileSync(join(FIXTURES, name), "utf8").trimEnd().split("\n")
const CURSOR_ID = "00000000-0000-4000-8000-000000000005"
const GROK_ID = "00000000-0000-7000-8000-000000000001"
const AGY_ID = "00000000-0000-4000-8000-000000000001"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})
function scratch(): string {
  const folder = mkdtempSync(join(tmpdir(), "ql-turn-record-"))
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

async function world(agent: "cursor" | "grok" | "antigravity", session?: string) {
  const fixture = await tmpRepo()
  cleanups.push(fixture.cleanup)
  const home = fixture.env.QUALITYLAYER_HOME as string
  const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
  const made = createRun(home, {
    agent,
    cwd: fixture.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: "turn-record",
    ...(session ? { nativeSession: session } : {}),
  })
  const lead = processIdentity(process.pid, "host")
  if (!lead) throw new Error("fixture identity missing")
  updateRun(home, made.id, 1, { status: "running", lead, host: lead })
  const run = () => readRun(home, made.id) as NonNullable<ReturnType<typeof readRun>>
  const settle = (since = 0) => settleRecordedTurn(ctx, home, made.id, 1, since)
  const event = (name: string, sequence: number, at: Date): RunEvent => ({
    generation: 1,
    sequence,
    at: at.toISOString(),
    nativeSession: session as string,
    event: name,
    caller: lead,
    lead: true,
    ...(name === "Stop" ? { accepted: true } : {}),
  })
  return { fixture, home, ctx, id: made.id, run, settle, event, lead }
}

describe("what each agent's own record says about its latest turn", () => {
  test("Cursor ends a turn with a trailing marker the next turn removes", () => {
    const all = lines("cursor/agent-transcript.jsonl")
    const folder = scratch()
    const file = join(folder, "t.jsonl")
    writeFileSync(file, `${all.join("\n")}\n`)
    expect(readTurnState("cursor", file)?.state).toBe("ended")
    writeFileSync(file, `${all.slice(0, -1).join("\n")}\n`)
    expect(readTurnState("cursor", file)?.state).toBe("open")
    appendFileSync(file, '{"role":"assis')
    expect(readTurnState("cursor", file)?.state).toBe("open")
    writeFileSync(file, "")
    expect(readTurnState("cursor", file)).toBeNull()
    expect(readTurnState("cursor", join(folder, "missing.jsonl"))).toBeNull()
  })

  test("Grok ends a turn with turn_completed and ignores the hook rows around it", () => {
    const all = lines("grok/updates.jsonl")
    const folder = scratch()
    const file = join(folder, "updates.jsonl")
    writeFileSync(file, `${all.join("\n")}\n`)
    const ended = readTurnState("grok", file)
    expect(ended?.state).toBe("ended")
    expect(ended?.at).toBe(1792584699 * 1000)
    const lastCompleted = all.findLastIndex((row) => row.includes('"turn_completed"'))
    const lastAnswer = all.findLastIndex((row) => row.includes('"agent_message_chunk"'))
    writeFileSync(file, `${all.slice(0, lastCompleted).join("\n")}\n`)
    expect(readTurnState("grok", file)?.state).toBe("open")
    writeFileSync(file, `${all.slice(0, lastAnswer + 1).join("\n")}\n`)
    expect(readTurnState("grok", file)?.state).toBe("open")
  })

  test("Antigravity ends a turn with an answer that calls no tool", () => {
    const all = lines("antigravity/transcript.jsonl")
    const folder = scratch()
    const file = join(folder, "transcript.jsonl")
    writeFileSync(file, `${all.join("\n")}\n`)
    const ended = readTurnState("antigravity", file)
    expect(ended?.state).toBe("ended")
    expect(ended?.at).toBe(Date.parse("2026-10-21T12:20:21Z"))
    writeFileSync(file, `${all.slice(0, -1).join("\n")}\n`)
    expect(readTurnState("antigravity", file)?.state).toBe("open")
    const calling = JSON.stringify({
      step_index: 11,
      type: "PLANNER_RESPONSE",
      content: "reading",
      tool_calls: [{ name: "view_file", args: {} }],
      created_at: "2026-10-21T12:21:00Z",
    })
    writeFileSync(file, `${all.join("\n")}\n${calling}\n`)
    expect(readTurnState("antigravity", file)?.state).toBe("open")
  })

  test("a record far larger than the tail is read by its tail only", () => {
    const folder = scratch()
    const file = join(folder, "t.jsonl")
    const filler = `${JSON.stringify({ role: "assistant", message: { content: "x".repeat(1000) } })}\n`
    writeFileSync(file, filler.repeat(6000))
    appendFileSync(file, '{"type":"turn_ended","status":"success"}\n')
    expect(readTurnState("cursor", file)?.state).toBe("ended")
  })
})

describe("a turn the hooks did not report is written into the run from the record", () => {
  test("a turn that already ended is written as a prompt and an accepted stop, once", async () => {
    const w = await world("cursor", CURSOR_ID)
    const file = join(
      w.fixture.home,
      ".cursor",
      "projects",
      cursorProjectSlug(w.fixture.repo),
      "agent-transcripts",
      CURSOR_ID,
      `${CURSOR_ID}.jsonl`,
    )
    mkdirSync(join(file, ".."), { recursive: true })
    copyFileSync(join(FIXTURES, "cursor", "agent-transcript.jsonl"), file)
    expect(w.settle()).toEqual(["UserPromptSubmit", "Stop"])
    const run = w.run()
    expect(run.runEvents?.map((row) => [row.event, row.lead, row.accepted])).toEqual([
      ["UserPromptSubmit", true, undefined],
      ["Stop", true, true],
    ])
    expect(acceptedTurnBoundary(run)).toBe(true)
    expect(idleRunBoundary(run)).toBe(2)
    expect(w.settle()).toEqual([])
  })

  test("a turn that is open is a prompt, and its end is the stop", async () => {
    const w = await world("cursor", CURSOR_ID)
    const dir = join(
      w.fixture.home,
      ".cursor",
      "projects",
      cursorProjectSlug(w.fixture.repo),
      "agent-transcripts",
      CURSOR_ID,
    )
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${CURSOR_ID}.jsonl`)
    const all = lines("cursor/agent-transcript.jsonl")
    writeFileSync(file, `${all.slice(0, -1).join("\n")}\n`)
    expect(w.settle()).toEqual(["UserPromptSubmit"])
    expect(acceptedTurnBoundary(w.run())).toBe(false)
    expect(w.settle()).toEqual([])
    appendFileSync(file, `${all.at(-1)}\n`)
    expect(w.settle()).toEqual(["Stop"])
    expect(acceptedTurnBoundary(w.run())).toBe(true)
  })

  test("a turn a hook already reported is not written again, but a later one it missed is", async () => {
    const w = await world("cursor", CURSOR_ID)
    const dir = join(
      w.fixture.home,
      ".cursor",
      "projects",
      cursorProjectSlug(w.fixture.repo),
      "agent-transcripts",
      CURSOR_ID,
    )
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${CURSOR_ID}.jsonl`)
    copyFileSync(join(FIXTURES, "cursor", "agent-transcript.jsonl"), file)
    updateRun(w.home, w.id, 1, {
      eventSequence: 2,
      lastPrompt: { generation: 1, sequence: 1 },
      runEvents: [w.event("UserPromptSubmit", 1, new Date()), w.event("Stop", 2, new Date())],
    })
    expect(w.settle()).toEqual([])
    expect(w.run().runEvents).toHaveLength(2)
    const hourAgo = new Date(Date.now() - 3_600_000)
    updateRun(w.home, w.id, 1, {
      runEvents: [w.event("UserPromptSubmit", 1, hourAgo), w.event("Stop", 2, hourAgo)],
    })
    expect(w.settle()).toEqual(["UserPromptSubmit", "Stop"])
    expect(w.run().eventSequence).toBe(4)
  })

  test("a record older than the host is a session that was resumed, not a turn that ended", async () => {
    const w = await world("cursor", CURSOR_ID)
    const dir = join(
      w.fixture.home,
      ".cursor",
      "projects",
      cursorProjectSlug(w.fixture.repo),
      "agent-transcripts",
      CURSOR_ID,
    )
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${CURSOR_ID}.jsonl`)
    copyFileSync(join(FIXTURES, "cursor", "agent-transcript.jsonl"), file)
    utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    expect(w.settle(Date.now())).toEqual([])
    expect(w.run().runEvents ?? []).toEqual([])
  })

  test("nothing is written for a run that is not running, has no session or has no record yet", async () => {
    const w = await world("cursor")
    expect(w.settle()).toEqual([])
    const bound = await world("cursor", CURSOR_ID)
    expect(bound.settle()).toEqual([])
    updateRun(bound.home, bound.id, 1, { status: "stopped" })
    expect(bound.settle()).toEqual([])
  })

  test("Grok's and Antigravity's records are found where their agents keep them", async () => {
    const grok = await world("grok", GROK_ID)
    const sessions = join(
      grok.fixture.home,
      ".grok",
      "sessions",
      encodeURIComponent(grok.fixture.repo),
      GROK_ID,
    )
    mkdirSync(sessions, { recursive: true })
    copyFileSync(join(FIXTURES, "grok", "updates.jsonl"), join(sessions, "updates.jsonl"))
    expect(grok.settle()).toEqual(["UserPromptSubmit", "Stop"])
    const agy = await world("antigravity", AGY_ID)
    const logs = join(
      agy.fixture.home,
      ".gemini",
      "antigravity-cli",
      "brain",
      AGY_ID,
      ".system_generated",
      "logs",
    )
    mkdirSync(logs, { recursive: true })
    copyFileSync(join(FIXTURES, "antigravity", "transcript.jsonl"), join(logs, "transcript.jsonl"))
    expect(agy.settle()).toEqual(["UserPromptSubmit", "Stop"])
    expect(acceptedTurnBoundary(agy.run())).toBe(true)
  })
})

describe("watching the record", () => {
  test("a turn that ends after the host started is written once the record is quiet", async () => {
    const w = await world("cursor", CURSOR_ID)
    const dir = join(
      w.fixture.home,
      ".cursor",
      "projects",
      cursorProjectSlug(w.fixture.repo),
      "agent-transcripts",
      CURSOR_ID,
    )
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${CURSOR_ID}.jsonl`)
    const all = lines("cursor/agent-transcript.jsonl")
    writeFileSync(file, `${all.join("\n")}\n`)
    utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    const watcher = watchTurnRecord({
      ctx: w.ctx,
      home: w.home,
      id: w.id,
      generation: 1,
      quietMs: 60,
    })
    cleanups.push(() => watcher.dispose())
    await Bun.sleep(200)
    expect(w.run().runEvents ?? []).toEqual([])
    appendFileSync(file, `${all.at(-3)}\n${all.at(-2)}\n{"type":"turn_ended","status":"success"}\n`)
    const end = Date.now() + 20_000
    while ((w.run().runEvents?.length ?? 0) < 2 && Date.now() < end) await Bun.sleep(25)
    expect(w.run().runEvents?.map((row) => row.event)).toEqual(["UserPromptSubmit", "Stop"])
    expect(acceptedTurnBoundary(w.run())).toBe(true)
  })

  test("a record that does not exist yet is searched for, then watched once it does", async () => {
    const w = await world("cursor", CURSOR_ID)
    // The first search is already waiting when the record appears, and `changed()` leaves a waiting
    // search alone, so it is the search itself that finds the record. Its interval is shortened like
    // the quiet period: at the default 3 s the write landed at about 3.05 s of the 4 s allowed, and a
    // runner that stalled the process for a second missed it.
    const watcher = watchTurnRecord({
      ctx: w.ctx,
      home: w.home,
      id: w.id,
      generation: 1,
      quietMs: 40,
      searchMs: 40,
    })
    cleanups.push(() => watcher.dispose())
    const dir = join(
      w.fixture.home,
      ".cursor",
      "projects",
      cursorProjectSlug(w.fixture.repo),
      "agent-transcripts",
      CURSOR_ID,
    )
    mkdirSync(dir, { recursive: true })
    // Linux stamps a file from a clock that can run a few milliseconds behind Date.now(): a record
    // written in the same millisecond as the watcher started reads as older than the host, a
    // resumed session, and no turn is written. An agent writes its record seconds after its host.
    await Bun.sleep(20)
    writeFileSync(
      join(dir, `${CURSOR_ID}.jsonl`),
      '{"role":"user","message":{"content":[{"type":"text","text":"go"}]}}\n',
    )
    const end = Date.now() + 20_000
    while ((w.run().runEvents?.length ?? 0) < 1 && Date.now() < end) await Bun.sleep(25)
    expect(w.run().runEvents?.map((row) => row.event)).toEqual(["UserPromptSubmit"])
  })
})

describe("finding the conversation Antigravity made", () => {
  const summaries = (home: string) => {
    const dir = join(home, ".gemini", "antigravity-cli")
    mkdirSync(dir, { recursive: true })
    const db = new Database(join(dir, "conversation_summaries.db"))
    db.exec(
      "CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, last_modified_time text NOT NULL, workspace_uris text NOT NULL, parent_conversation_id text NOT NULL DEFAULT '')",
    )
    return {
      add(id: string, uri: string, changed: Date, parent = "") {
        db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?)").run(
          id,
          `${changed.toISOString().replace("T", " ").replace("Z", "")}000+00:00`,
          JSON.stringify([uri]),
          parent,
        )
      },
      close: () => db.close(),
    }
  }

  test("one top-level conversation in the folder that changed since the host started is the session", async () => {
    const w = await world("antigravity")
    const db = summaries(w.fixture.home)
    const uri = `file://${w.fixture.repo}`
    db.add("11111111-1111-4111-8111-111111111111", uri, new Date(Date.now() - 3_600_000))
    db.add("22222222-2222-4222-8222-222222222222", "file:///elsewhere", new Date())
    db.add(
      "33333333-3333-4333-8333-333333333333",
      uri,
      new Date(),
      "11111111-1111-4111-8111-111111111111",
    )
    expect(discoverAntigravitySession(w.ctx, w.run(), Date.now() - 60_000)).toBeNull()
    db.add("44444444-4444-4444-8444-444444444444", uri, new Date())
    expect(discoverAntigravitySession(w.ctx, w.run(), Date.now() - 60_000)).toBe(
      "44444444-4444-4444-8444-444444444444",
    )
    db.add("55555555-5555-4555-8555-555555555555", uri, new Date())
    expect(discoverAntigravitySession(w.ctx, w.run(), Date.now() - 60_000)).toBeNull()
    db.close()
  })

  test("a conversation another run holds is not claimed", async () => {
    const w = await world("antigravity")
    const other = createRun(w.home, {
      agent: "antigravity",
      cwd: w.fixture.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "other",
      nativeSession: "66666666-6666-4666-8666-666666666666",
    })
    expect(other.id).not.toBe(w.id)
    const db = summaries(w.fixture.home)
    db.add("66666666-6666-4666-8666-666666666666", `file://${w.fixture.repo}`, new Date())
    expect(discoverAntigravitySession(w.ctx, w.run(), Date.now() - 60_000)).toBeNull()
    db.close()
  })

  test("no database means no session", async () => {
    const w = await world("antigravity")
    expect(discoverAntigravitySession(w.ctx, w.run(), 0)).toBeNull()
  })
})
