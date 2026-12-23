// Codex compresses a rollout a week old to `rollout-*.jsonl.zst` (codex-rs/rollout/src/compression.rs):
// cost, usage and the session list read it as they read the plain `.jsonl`, and a session with
// both files counts once. Real files in a temporary home, compressed with Bun's own zstd.

import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  compressedLines,
  isRollout,
  oncePerSession,
  readCompressedHead,
  readCompressedSync,
  readCompressedWindow,
  rolloutId,
} from "../../src/core/agents/codex-rollout.ts"
import { listFolderSessions } from "../../src/core/agents/history-sessions.ts"
import { taskCost } from "../../src/core/cost/index.ts"
import { UsageIndex } from "../../src/core/cost/usage.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { nativeSessionFile } from "../../src/core/run/control.ts"
import { pickerCalls, readSessionProof } from "../../src/core/task/session-proof.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"

const DAY = 86_400_000
const FIXTURE = readFileSync(
  join(import.meta.dir, "..", "fixtures", "transcripts", "codex-rollout.jsonl"),
  "utf8",
)
const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-codex-zst-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let n = 0
let home = ""
beforeEach(() => {
  home = join(root, `home-${++n}`)
  mkdirSync(home, { recursive: true })
})
const ctxFor = () =>
  realCtx({ env: { HOME: home, QUALITYLAYER_HOME: join(home, ".qualitylayer") }, cwd: home })

/** A rollout `daysAgo` old under the temporary home, plain or compressed. */
function rollout(id: string, text: string, compressed: boolean, daysAgo = 10): string {
  const at = new Date(Date.now() - daysAgo * DAY)
  const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((part) =>
    String(part).padStart(2, "0"),
  )
  const dir = join(home, ".codex", "sessions", ...day)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `rollout-2026-10-03T11-00-00-${id}.jsonl${compressed ? ".zst" : ""}`)
  writeFileSync(path, compressed ? Bun.zstdCompressSync(Buffer.from(text)) : text)
  utimesSync(path, at, at)
  return path
}

function task(ids: string[]): Task {
  const runtimeDir = join(home, ".qualitylayer", "projects", "p", "tasks", "t")
  mkdirSync(runtimeDir, { recursive: true })
  writeFileSync(
    join(runtimeDir, "cost-sessions.json"),
    JSON.stringify(ids.map((id) => ({ agent: "codex", id, at: 1 }))),
  )
  return { runtimeDir, stage: "verify", slug: "t" } as unknown as Task
}

describe("the rollout reader", () => {
  test("names, ids, and each session once", () => {
    expect(isRollout("rollout-2026-10-03T11-00-00-019-a.jsonl.zst")).toBe(true)
    expect(isRollout("rollout-x.jsonl.tmp")).toBe(false)
    expect(rolloutId("/s/rollout-2026-10-03T11-00-00-019-a.jsonl.zst")).toBe("019-a")
    expect(
      oncePerSession(
        ["/d/rollout-a.jsonl.zst", "/d/rollout-a.jsonl", "/d/rollout-b.jsonl.zst"],
        (p) => p,
      ),
    ).toEqual(["/d/rollout-a.jsonl", "/d/rollout-b.jsonl.zst"])
  })

  test("reads the start, the whole, and whole lines a chunk at a time", async () => {
    const lines = Array.from({ length: 2000 }, (_, i) => JSON.stringify({ i, pad: "x".repeat(40) }))
    const path = rollout("chunks", `${lines.join("\n")}\n`, true)
    const head = await readCompressedHead(path, 100)
    expect(head?.more).toBe(true)
    expect(head?.text.startsWith('{"i":0,')).toBe(true)
    const chunks: string[] = []
    for await (const chunk of compressedLines(path, 4096)) chunks.push(chunk)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.endsWith("\n")).toBe(true)
    expect(chunks.join("")).toBe(`${lines.join("\n")}\n`)
    expect(readCompressedSync(path)?.toString()).toBe(`${lines.join("\n")}\n`)
  })

  test.each([0, 37, 1024 * 1024])(
    "retains exact byte windows across a %i-byte middle",
    async (size) => {
      const text = `start😀${"x".repeat(size)}終わり`
      const bytes = Buffer.from(text)
      const window = await readCompressedWindow(rollout("window", text, true), 11, 13)
      expect(window?.size).toBe(bytes.length)
      expect(window?.head).toEqual(bytes.subarray(0, 11))
      expect(window?.tail).toEqual(bytes.subarray(Math.max(0, bytes.length - 13)))
    },
  )
})

describe("Codex picker proof rollout identity", () => {
  const fixture = readFileSync(
    join(import.meta.dir, "..", "fixtures", "codex-picker.jsonl"),
    "utf8",
  )
  const plain = "rollout-a-session-one.jsonl"
  const other = "rollout-b-session-one.jsonl"
  const request = () => ({
    agent: "codex" as const,
    session: "session-one",
    cwd: home,
    callId: "call-one",
    waitMs: 0 as const,
  })
  const writePicker = (name: string, text = fixture) => {
    const dir = join(home, ".codex", "sessions", "2026", "10", "19")
    mkdirSync(dir, { recursive: true })
    const body = text.replaceAll('"/repo"', JSON.stringify(home))
    writeFileSync(
      join(dir, name),
      name.endsWith(".zst") ? Bun.zstdCompressSync(Buffer.from(body)) : body,
    )
  }
  const expected = {
    agent: "codex" as const,
    session: "session-one",
    callId: "call-one",
    recordedAt: Date.parse("2026-10-19T07:00:01.000Z"),
    input: { questions: [{ id: "q1", question: "Continue?", options: [{ label: "Yes" }] }] },
    answers: [{ question: "Continue?", answer: "Yes", labels: ["Yes"] }],
  }

  test("an exact plain/compressed twin uses the plain native proof and picker calls", async () => {
    writePicker(plain)
    writePicker(
      `${plain}.zst`,
      fixture.replaceAll("call-one", "archived-call").replaceAll("Yes", "No"),
    )
    const ctx = ctxFor()
    expect(await readSessionProof(ctx, request())).toEqual(expected)
    expect(await pickerCalls(ctx, request())).toEqual([
      { callId: "call-one", recordedAt: expected.recordedAt },
    ])
  })

  test("a lone compressed native proof and picker call remain readable", async () => {
    writePicker(`${plain}.zst`)
    const ctx = ctxFor()
    expect(await readSessionProof(ctx, request())).toEqual(expected)
    expect(await pickerCalls(ctx, request())).toEqual([
      { callId: "call-one", recordedAt: expected.recordedAt },
    ])
  })

  test("a long compressed history retains fresh proof with its original identity", async () => {
    const rows = fixture.trimEnd().split("\n")
    const padding = `${JSON.stringify({ type: "log", message: "x".repeat(1024) })}\n`.repeat(9000)
    writePicker(`${plain}.zst`, `${rows[0]}\n${padding}${rows.slice(1).join("\n")}\n`)
    expect(await readSessionProof(ctxFor(), request())).toEqual(expected)
    expect(await pickerCalls(ctxFor(), request())).toEqual([
      { callId: "call-one", recordedAt: expected.recordedAt },
    ])
  })

  for (const [name, files] of [
    ["two plain basenames", [plain, other]],
    ["two compressed basenames", [`${plain}.zst`, `${other}.zst`]],
    ["plain and a different compressed basename", [plain, `${other}.zst`]],
    ["compressed and a different plain basename", [`${plain}.zst`, other]],
    ["an exact twin plus a third plain basename", [plain, `${plain}.zst`, other]],
    ["an exact twin plus a third compressed basename", [plain, `${plain}.zst`, `${other}.zst`]],
  ] as const) {
    test(`${name} refuses ambiguous native proof and picker calls`, async () => {
      for (const file of files) writePicker(file)
      const ctx = ctxFor()
      expect(await readSessionProof(ctx, request())).toBeNull()
      expect(await pickerCalls(ctx, request())).toEqual([])
    })
  }
})

describe("a compressed Codex rollout", () => {
  test("counts in a task's cost as the plain one does", async () => {
    rollout("thread-parent", FIXTURE, true)
    const cost = await taskCost(ctxFor(), task(["thread-parent"]))
    expect(cost.missing).toBe(0)
    expect(cost.total.all).toBe(2180)
    expect(cost.total.usd).toBeCloseTo(0.00329, 10)
  })

  test("a session with a plain and a compressed file counts once", async () => {
    rollout("thread-parent", FIXTURE, false)
    rollout("thread-parent", FIXTURE, true)
    expect((await taskCost(ctxFor(), task(["thread-parent"]))).total.all).toBe(2180)
  })

  test("counts in the usage of the period", async () => {
    const at = (offset: number) => new Date(Date.now() - 10 * DAY + offset).toISOString()
    const rows = [
      { type: "turn_context", payload: { model: "gpt-6.1-sol" } },
      ...[
        [1000, 100],
        [3000, 300],
      ].map(([input, output], i) => ({
        timestamp: at(i * 1000),
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: input,
              cached_input_tokens: 0,
              output_tokens: output,
            },
          },
        },
      })),
    ]
    const text = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`
    rollout("a", text, true)
    rollout("b", text, true)
    rollout("b", text, false)
    const codex = (await new UsageIndex().read(ctxFor(), 30)).agents.find(
      (a) => a.agent === "codex",
    )
    expect(codex?.calls).toBe(4)
    expect(codex?.tokens.input).toBe(6000)
    expect(codex?.tokens.output).toBe(600)
  })

  test("is listed among a folder's sessions, once beside its plain file", async () => {
    const project = join(home, "code", "platform")
    mkdirSync(project, { recursive: true })
    const lines = (id: string, prompt: string) =>
      `${[
        { type: "session_meta", payload: { id, cwd: project } },
        {
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: prompt }],
          },
        },
      ]
        .map((row) => JSON.stringify(row))
        .join("\n")}\n`
    rollout("old-1", lines("old-1", "Archive the invoices"), true, 9)
    rollout("both-2", lines("both-2", "Rename the export"), true, 8)
    rollout("both-2", lines("both-2", "Rename the export"), false, 8)
    const found = await listFolderSessions(ctxFor(), project)
    expect(found.sessions.map((s) => [s.id, s.title, s.messages])).toEqual([
      ["both-2", "Rename the export", 1],
      ["old-1", "Archive the invoices", 1],
    ])
  })

  test("is the native session a resume finds", () => {
    const path = rollout("019-resume", FIXTURE, true)
    const run = { agent: "codex", nativeSession: "019-resume" } as unknown as RunRecord
    expect(nativeSessionFile(ctxFor(), run)).toBe(path)
  })
})
