import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { claudeProjectSlug, locateRecord } from "../../src/core/conversation/locate.ts"
import {
  type ConversationDeps,
  clearConversationCache,
  conversationCacheSize,
  IDLE_MS,
  type JsonlMapper,
  MAX_ENTRIES,
  type NativeRun,
  readConversation,
  STOPPED_IDLE_MS,
} from "../../src/core/conversation/service.ts"
import { CONVERSATION_LIMITS, type ConversationEvent } from "../../src/core/conversation/types.ts"
import { LIVE_DIR } from "../../src/core/live/record.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"

const SESSION = "0a1b2c3d-4e5f-6789-abcd-ef0123456789"
const roots: string[] = []

function setup(env: Record<string, string> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-conversation-")))
  roots.push(root)
  const home = join(root, "home")
  const cwd = join(root, "work", "my_repo")
  mkdirSync(home, { recursive: true })
  mkdirSync(cwd, { recursive: true })
  const ctx = realCtx({ cwd, env: { HOME: home, PATH: process.env.PATH ?? "", ...env } })
  return { root, home, cwd, ctx }
}

/** The same context with a clock the test moves. */
function timed(ctx: Ctx, at: { now: number }): Ctx {
  return { ...ctx, clock: { now: () => at.now, sleep: ctx.clock.sleep } }
}

function run(cwd: string, over: Partial<RunRecord> = {}): NativeRun {
  return {
    id: "a1b2c3",
    agent: "claude-code",
    cwd,
    purpose: { kind: "terminal" },
    generation: 1,
    status: "running",
    startedAt: "2026-10-16T10:00:00.000Z",
    updatedAt: "2026-10-16T10:00:00.000Z",
    idempotencyKey: "k",
    startPhase: "ready",
    nativeSession: SESSION,
    ...over,
  } as NativeRun
}

function put(path: string, text = "") {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}

const line = (id: string, text = id) => `${JSON.stringify({ id, text })}\n`

/** A reader that turns `{id, text}` lines into assistant events and records what it was handed. */
function fake(seen: string[] = []): JsonlMapper {
  return {
    state: () => ({ lines: 0 }),
    map: (lines, state) => {
      seen.push(lines)
      const s = state as { lines: number }
      const events: ConversationEvent[] = []
      for (const text of lines.split("\n")) {
        if (text === "") continue
        let row: { id: string; text: string; kind?: "turn-end" | "compaction" | "local" }
        try {
          row = JSON.parse(text)
        } catch {
          continue
        }
        s.lines++
        events.push(
          row.kind === "local"
            ? { id: row.id, kind: "user", text: "/compact", local: true }
            : row.kind !== undefined
              ? { id: row.id, kind: row.kind }
              : { id: row.id, kind: "assistant", text: row.text },
        )
      }
      return {
        events,
        usage: { input: s.lines, output: 0, cacheRead: 0, cacheWrite: 0, turns: s.lines },
        state: s,
      }
    },
  }
}

const noDatabase: ConversationDeps["opencode"] = () => null
const depsOf = (
  mapper: JsonlMapper,
  opencode: ConversationDeps["opencode"] = noDatabase,
): ConversationDeps => ({
  jsonl: {
    "claude-code": mapper,
    codex: mapper,
    pi: mapper,
    "oh-my-pi": mapper,
    cursor: mapper,
    grok: mapper,
    copilot: mapper,
    antigravity: mapper,
  },
  opencode,
})

beforeEach(() => clearConversationCache())
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test("current tasks and questions survive row eviction and unchanged cursors, then clear on reset or session change", () => {
  const { home, cwd, ctx } = setup()
  const native = run(cwd)
  const path = join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`)
  const record = (value: unknown) => `${JSON.stringify(value)}\n`
  const call = (id: string, name: string, input: unknown) =>
    record({
      type: "assistant",
      uuid: id,
      message: { content: [{ type: "tool_use", id, name, input }] },
    })
  put(
    path,
    call("list", "TodoWrite", {
      todos: [{ content: "Keep native progress", status: "in_progress" }],
    }) +
      record({
        type: "user",
        uuid: "result",
        message: { content: [{ type: "tool_result", tool_use_id: "list", content: "ok" }] },
      }) +
      call("picker", "AskUserQuestion", {
        questions: [
          { header: "Next", question: "Continue?", options: [{ label: "Yes" }, { label: "No" }] },
        ],
      }),
  )
  const first = readConversation(ctx, native)
  expect(first.checklist?.items[0]?.text).toBe("Keep native progress")
  expect(first.question?.id).toBe("picker")
  appendFileSync(
    path,
    Array.from({ length: 1600 }, (_, i) =>
      record({
        type: "assistant",
        uuid: `later-${i}`,
        message: { content: [{ type: "text", text: "more" }] },
      }),
    ).join(""),
  )
  const evicted = readConversation(ctx, native, first.cursor)
  expect(evicted.events.some((event) => event.kind === "tool")).toBe(false)
  const unchanged = readConversation(ctx, native, evicted.cursor)
  expect(unchanged.events).toEqual([])
  expect(unchanged.checklist).toEqual(first.checklist)
  expect(unchanged.question).toEqual(first.question)
  writeFileSync(
    path,
    record({
      type: "assistant",
      uuid: "reset",
      message: { content: [{ type: "text", text: "new" }] },
    }),
  )
  const reset = readConversation(ctx, native, unchanged.cursor)
  expect(reset.checklist).toBeNull()
  expect(reset.question).toBeNull()
  const switched = readConversation(ctx, {
    ...native,
    nativeSession: "1a1b2c3d-4e5f-6789-abcd-ef0123456789",
  })
  expect(switched.checklist).toBeNull()
  expect(switched.question).toBeNull()
})

test.each([true, false])(
  "a partial transcript read preserves question availability until caught up (answered=%s)",
  (answered) => {
    const { home, cwd, ctx } = setup()
    const native = run(cwd)
    const path = join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`)
    const row = (value: unknown) => `${JSON.stringify(value)}\n`
    put(
      path,
      row({
        type: "assistant",
        uuid: "tasks",
        message: {
          content: [
            {
              type: "tool_use",
              id: "list",
              name: "TodoWrite",
              input: { todos: [{ content: "Only observed so far", status: "pending" }] },
            },
          ],
        },
      }) +
        row({
          type: "user",
          uuid: "done",
          message: { content: [{ type: "tool_result", tool_use_id: "list", content: "ok" }] },
        }) +
        row({
          type: "assistant",
          uuid: "ask",
          message: {
            content: [
              {
                type: "tool_use",
                id: "picker",
                name: "AskUserQuestion",
                input: {
                  questions: [
                    { header: "Next", question: "Continue?", options: [{ label: "Yes" }] },
                  ],
                },
              },
            ],
          },
        }) +
        row({ type: "bookkeeping", ignored: "x".repeat(4 * 1024 * 1024) }) +
        (answered
          ? row({
              type: "user",
              uuid: "answered",
              message: { content: [{ type: "tool_result", tool_use_id: "picker", content: "" }] },
            })
          : ""),
    )
    const first = readConversation(ctx, native)
    expect(first.hasMore).toBe(true)
    expect(first.checklist?.coverage).toBe("incomplete")
    expect(first.question?.answerable).toBe(false)
    expect(first.question?.availability).toBe("catching-up")
    const caughtUp = readConversation(ctx, native, first.cursor)
    expect(caughtUp.checklist?.coverage).toBe("snapshot")
    if (answered) expect(caughtUp.question).toBeNull()
    else {
      expect(caughtUp.question).toMatchObject({
        id: first.question?.id,
        answerable: true,
        availability: "ready",
      })
      expect(caughtUp.question?.questions).toEqual(first.question?.questions)
    }
  },
)

test("Codex update_plan remains current after its rows are evicted and an unchanged-cursor read", () => {
  const { home, cwd, ctx } = setup()
  const native = run(cwd, { agent: "codex" })
  const row = (payload: unknown) => `${JSON.stringify({ type: "response_item", payload })}\n`
  const plan = [{ step: "🐈".repeat(1200), status: "in_progress" }]
  const path = put(
    join(
      home,
      ".codex",
      "sessions",
      "2026",
      "10",
      "16",
      `rollout-2026-10-16T10-00-00-${SESSION}.jsonl`,
    ),
    row({
      type: "function_call",
      name: "update_plan",
      call_id: "plan",
      arguments: JSON.stringify({ plan }),
    }) + row({ type: "function_call_output", call_id: "plan", output: "Plan updated" }),
  )
  const first = readConversation(ctx, native)
  expect(first.checklist?.items[0]?.text).toBe(plan[0]?.step)
  appendFileSync(
    path,
    Array.from({ length: 1600 }, (_, i) =>
      row({
        type: "message",
        role: "assistant",
        id: `later-${i}`,
        content: [{ type: "output_text", text: "more" }],
      }),
    ).join(""),
  )
  const evicted = readConversation(ctx, native, first.cursor)
  expect(evicted.truncated).toBe(true)
  expect(evicted.events.some((event) => event.kind === "tool")).toBe(false)
  const unchanged = readConversation(ctx, native, evicted.cursor)
  expect(unchanged.events).toEqual([])
  expect(unchanged.checklist).toEqual(first.checklist)
  expect(unchanged.question).toBeNull()
})

test("Claude Code: the folder name keeps letters and digits and the hook's recorded path wins", () => {
  const { home, cwd, ctx, root } = setup()
  expect(claudeProjectSlug("/Users/max/my_repo.v2")).toBe("-Users-max-my-repo-v2")
  expect(locateRecord(ctx, run(cwd))).toBeNull()
  const own = put(join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`))
  expect(locateRecord(ctx, run(cwd))).toEqual({ kind: "jsonl", path: own })
  // A transcript the hook saw elsewhere is the one it recorded, not a guess.
  const recorded = put(join(home, ".claude", "projects", "other-folder", `${SESSION}.jsonl`))
  const runtime = join(root, "runtime")
  put(
    join(runtime, LIVE_DIR, keyOf(SESSION), "process.json"),
    JSON.stringify({
      pid: 1,
      agent: "claude-code",
      transcript: recorded,
      at: 1,
      sessionId: SESSION,
    }),
  )
  expect(locateRecord(ctx, run(cwd, { taskRuntimeDir: runtime }))).toEqual({
    kind: "jsonl",
    path: recorded,
  })
  // A recorded path outside the agent's own folders is not read.
  put(
    join(runtime, LIVE_DIR, keyOf(SESSION), "process.json"),
    JSON.stringify({ pid: 1, transcript: join(root, "elsewhere", `${SESSION}.jsonl`) }),
  )
  expect(locateRecord(ctx, run(cwd, { taskRuntimeDir: runtime }))).toEqual({
    kind: "jsonl",
    path: own,
  })
})

test("Claude Code: CLAUDE_CONFIG_DIR moves the projects folder, a long path is found by its session", () => {
  const config = join(tmpdir(), `ql-claude-config-${process.pid}`)
  const { cwd, ctx } = setup({ CLAUDE_CONFIG_DIR: config })
  roots.push(config)
  const file = put(join(config, "projects", "shortened-hash-folder", `${SESSION}.jsonl`))
  expect(locateRecord(ctx, run(cwd))).toEqual({ kind: "jsonl", path: file })
})

test("Codex: the rollout is looked for from the start day forward, a few days only", () => {
  const { home, cwd, ctx } = setup()
  const name = `rollout-2026-10-17T08-00-00-${SESSION}.jsonl`
  const sessions = join(home, ".codex", "sessions")
  expect(locateRecord(ctx, run(cwd, { agent: "codex" }))).toBeNull()
  put(join(sessions, "2026", "10", "30", name))
  expect(locateRecord(ctx, run(cwd, { agent: "codex" }))).toBeNull()
  const near = put(join(sessions, "2026", "10", "17", name))
  expect(locateRecord(ctx, run(cwd, { agent: "codex" }))).toEqual({ kind: "jsonl", path: near })
})

test("Pi and OpenCode: Pi's session folder and the OpenCode database", () => {
  const { home, cwd, ctx } = setup()
  const folder = join(
    home,
    ".pi",
    "agent",
    "sessions",
    `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`,
  )
  const pi = put(join(folder, `2026-10-16T10-00-00-000Z_${SESSION}.jsonl`))
  expect(locateRecord(ctx, run(cwd, { agent: "pi" }))).toEqual({ kind: "jsonl", path: pi })
  const database = join(home, ".local", "share", "opencode", "opencode.db")
  expect(locateRecord(ctx, run(cwd, { agent: "opencode" }))).toBeNull()
  put(database)
  expect(locateRecord(ctx, run(cwd, { agent: "opencode" }))).toEqual({
    kind: "sqlite",
    path: database,
    session: SESSION,
  })
})

test("a live Pi process becomes idle after native stop and works again on the next user or tool turn", () => {
  const { home, cwd, ctx } = setup()
  const native = run(cwd, { agent: "pi" })
  const folder = join(
    home,
    ".pi",
    "agent",
    "sessions",
    `--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`,
  )
  const row = (id: string, message: unknown) =>
    `${JSON.stringify({ type: "message", id, timestamp: "2026-11-03T21:32:00.890Z", message })}\n`
  const path = put(
    join(folder, `2026-11-03T21-30-52-236Z_${SESSION}.jsonl`),
    row("tool", {
      role: "assistant",
      stopReason: "toolUse",
      content: [
        {
          type: "toolCall",
          id: "memory-read",
          name: "memory_read",
          arguments: { id: "synthetic-repo-lesson" },
        },
      ],
    }),
  )
  expect(readConversation(ctx, native).state).toBe("working")
  appendFileSync(
    path,
    row("native-final", {
      role: "assistant",
      stopReason: "stop",
      content: [
        { type: "thinking", thinking: "The fixture record was read." },
        { type: "text", text: "Saved the repository marker and read it back." },
      ],
    }),
  )
  const done = readConversation(ctx, native)
  expect(done.state).toBe("idle")
  expect(done.events.at(-1)).toMatchObject({ id: "native-final:end", kind: "turn-end" })
  expect(native.status).toBe("running")
  appendFileSync(
    path,
    row("next-user", { role: "user", content: [{ type: "text", text: "Read it again." }] }),
  )
  expect(readConversation(ctx, native).state).toBe("working")
  appendFileSync(
    path,
    row("intermediate", { role: "assistant", content: [{ type: "text", text: "Reading." }] }),
  )
  expect(readConversation(ctx, native).state).toBe("working")
  appendFileSync(
    path,
    row("next-tool", {
      role: "assistant",
      stopReason: "toolUse",
      content: [
        {
          type: "toolCall",
          id: "again",
          name: "memory_read",
          arguments: { id: "synthetic-repo-lesson" },
        },
      ],
    }),
  )
  expect(readConversation(ctx, native).state).toBe("working")
})

test("no session yet, another agent or a path-shaped session id: nothing to find", () => {
  const { home, cwd, ctx } = setup()
  put(join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`))
  expect(locateRecord(ctx, run(cwd, { nativeSession: undefined }))).toBeNull()
  expect(locateRecord(ctx, { ...run(cwd), agent: "other" })).toBeNull()
  expect(locateRecord(ctx, run(cwd, { nativeSession: "../../etc/passwd" }))).toBeNull()
})

test("reads only the new bytes and keeps a torn last line until it is whole", () => {
  const { home, cwd, ctx } = setup()
  const path = put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    line("e1") + line("e2") + line("e3").slice(0, 8),
  )
  const seen: string[] = []
  const deps = depsOf(fake(seen))
  const first = readConversation(ctx, run(cwd), undefined, deps)
  expect(first.source).toBe("transcript")
  expect(first.events.map((e) => e.id)).toEqual(["e1", "e2"])
  expect(first.usage?.turns).toBe(2)
  expect(first.truncated).toBe(false)
  // Nothing changed: no read, no events, the same cursor.
  const quiet = readConversation(ctx, run(cwd), first.cursor, deps)
  expect(quiet.events).toEqual([])
  expect(quiet.cursor).toBe(first.cursor)
  expect(seen).toHaveLength(1)
  appendFileSync(path, `${line("e3").slice(8)}${line("e4")}`)
  const next = readConversation(ctx, run(cwd), first.cursor, deps)
  expect(next.events.map((e) => e.id)).toEqual(["e3", "e4"])
  expect(seen[1]).toBe(line("e3") + line("e4"))
  expect(next.cursor).not.toBe(first.cursor)
  // A full read from no cursor returns everything.
  expect(readConversation(ctx, run(cwd), undefined, deps).events).toHaveLength(4)
})

test("a cursor from another generation, another cache or nowhere returns everything", () => {
  const { home, cwd, ctx } = setup()
  put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    line("e1") + line("e2"),
  )
  const deps = depsOf(fake())
  const first = readConversation(ctx, run(cwd), undefined, deps)
  for (const stale of ["garbage", "", "1.zzzz.1", "2.x.1", `1.${first.cursor.split(".")[1]}.99`])
    expect(readConversation(ctx, run(cwd), stale, deps).events).toHaveLength(2)
  // A new generation of the run is a new cache: the old cursor does not fit it.
  const resumed = readConversation(ctx, run(cwd, { generation: 2 }), first.cursor, deps)
  expect(resumed.events).toHaveLength(2)
  expect(resumed.cursor.startsWith("2.")).toBe(true)
  expect(conversationCacheSize()).toBe(1)
  // After the cache is lost, the same cursor reads as a reset.
  clearConversationCache()
  const rebuilt = readConversation(ctx, run(cwd, { generation: 2 }), resumed.cursor, deps)
  expect(rebuilt.events).toHaveLength(2)
})

test("a shorter or replaced file starts the reading over", () => {
  const { home, cwd, ctx } = setup()
  const path = put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    line("a1") + line("a2") + line("a3"),
  )
  const deps = depsOf(fake())
  const first = readConversation(ctx, run(cwd), undefined, deps)
  expect(first.events).toHaveLength(3)
  writeFileSync(path, line("b1"))
  const reset = readConversation(ctx, run(cwd), first.cursor, deps)
  expect(reset.events.map((e) => e.id)).toEqual(["b1"])
  expect(reset.usage?.turns).toBe(1)
  // Replaced by a file of the same size under another inode.
  const previous = statSync(path)
  const replacement = `${path}.replacement`
  writeFileSync(replacement, line("c1"))
  expect(statSync(replacement).ino).not.toBe(previous.ino)
  expect(statSync(replacement).size).toBe(previous.size)
  renameSync(replacement, path)
  const replaced = readConversation(ctx, run(cwd), reset.cursor, deps)
  expect(replaced.events.map((e) => e.id)).toEqual(["c1"])
})

test("keeps the newest events and says older ones were dropped", () => {
  const { home, cwd, ctx } = setup()
  const total = CONVERSATION_LIMITS.events + 100
  put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    Array.from({ length: total }, (_, i) => line(`e${i}`)).join(""),
  )
  const snapshot = readConversation(ctx, run(cwd), undefined, depsOf(fake()))
  expect(snapshot.truncated).toBe(true)
  expect(snapshot.events).toHaveLength(CONVERSATION_LIMITS.events)
  expect(snapshot.events[0]?.id).toBe("e100")
  expect(snapshot.events.at(-1)?.id).toBe(`e${total - 1}`)
})

test("a large record is read in capped chunks over several calls", () => {
  const { home, cwd, ctx } = setup()
  const filler = "x".repeat(10_000)
  const count = Math.ceil((CONVERSATION_LIMITS.readBytes * 2.5) / (filler.length + 40))
  put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    Array.from({ length: count }, (_, i) => line(`e${i}`, filler)).join(""),
  )
  const seen: string[] = []
  const deps = depsOf(fake(seen))
  let cursor: string | undefined
  let events = 0
  let calls = 0
  while (calls < 10) {
    calls++
    const snapshot = readConversation(ctx, run(cwd), cursor, deps)
    if (calls === 1) {
      expect(snapshot.hasMore).toBe(true)
      expect(snapshot.usage?.settingsUnknown).toEqual(["model", "effort"])
    }
    expect(Buffer.byteLength(seen.at(-1) ?? "")).toBeLessThanOrEqual(CONVERSATION_LIMITS.readBytes)
    events += snapshot.events.length
    if (cursor === snapshot.cursor) break
    cursor = snapshot.cursor
  }
  expect(calls).toBeGreaterThan(2)
  expect(events).toBe(count)
  expect(readConversation(ctx, run(cwd), cursor, deps).hasMore).toBeUndefined()
})

test("a missing, unreadable or garbled record gives an empty answer, never an error", () => {
  const { home, cwd, ctx: real } = setup()
  const at = { now: 1_000_000 }
  const ctx = timed(real, at)
  const deps = depsOf(fake())
  const none = readConversation(ctx, run(cwd, { nativeSession: undefined }), undefined, deps)
  expect(none).toMatchObject({ source: "none", events: [], truncated: false })
  expect(readConversation(ctx, run(cwd), undefined, deps).source).toBe("none")
  at.now += 10_000
  // A reader that throws leaves those lines out and the next ones still count.
  const path = put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    "not json at all\n",
  )
  const inner = fake()
  const throwing: JsonlMapper = {
    state: inner.state,
    map: (lines, state) => {
      if (lines.includes("not json")) throw new Error("garbled")
      return inner.map(lines, state)
    },
  }
  const broken = readConversation(ctx, run(cwd), undefined, depsOf(throwing))
  expect(broken).toMatchObject({ source: "transcript", events: [] })
  appendFileSync(path, line("ok"))
  const next = readConversation(ctx, run(cwd), broken.cursor, depsOf(throwing))
  expect(next.events.map((e) => e.id)).toEqual(["ok"])
})

test("a record that appears later is found at the next search, not on every poll", () => {
  const { home, cwd, ctx } = setup()
  const at = { now: 1_000_000 }
  const clocked = timed(ctx, at)
  const deps = depsOf(fake())
  expect(readConversation(clocked, run(cwd), undefined, deps).source).toBe("none")
  put(join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`), line("late"))
  at.now += 100
  expect(readConversation(clocked, run(cwd), undefined, deps).source).toBe("none")
  at.now += 5_000
  const found = readConversation(clocked, run(cwd), undefined, deps)
  expect(found.source).toBe("transcript")
  expect(found.events.map((e) => e.id)).toEqual(["late"])
})

test.each(["running", "stopped"] as const)(
  "the first observed Codex session exposes its saved reply immediately (%s)",
  (status) => {
    const { home, cwd, ctx: real } = setup()
    const at = { now: 1_000_000 }
    const ctx = timed(real, at)
    const native = run(cwd, { agent: "codex", nativeSession: undefined })
    const opening = readConversation(ctx, native)
    expect(opening).toMatchObject({ source: "none", events: [] })
    put(
      join(home, ".codex", "sessions", "2026", "10", "16", `rollout-${SESSION}.jsonl`),
      `${JSON.stringify({
        type: "response_item",
        payload: {
          id: "saved-reply",
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "The native reply is saved." }],
        },
      })}\n`,
    )
    at.now += 100
    const observed = readConversation(
      ctx,
      { ...native, nativeSession: SESSION, status },
      opening.cursor,
    )
    expect(observed.source).toBe("transcript")
    expect(observed.events).toContainEqual(
      expect.objectContaining({ kind: "assistant", text: "The native reply is saved." }),
    )
    expect(readConversation(ctx, native, observed.cursor)).toMatchObject({
      source: "none",
      events: [],
    })
  },
)

test("OpenCode: reads the database from the stored position and an updated event keeps its place", () => {
  const { home, cwd, ctx } = setup()
  const database = put(join(home, ".local", "share", "opencode", "opencode.db"))
  const at = { now: 1_000_000 }
  const clocked = timed(ctx, at)
  const sinces: (number | undefined)[] = []
  const rows: ConversationEvent[][] = [
    [
      { id: "m1", kind: "user", text: "hi" },
      { id: "m2", kind: "assistant", text: "partial" },
    ],
    [{ id: "m2", kind: "assistant", text: "partial, then whole" }],
    [{ id: "m2", kind: "assistant", text: "partial, then whole" }],
  ]
  const deps = depsOf(fake(), (db, session, since) => {
    expect(db).toBe(database)
    expect(session).toBe(SESSION)
    sinces.push(since)
    const events = rows.shift() ?? []
    return { events, since: 100 + sinces.length, state: "working" }
  })
  const opencode = run(cwd, { agent: "opencode" })
  const first = readConversation(clocked, opencode, undefined, deps)
  expect(first).toMatchObject({ source: "database", state: "working" })
  expect(first.events).toHaveLength(2)
  at.now += 1_000
  const second = readConversation(clocked, opencode, first.cursor, deps)
  expect(second.events).toEqual([{ id: "m2", kind: "assistant", text: "partial, then whole" }])
  // The same event again changes nothing, and polls closer than half a second share one read.
  at.now += 1_000
  expect(readConversation(clocked, opencode, second.cursor, deps).events).toEqual([])
  at.now += 100
  readConversation(clocked, opencode, second.cursor, deps)
  expect(sinces).toEqual([undefined, 101, 102])
  const all = readConversation(clocked, opencode, undefined, deps)
  expect(all.events.map((e) => e.id)).toEqual(["m1", "m2"])
})

test("the state follows the turn's end when the agent has no state of its own", () => {
  const { home, cwd, ctx } = setup()
  const path = put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    line("e1"),
  )
  const deps = depsOf(fake())
  expect(readConversation(ctx, run(cwd), undefined, deps).state).toBe("working")
  // Compacting is no turn: it leaves the agent as it was.
  appendFileSync(path, `${JSON.stringify({ id: "mid", kind: "compaction" })}\n`)
  expect(readConversation(ctx, run(cwd), undefined, deps).state).toBe("working")
  appendFileSync(path, `${JSON.stringify({ id: "end", kind: "turn-end" })}\n`)
  expect(readConversation(ctx, run(cwd), undefined, deps).state).toBe("idle")
  appendFileSync(path, `${JSON.stringify({ id: "idle", kind: "compaction" })}\n`)
  appendFileSync(path, `${JSON.stringify({ id: "typed", kind: "local" })}\n`)
  expect(readConversation(ctx, run(cwd), undefined, deps).state).toBe("idle")
})

test("background Claude workers stay active across parent turns and expose incremental child telemetry", () => {
  const { home, cwd, ctx } = setup()
  const folder = join(home, ".claude", "projects", claudeProjectSlug(cwd))
  const jsonl = (...rows: unknown[]) => `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`
  const parent = put(
    join(folder, `${SESSION}.jsonl`),
    jsonl(
      {
        type: "assistant",
        uuid: "spawn",
        timestamp: "2026-10-20T08:00:00Z",
        message: {
          content: [
            {
              type: "tool_use",
              id: "call1",
              name: "Agent",
              input: { description: "Find model", subagent_type: "Explore" },
            },
          ],
        },
      },
      {
        type: "user",
        uuid: "ack",
        message: { content: [{ type: "tool_result", tool_use_id: "call1", content: "Started" }] },
        toolUseResult: { agentId: "child1", isAsync: true, status: "async_launched" },
      },
      { type: "system", uuid: "end", subtype: "turn_duration", durationMs: 1000 },
    ),
  )
  const child = put(
    join(folder, SESSION, "subagents", "agent-child1.jsonl"),
    jsonl({
      type: "assistant",
      uuid: "child-read",
      timestamp: "2026-10-20T08:00:02Z",
      isSidechain: true,
      message: {
        id: "m1",
        model: "claude-opus-5-5",
        usage: { input_tokens: 20, output_tokens: 3, cache_read_input_tokens: 100 },
        content: [
          {
            type: "tool_use",
            id: "read1",
            name: "Read",
            input: { file_path: "/fixture/model.ts" },
          },
        ],
      },
    }),
  )
  const first = readConversation(ctx, run(cwd))
  expect(first.state).toBe("working")
  expect(first.workers).toMatchObject([
    {
      id: "child1",
      callId: "call1",
      name: "Explore",
      startedAt: "2026-10-20T08:00:00Z",
      updatedAt: "2026-10-20T08:00:02Z",
      activity: "Read: /fixture/model.ts",
      usage: { model: "claude-opus-5-5", input: 20, output: 3, contextUsed: 120 },
    },
  ])
  const unchanged = readConversation(ctx, run(cwd), first.cursor)
  expect(unchanged.events).toEqual([])
  expect(unchanged.workers).toEqual(first.workers)
  appendFileSync(
    child,
    jsonl({
      type: "assistant",
      uuid: "child-search",
      timestamp: "2026-10-20T08:00:04Z",
      isSidechain: true,
      message: {
        id: "m2",
        model: "claude-opus-5-5",
        usage: { input_tokens: 30, output_tokens: 4 },
        content: [{ type: "tool_use", id: "search1", name: "Grep", input: { pattern: "model" } }],
      },
    }),
  )
  const changed = readConversation(ctx, run(cwd), first.cursor)
  expect(changed.events).toEqual([])
  expect(changed.workers?.[0]).toMatchObject({
    activity: "Grep: model",
    usage: { input: 50, output: 7, cacheRead: 100, contextUsed: 30 },
  })
  appendFileSync(
    child,
    jsonl(
      ...Array.from({ length: 1100 }, (_, index) => ({
        type: "assistant",
        uuid: `later-${index}`,
        isSidechain: true,
        message: {
          id: `later-${index}`,
          usage: { input_tokens: 1, output_tokens: 1 },
          content: [],
        },
      })),
    ),
  )
  const usageUnavailable = readConversation(ctx, run(cwd), changed.cursor)
  expect(usageUnavailable.workers?.[0]?.usage).toBeUndefined()
  expect(usageUnavailable.state).toBe("working")
  appendFileSync(
    parent,
    jsonl({
      type: "user",
      uuid: "finished",
      isMeta: true,
      message: {
        content:
          "<task-notification><task-id>child1</task-id><status>completed</status></task-notification>",
      },
    }),
  )
  const done = readConversation(ctx, run(cwd), changed.cursor)
  expect(done.workers).toEqual([])
  expect(done.state).toBe("idle")
})

test("worker telemetry never follows an arbitrary agent path and missing child files preserve active state", () => {
  const { home, cwd, ctx } = setup()
  const records = [
    {
      type: "assistant",
      uuid: "spawn",
      message: { content: [{ type: "tool_use", id: "call", name: "Agent", input: {} }] },
    },
    {
      type: "user",
      uuid: "result",
      message: { content: [{ type: "tool_result", tool_use_id: "call", content: "started" }] },
      toolUseResult: { agentId: "../../private", isAsync: true, outputFile: "/private/untrusted" },
    },
    { type: "system", uuid: "end", subtype: "turn_duration" },
  ]
  put(
    join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`),
    `${records.map((row) => JSON.stringify(row)).join("\n")}\n`,
  )
  const snapshot = readConversation(ctx, run(cwd))
  expect(snapshot.state).toBe("working")
  expect(snapshot.workers).toMatchObject([{ id: "../../private", callId: "call", name: "Agent" }])
  expect(snapshot.workers?.[0]?.usage).toBeUndefined()
  const stopped = readConversation(ctx, run(cwd, { status: "stopped" }))
  expect(stopped.workers).toEqual([])
  expect(stopped.state).toBe("idle")
})

test("worker overflow explicitly remains unknown rather than Ready, and terminal runs clear it", () => {
  const { home, cwd, ctx } = setup()
  put(join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`), line("end"))
  const mapper: JsonlMapper = {
    state: () => ({}),
    map: (_lines, state) => ({
      events: [{ id: "end", kind: "turn-end" }],
      workers: [],
      workersIncomplete: true,
      state,
    }),
  }
  const deps = depsOf(mapper)
  const snapshot = readConversation(ctx, run(cwd), undefined, deps)
  expect(snapshot).toMatchObject({ workers: [], workersIncomplete: true, state: "working" })
  for (const status of ["stopped", "failed"] as const) {
    const terminal = readConversation(ctx, run(cwd, { status }), snapshot.cursor, deps)
    expect(terminal).toMatchObject({ workers: [], workersIncomplete: false, state: "idle" })
  }
})

test("parent and child transcript reads share one byte budget", () => {
  const { home, cwd, ctx } = setup()
  const folder = join(home, ".claude", "projects", claudeProjectSlug(cwd))
  const rows: unknown[] = []
  for (const id of ["one", "two"]) {
    rows.push({
      type: "assistant",
      uuid: `spawn-${id}`,
      message: {
        content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: "Explore" } }],
      },
    })
    rows.push({
      type: "user",
      uuid: `ack-${id}`,
      message: { content: [{ type: "tool_result", tool_use_id: id, content: "Started" }] },
      toolUseResult: { agentId: `child-${id}`, isAsync: true },
    })
    const child = `${JSON.stringify({ type: "attachment", padding: " ".repeat(3 * 1024 * 1024) })}\n${JSON.stringify({ type: "assistant", uuid: id, isSidechain: true, message: { id, model: "claude-opus-5-5", usage: { input_tokens: 20, output_tokens: 3 }, content: [{ type: "text", text: "Working" }] } })}\n`
    put(join(folder, SESSION, "subagents", `agent-child-${id}.jsonl`), child)
  }
  put(join(folder, `${SESSION}.jsonl`), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  const first = readConversation(ctx, run(cwd))
  expect(first.workers?.[0]?.usage?.input).toBe(20)
  // A separate 4MiB allocation for each child would incorrectly finish both in this request.
  expect(first.workers?.[1]?.usage).toBeUndefined()
  const next = readConversation(ctx, run(cwd), first.cursor)
  expect(next.workers?.[1]?.usage?.input).toBe(20)
  expect(next.workers?.[1]?.usage?.contextUsed).toBe(20)
})

test("idle runs lose their cache, stopped ones sooner, and only a few are kept", () => {
  const { home, cwd, ctx } = setup()
  const at = { now: 1_000_000 }
  const clocked = timed(ctx, at)
  const deps = depsOf(fake())
  put(join(home, ".claude", "projects", claudeProjectSlug(cwd), `${SESSION}.jsonl`), line("e1"))
  readConversation(clocked, run(cwd, { id: "r-running" }), undefined, deps)
  readConversation(clocked, run(cwd, { id: "r-stopped", status: "stopped" }), undefined, deps)
  expect(conversationCacheSize()).toBe(2)
  at.now += STOPPED_IDLE_MS + 1
  readConversation(clocked, run(cwd, { id: "r-running" }), undefined, deps)
  expect(conversationCacheSize()).toBe(1)
  at.now += IDLE_MS + 1
  readConversation(clocked, run(cwd, { id: "r-other" }), undefined, deps)
  expect(conversationCacheSize()).toBe(1)
  for (let i = 0; i < MAX_ENTRIES + 4; i++) {
    at.now += 10
    readConversation(clocked, run(cwd, { id: `r-${i}` }), undefined, deps)
  }
  expect(conversationCacheSize()).toBe(MAX_ENTRIES)
})
