import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { questionCmd } from "../../src/cli/commands/question.ts"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { answeredQuestions } from "../../src/core/task/question.ts"
import {
  latestUserMessage,
  pickerCalls,
  readSessionProof,
  sessionAnswers,
  userMessages,
} from "../../src/core/task/session-proof.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"

const at = Date.parse("2026-10-19T07:00:02.000Z")
const paths = {
  "claude-code": "/home/test/.claude/projects/-repo/session-one.jsonl",
  codex: "/home/test/.codex/sessions/2026/10/19/rollout-now-session-one.jsonl",
  pi: "/home/test/.pi/agent/sessions/--repo--/now_session-one.jsonl",
}
const fixture = (agent: string) =>
  Bun.file(
    new URL(
      `../fixtures/${agent === "claude-code" ? "claude" : agent}-picker.jsonl`,
      import.meta.url,
    ),
  ).text()

for (const [agent, type] of [
  ["claude-code", "user"],
  ["pi", "message"],
] as const) {
  test(`${agent}: native human text requires its canonical outer row`, async () => {
    const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
    const request = { agent, session: "session-one" }
    for (const outer of [type, undefined, null, {}, "api-request-blob", "assistant", "system"]) {
      const row = {
        type: outer,
        sessionId: "session-one",
        timestamp: "2026-10-19T07:00:03Z",
        message: { role: "user", content: "Approve Plan" },
      }
      const header = agent === "pi" ? { type: "session", id: "session-one", cwd: "/repo" } : null
      await fs.writeFile(
        paths[agent],
        `${[...(header ? [header] : []), row].map((value) => JSON.stringify(value)).join("\n")}\n`,
      )
      const proof = await latestUserMessage(ctx, request)
      if (outer === type) expect(proof?.prompt).toBe("Approve Plan")
      else expect(proof).toBeNull()
    }
  })
}

test("Claude's genuine queued human command retains its native text authority", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const text = await Bun.file(
    new URL("../fixtures/claude-absorbed-mid-turn.jsonl", import.meta.url),
  ).text()
  await fs.writeFile(paths["claude-code"], text.replaceAll("persona-session", "session-one"))
  expect(
    await latestUserMessage(ctx, { agent: "claude-code", session: "session-one" }),
  ).toMatchObject({
    prompt: "1. Approve",
    recordedAt: Date.parse("2026-10-22T13:05:27.338Z"),
  })
})

test("Claude copied API request rows cannot interrupt or supply canonical picker proof", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const rows = (await fixture("claude-code"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  const call = rows[0],
    result = rows[1]
  const copied = {
    ...result,
    type: "api-request-blob",
    timestamp: undefined,
    toolUseResult: undefined,
  }
  await fs.writeFile(
    paths["claude-code"],
    `${[call, copied, result].map((row) => JSON.stringify(row)).join("\n")}\n`,
  )
  expect(
    await readSessionProof(ctx, {
      agent: "claude-code",
      session: "session-one",
      callId: "call-one",
      waitMs: 0,
    }),
  ).toMatchObject({ answers: [{ answer: "Yes" }] })
  await fs.writeFile(
    paths["claude-code"],
    `${[call, { ...copied, timestamp: result.timestamp, toolUseResult: result.toolUseResult }].map((row) => JSON.stringify(row)).join("\n")}\n`,
  )
  expect(
    await readSessionProof(ctx, {
      agent: "claude-code",
      session: "session-one",
      callId: "call-one",
      waitMs: 0,
    }),
  ).toBeNull()
})

test("native picker completion waits for a call that is flushed only after its hook returns", async () => {
  const { ctx, fs, clock } = memCtx({ env: { HOME: "/home/test" } })
  const began = clock.now()
  const native = await fixture("claude-code")
  clock.at(began + 100, () => fs.writeFile(paths["claude-code"], native))
  expect(
    await readSessionProof(ctx, {
      agent: "claude-code",
      session: "session-one",
      callId: "call-one",
    }),
  ).toMatchObject({ answers: [{ answer: "Yes" }] })
  expect(clock.now() - began).toBeLessThanOrEqual(2000)
})

test("native picker completion supports a zero-wait observation without delaying transcript flush", async () => {
  const { ctx, fs, clock } = memCtx({ env: { HOME: "/home/test" } })
  const rows = (await fixture("codex")).trim().split("\n")
  await fs.writeFile(paths.codex, `${rows.slice(0, 2).join("\n")}\n`)
  const began = clock.now()
  const request = {
    agent: "codex" as const,
    session: "session-one",
    callId: "call-one",
    waitMs: 0 as const,
  }
  expect(await readSessionProof(ctx, request)).toBeNull()
  expect(clock.now()).toBe(began)
})

test("a canonical exact empty picker completion proves no selection, never a claimed answer", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const rows = (await fixture("codex"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  const result = rows.find((row) => row.payload?.type === "function_call_output")
  result.payload.output = JSON.stringify({ answers: {} })
  await fs.writeFile(paths.codex, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  const request = {
    agent: "codex" as const,
    session: "session-one",
    callId: "call-one",
    waitMs: 0 as const,
  }
  expect(await readSessionProof(ctx, request)).toMatchObject({ answers: [] })
  expect(
    await readSessionProof(ctx, {
      ...request,
      answers: [{ question: "Continue?", answer: "Yes" }],
    }),
  ).toBeNull()
})

test("native selection arrays retain exact comma-bearing and Unicode labels", () => {
  const labels = ["Slack, team (Recommended)", "Rückfragen 日本語"]
  const input = {
    questions: [{ id: "q", question: "Channels?", options: labels.map((label) => ({ label })) }],
  }
  expect(sessionAnswers(input, { answers: { q: { answers: labels } } })).toEqual([
    { question: "Channels?", answer: labels.join(", "), labels },
  ])
  expect(sessionAnswers(input, { answers: { "Channels?": labels } })[0]?.labels).toEqual(labels)
  expect(sessionAnswers(input, { answers: { q: labels[0] } })[0]?.labels).toEqual([
    labels[0] as string,
  ])
})

test("legacy combined strings are decoded only when the option labels make them unambiguous", () => {
  const input = {
    questions: [
      {
        id: "q",
        question: "Channels?",
        options: ["Slack, team", "Email", "Webhook"].map((label) => ({ label })),
      },
    ],
  }
  expect(sessionAnswers(input, { answers: { q: "Slack, team, Webhook" } })[0]?.labels).toEqual([
    "Slack, team",
    "Webhook",
  ])
  const ambiguous = {
    questions: [
      {
        id: "q",
        question: "Channels?",
        options: ["Slack, team", "Slack", "team"].map((label) => ({ label })),
      },
    ],
  }
  expect(sessionAnswers(ambiguous, { answers: { q: "Slack, team" } })).toEqual([])
})

test("SDK quoted answers retain literal multiline questions and exact selected labels", () => {
  const question = "Apply the fixture change?\n\nAdd details in Other"
  const label = "Apply fixture (Recommended)"
  const input = { questions: [{ question, options: [{ label }] }] }
  const result = `Your questions have been answered: "${question}"="${label}". You can now continue with these answers in mind.`
  expect(sessionAnswers(input, result)).toEqual([{ question, answer: label, labels: [label] }])
  expect(sessionAnswers(input, { answers: { [question]: { answers: [label] } } })).toEqual([
    { question, answer: label, labels: [label] },
  ])
})

test("SDK quoted answers preserve escaping, CRLF and multiple distinct questions", () => {
  const first = { question: 'Keep "staging" at C:\\fixture?', label: 'Keep "staging"' }
  const second = {
    question: "Which path?\r\nRetain this line",
    label: "Rückfragen 日本語\nNext line",
  }
  const input = {
    questions: [first, second].map(({ question, label }) => ({ question, options: [{ label }] })),
  }
  const result = `User has answered your questions: ${JSON.stringify(first.question)}=${JSON.stringify(first.label)}, "${second.question}"="${second.label}". You can now continue.`
  expect(sessionAnswers(input, result)).toEqual(
    [first, second].map(({ question, label }) => ({ question, answer: label, labels: [label] })),
  )
  expect(
    sessionAnswers(input, `${JSON.stringify(first.question)}=${JSON.stringify(first.label)}`),
  ).toEqual([{ question: first.question, answer: first.label, labels: [first.label] }])
})

test("malformed or ambiguous SDK quoted answers fail closed without throwing or retaining a partial answer", () => {
  const input = {
    questions: [{ question: "Continue?", options: [{ label: "Yes" }, { label: "No" }] }],
  }
  for (const result of [
    String.raw`"Continue?"="bad\x escape"`,
    String.raw`"Continue?"="bad\u00 escape"`,
    '"Continue?"="unterminated',
    '"Continue?"="Yes", "Continue?"=',
    '"Continue?"="Yes", "Continue?"="No"',
    '"Continue?"="Yes", "Unknown?"="Yes"',
    '"Continue?"="tab\there"',
    '"Continue?"="bad\\\ncontinuation"',
  ]) {
    expect(() => sessionAnswers(input, result)).not.toThrow()
    expect(sessionAnswers(input, result)).toEqual([])
  }
})

test("multiline text completions still require the exact native session, call, recorded input and claim", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const question = "Apply fixture?\n\nReview the details"
  const label = "Apply fixture"
  const input = { questions: [{ id: "q1", question, options: [{ label }] }] }
  const rows = (await fixture("claude-code"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  rows[0].message.content[0].input = input
  delete rows[1].toolUseResult
  rows[1].message.content[0].content = `Your questions have been answered: "${question}"="${label}". You can now continue.`
  await fs.writeFile(paths["claude-code"], `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  const request = {
    agent: "claude-code" as const,
    session: "session-one",
    callId: "call-one",
    waitMs: 0 as const,
    input,
  }
  expect(await readSessionProof(ctx, request)).toMatchObject({
    input,
    answers: [{ question, answer: label, labels: [label] }],
  })
  expect(await readSessionProof(ctx, { ...request, callId: "another-call" })).toBeNull()
  expect(await readSessionProof(ctx, { ...request, session: "another-session" })).toBeNull()
  expect(await readSessionProof(ctx, { ...request, input: { questions: [] } })).toBeNull()
  expect(
    await readSessionProof(ctx, { ...request, answers: [{ question, answer: "No" }] }),
  ).toBeNull()
})

for (const agent of ["claude-code", "codex", "pi"] as const) {
  test(`${agent}: reads native call and latest human words, refuses wrong answers and sessions`, async () => {
    const { ctx } = memCtx({ env: { HOME: "/home/test" } })
    const path = paths[agent]
    await ctx.fs.writeFile(path, await fixture(agent))
    const request = { agent, session: "session-one", callId: "call-one" }
    expect(await readSessionProof(ctx, request)).toMatchObject({
      ...request,
      recordedAt: at - 1000,
      input: { questions: [{ id: "q1", question: "Continue?", options: [{ label: "Yes" }] }] },
      answers: [{ question: "Continue?", answer: "Yes" }],
    })
    expect(await latestUserMessage(ctx, request)).toMatchObject({
      prompt: "Please continue",
      recordedAt: at + 1000,
    })
    expect(
      await readSessionProof(ctx, {
        ...request,
        answers: [{ question: "Continue?", answer: "No" }],
      }),
    ).toBeNull()
    expect(await readSessionProof(ctx, { ...request, input: { questions: [] } })).toBeNull()
    await ctx.fs.writeFile(
      path,
      (await fixture(agent)).replaceAll("session-one", "another-session"),
    )
    expect(await readSessionProof(ctx, request)).toBeNull()
    expect(await latestUserMessage(ctx, request)).toBeNull()
    await ctx.fs.writeFile(path, "malformed\n")
    expect(await readSessionProof(ctx, request)).toBeNull()
    await ctx.fs.remove(path)
    expect(await readSessionProof(ctx, request)).toBeNull()
  })
  test(`${agent}: later words supersede historical agreement and malformed latest user records revoke proof`, async () => {
    const { ctx } = memCtx({ env: { HOME: "/home/test" } })
    const request = { agent, session: "session-one" }
    const nativeUser = (words: unknown) =>
      agent === "codex"
        ? {
            type: "event_msg",
            timestamp: "2026-10-19T07:00:04Z",
            payload: { type: "user_message", message: words },
          }
        : {
            type: agent === "pi" ? "message" : "user",
            sessionId: "session-one",
            timestamp: "2026-10-19T07:00:04Z",
            message: { role: "user", content: words },
          }
    const text = await fixture(agent)
    await ctx.fs.writeFile(
      paths[agent],
      `${text}${JSON.stringify(nativeUser("Wait for my review"))}\n`,
    )
    expect(await latestUserMessage(ctx, request)).toMatchObject({ prompt: "Wait for my review" })
    await ctx.fs.writeFile(paths[agent], `${text}${JSON.stringify(nativeUser({ broken: true }))}\n`)
    expect(await latestUserMessage(ctx, request)).toBeNull()
  })
}

const dirs: string[] = []
for (const agent of ["codex", "pi"] as const) {
  test(`${agent}: native proof follows a session from the repository root into a subfolder`, async () => {
    const { ctx, fs } = memCtx({ cwd: "/repo/src", env: { HOME: "/home/test" } })
    await fs.mkdir("/repo/src")
    await fs.writeFile(paths[agent], await fixture(agent))
    expect(
      await readSessionProof(ctx, { agent, session: "session-one", callId: "call-one" }),
    ).toMatchObject({ answers: [{ answer: "Yes" }] })
    expect(await latestUserMessage(ctx, { agent, session: "session-one" })).toMatchObject({
      prompt: "Please continue",
    })
    expect(
      await latestUserMessage(ctx, { agent, session: "session-one", cwd: "/other" }),
    ).toBeNull()
    ctx.git.topLevel = async (cwd) =>
      cwd.startsWith("/other-worktree") ? "/other-worktree" : "/repo"
    expect(
      await latestUserMessage(ctx, { agent, session: "session-one", cwd: "/other-worktree" }),
    ).toBeNull()
  })

  test(`${agent}: symlinked session directories retain their exact native identity`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "ql-session-alias-"))
    dirs.push(dir)
    const repo = join(dir, "repo")
    const alias = join(dir, "alias")
    await mkdir(repo)
    await symlink(repo, alias, "dir")
    const file =
      agent === "codex"
        ? join(dir, ".codex/sessions/2026/10/19/rollout-now-session-one.jsonl")
        : join(
            dir,
            ".pi/agent/sessions",
            `--${alias.replace(/^\//, "").replaceAll("/", "-")}--`,
            "now_session-one.jsonl",
          )
    await mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true })
    await writeFile(file, (await fixture(agent)).replaceAll('"/repo"', JSON.stringify(alias)))
    const ctx = realCtx({ cwd: repo, env: { HOME: dir } })
    expect(
      await readSessionProof(ctx, { agent, session: "session-one", callId: "call-one" }),
    ).toMatchObject({ answers: [{ answer: "Yes" }] })
    expect(await latestUserMessage(ctx, { agent, session: "session-one" })).toMatchObject({
      prompt: "Please continue",
    })
  })
}

test("a long first native row preserves fresh proof within the total byte budget", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const original = (await fixture("codex")).trim().split("\n")
  const first = JSON.parse(original[0] as string)
  first.payload.base_instructions = { text: "x".repeat(150 * 1024) }
  const text = `${JSON.stringify(first)}\n${JSON.stringify({ padding: "x".repeat(9 * 1024 * 1024) })}\n${original.slice(1).join("\n")}\n`
  await fs.writeFile(paths.codex, text)
  let bytes = 0
  ctx.fs.readRange = async (_path, offset, length = text.length) => {
    bytes += length
    return Buffer.from(text)
      .subarray(offset, offset + length)
      .toString()
  }
  const request = { agent: "codex" as const, session: "session-one", callId: "call-one" }
  expect(await readSessionProof(ctx, request)).toMatchObject({ answers: [{ answer: "Yes" }] })
  expect(bytes).toBeLessThanOrEqual(8 * 1024 * 1024)
  bytes = 0
  expect(await latestUserMessage(ctx, request)).toMatchObject({ prompt: "Please continue" })
  expect(bytes).toBeLessThanOrEqual(8 * 1024 * 1024)
})

test("a recorded native call waits briefly for its result without trusting the hook claim", async () => {
  const { ctx, fs, clock } = memCtx({ env: { HOME: "/home/test" } })
  const original = await fixture("codex")
  const rows = original.trim().split("\n")
  await fs.writeFile(paths.codex, `${rows.slice(0, 2).join("\n")}\n`)
  const began = clock.now()
  clock.at(began + 200, () => fs.writeFile(paths.codex, original))
  expect(
    await readSessionProof(ctx, { agent: "codex", session: "session-one", callId: "call-one" }),
  ).toMatchObject({ answers: [{ answer: "Yes" }] })
  expect(clock.now() - began).toBe(200)
  await fs.writeFile(paths.codex, `${rows.slice(0, 2).join("\n")}\n`)
  expect(
    await readSessionProof(ctx, { agent: "codex", session: "session-one", callId: "call-one" }),
  ).toBeNull()
  expect(clock.now() - began).toBeLessThanOrEqual(2200)
})

test("the header of a truncated long session cannot supply historical user consent", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const original = await fixture("codex")
  const text = `${original}${JSON.stringify({ padding: "x".repeat(9 * 1024 * 1024) })}\n${JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [] } })}\n`
  await fs.writeFile(paths.codex, text)
  ctx.fs.readRange = async (_path, offset, length = text.length) =>
    Buffer.from(text)
      .subarray(offset, offset + length)
      .toString()
  expect(await latestUserMessage(ctx, { agent: "codex", session: "session-one" })).toBeNull()
})
for (const agent of ["claude-code", "codex", "pi"] as const) {
  test(`${agent}: bounded header and tail retain fresh proof in long crowded sessions`, async () => {
    const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
    const original = await fixture(agent)
    const split = original.indexOf("\n") + 1
    const text = `${original.slice(0, split)}${JSON.stringify({ padding: "x".repeat(9 * 1024 * 1024) })}\n${original}`
    const file = paths[agent]
    await fs.writeFile(file, text)
    const dir = file.slice(0, file.lastIndexOf("/"))
    for (let i = 0; i < 300; i++) await fs.writeFile(`${dir}/sibling-${i}`, "")
    let bytes = 0
    ctx.fs.readRange = async (_path, offset, length = text.length) => {
      bytes += length
      return Buffer.from(text)
        .subarray(offset, offset + length)
        .toString()
    }
    expect(
      await readSessionProof(ctx, { agent, session: "session-one", callId: "call-one" }),
    ).toMatchObject({
      answers: [{ question: "Continue?", answer: "Yes" }],
    })
    expect(bytes).toBeLessThan(9 * 1024 * 1024)
    expect(await latestUserMessage(ctx, { agent, session: "session-one" })).toMatchObject({
      prompt: "Please continue",
    })
  })
}

test("Claude command wrappers and image parts retain human text across interruption markers", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const row = (content: unknown) =>
    JSON.stringify({
      type: "user",
      sessionId: "session-one",
      timestamp: "2026-10-19T07:00:03Z",
      message: { role: "user", content },
    })
  await fs.writeFile(
    paths["claude-code"],
    `${row([
      {
        type: "text",
        text: "<command-name>/ql</command-name>\n<command-args>approve this Plan</command-args>",
      },
      { type: "image", source: {} },
    ])}\n${row("[Request interrupted by user for tool use]")}\n`,
  )
  expect(
    await latestUserMessage(ctx, { agent: "claude-code", session: "session-one" }),
  ).toMatchObject({ prompt: "/ql approve this Plan" })
})

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
test("OpenCode reads completed tool content and latest user from its read-only database", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ql-session-proof-"))
  dirs.push(dir)
  const path = join(dir, "opencode.db")
  const db = new Database(path)
  db.run("CREATE TABLE session_v2(id TEXT, directory TEXT)")
  db.run(
    "CREATE TABLE session_message(id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT)",
  )
  db.run("INSERT INTO session_v2 VALUES (?, ?)", ["session-one", "/repo"])
  const rows = await Bun.file(new URL("../fixtures/opencode-picker.json", import.meta.url)).json()
  for (const r of rows)
    db.run("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)", [
      r.id,
      r.session_id,
      r.type,
      r.seq,
      r.time_created,
      JSON.stringify(r.data),
    ])
  db.close()
  const ctx = realCtx({ cwd: "/repo", env: { HOME: dir, OPENCODE_DB: path } })
  const request = { agent: "opencode" as NativeAgent, session: "session-one", callId: "call-one" }
  expect(await readSessionProof(ctx, request)).toMatchObject({
    recordedAt: at - 1000,
    answers: [{ question: "Continue?", answer: "Yes" }],
  })
  expect(await latestUserMessage(ctx, request)).toMatchObject({ prompt: "Please continue" })
  expect(await readSessionProof(ctx, { ...request, session: "wrong" })).toBeNull()
  expect(await latestUserMessage(ctx, { ...request, cwd: "/other" })).toBeNull()
  const repo = join(dir, "repo")
  const alias = join(dir, "alias")
  await mkdir(join(repo, "src"), { recursive: true })
  await symlink(repo, alias, "dir")
  expect((await ctx.git.run(repo, ["init", "-q"])).code).toBe(0)
  const changed = new Database(path)
  changed.run("UPDATE session_v2 SET directory = ? WHERE id = ?", [alias, "session-one"])
  changed.close()
  expect(await readSessionProof(ctx, { ...request, cwd: repo })).toMatchObject({
    answers: [{ answer: "Yes" }],
  })
  expect(await latestUserMessage(ctx, { ...request, cwd: join(repo, "src") })).toMatchObject({
    prompt: "Please continue",
  })
  expect(await latestUserMessage(ctx, { ...request, cwd: dir })).toBeNull()
})

for (const variant of [
  "completed",
  "prototype question",
  "missing native",
  "wrong native id",
  "missing answers",
  "count mismatch",
  "empty selection",
  "bad selection",
  "error",
  "running",
  "reversed time",
  "wrong call",
  "wrong session",
  "wrong cwd",
] as const) {
  test(`OpenCode2.1.1 canonical client question: ${variant}`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "ql-oc-client-proof-"))
    dirs.push(dir)
    const path = join(dir, "opencode.db"),
      db = new Database(path)
    db.run("CREATE TABLE session_v2(id TEXT,directory TEXT)")
    db.run(
      "CREATE TABLE session_message(id TEXT,session_id TEXT,type TEXT,seq INTEGER,time_created INTEGER,data TEXT)",
    )
    db.run("INSERT INTO session_v2 VALUES (?,?)", [
      "session-one",
      variant === "wrong cwd" ? "/other" : "/repo",
    ])
    const native = { itemId: "fc_00229588247f09e7016ad7edc08efc8191a4a704bd86336395" }
    const metadata: Record<string, unknown> = {
      answers: [["Alpha, beta 日本語"]],
      truncated: false,
    }
    const part: Record<string, unknown> = {
      type: "tool",
      id: variant === "wrong call" ? "other-call" : "call-one",
      name: "question",
      executed: false,
      native,
      time: {
        created: at - 1000,
        ran: variant === "reversed time" ? at - 2000 : at - 500,
        completed: at,
      },
      state: {
        status: variant === "error" ? "error" : variant === "running" ? "running" : "completed",
        input: {
          questions: [
            {
              id: "q1",
              question:
                variant === "prototype question"
                  ? "__proto__"
                  : "Continue?\nDetails, retained exactly",
              options: [{ label: "Alpha, beta 日本語" }, { label: "No" }],
            },
          ],
        },
        metadata,
        content: [
          {
            type: "text",
            text: 'User has answered your questions: "Continue?\nDetails, retained exactly"="No". You can now continue.',
          },
        ],
      },
    }
    if (variant === "missing native") delete part.native
    if (variant === "wrong native id")
      native.itemId = "msg_00229588247f09e7016ad7edc08efc8191a4a704bd86336395"
    if (variant === "missing answers") delete metadata.answers
    if (variant === "count mismatch") metadata.answers = [["Alpha, beta 日本語"], ["No"]]
    if (variant === "empty selection") metadata.answers = [[]]
    if (variant === "bad selection") metadata.answers = [[{ label: "No" }]]
    db.run("INSERT INTO session_message VALUES (?,?,?,?,?,?)", [
      "m1",
      variant === "wrong session" ? "other-session" : "session-one",
      "assistant",
      1,
      at - 1000,
      JSON.stringify({ content: [part] }),
    ])
    db.close()
    const ctx = realCtx({ cwd: "/repo", env: { HOME: dir, OPENCODE_DB: path } })
    const proof = await readSessionProof(ctx, {
      agent: "opencode",
      session: "session-one",
      callId: "call-one",
      waitMs: 0,
    })
    if (variant === "completed" || variant === "prototype question")
      expect(proof).toMatchObject({
        answers: [
          {
            question:
              variant === "prototype question"
                ? "__proto__"
                : "Continue?\nDetails, retained exactly",
            answer: "Alpha, beta 日本語",
            labels: ["Alpha, beta 日本語"],
          },
        ],
      })
    else expect(proof).toBeNull()
  })
}

test("unreadable and oversized records fail closed before reading contents", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  await fs.writeFile(paths.codex, await fixture("codex"))
  let reads = 0
  ctx.fs = {
    ...fs,
    stat: async () => ({ size: 50_000_000, mtimeMs: 0 }),
    readFile: async () => {
      reads++
      throw new Error("unreadable")
    },
  }
  expect(
    await readSessionProof(ctx, { agent: "codex", session: "session-one", callId: "call-one" }),
  ).toBeNull()
  expect(reads).toBe(0)
  ctx.fs.stat = async () => ({ size: 100, mtimeMs: 0 })
  expect(
    await readSessionProof(ctx, { agent: "codex", session: "session-one", callId: "call-one" }),
  ).toBeNull()
  expect(reads).toBe(1)
})

const completedCodexUser = (overrides: Record<string, unknown> = {}) => ({
  type: "event_msg",
  timestamp: "2026-10-19T07:00:04Z",
  payload: {
    type: "item_completed",
    thread_id: "session-one",
    turn_id: "turn-two",
    item: {
      type: "UserMessage",
      id: "message-two",
      client_id: "client-two",
      content: [{ type: "text", text: "2", text_elements: [] }],
    },
    started_at_ms: at + 2000,
    completed_at_ms: at + 2000,
    ...overrides,
  },
})
test("Codex 0.163: completed native UserMessage proves the latest typed answer", async () => {
  const { ctx } = memCtx({ env: { HOME: "/home/test" } })
  await ctx.fs.writeFile(
    paths.codex,
    `${await fixture("codex")}${JSON.stringify(completedCodexUser())}\n`,
  )
  expect(await latestUserMessage(ctx, { agent: "codex", session: "session-one" })).toMatchObject({
    prompt: "2",
    recordedAt: at + 2000,
  })
})
test("Codex exec resume: completed native human messages omit optional client_id", async () => {
  const { ctx } = memCtx({ env: { HOME: "/home/test" } })
  const resumed = completedCodexUser({
    item: {
      type: "UserMessage",
      id: "message-two",
      content: [{ type: "text", text: "0 lines", text_elements: [] }],
    },
  })
  Object.assign(resumed, { ordinal: 79 })
  await ctx.fs.writeFile(paths.codex, `${await fixture("codex")}${JSON.stringify(resumed)}\n`)
  expect(await latestUserMessage(ctx, { agent: "codex", session: "session-one" })).toMatchObject({
    prompt: "0 lines",
    recordedAt: at + 2000,
  })
})
test("Codex exec resume: terminal answer command records only the genuine latest human words", async () => {
  const { ctx } = memCtx({
    env: { HOME: "/home/test", CODEX_THREAD_ID: "session-one", QUALITYLAYER_NO_COCKPIT: "1" },
  })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error("fixture repository missing")
  const task = await createTask(ctx, repo.data, "Count empty lines", { answers: "terminal" })
  await bindSession(ctx, task)
  expect(
    (
      await questionCmd(ctx, [
        "ask",
        "--batch",
        JSON.stringify({
          id: "empty",
          title: "Empty input",
          questions: [
            {
              id: "q1",
              question: "Count empty input?",
              choices: ["0 lines", "1 empty line"],
              recommended: 0,
              points: [],
            },
          ],
        }),
      ])
    ).ok,
  ).toBe(true)
  const message = completedCodexUser({
    item: {
      type: "UserMessage",
      id: "message-two",
      content: [{ type: "text", text: "0 lines", text_elements: [] }],
    },
  })
  await ctx.fs.writeFile(paths.codex, `${await fixture("codex")}${JSON.stringify(message)}\n`)
  expect((await questionCmd(ctx, ["answered", "1 empty line", "--id", "q1"])).ok).toBe(false)
  expect(await answeredQuestions(ctx, task)).toHaveLength(0)
  expect((await questionCmd(ctx, ["answered", "0 lines", "--id", "q1"])).ok).toBe(true)
  expect((await answeredQuestions(ctx, task))[0]).toMatchObject({
    choice: "0 lines",
    via: "chat",
  })
})
for (const [name, patch] of Object.entries({
  "wrong thread": { thread_id: "another-session" },
  "unfinished item": { type: "item_started" },
  "missing turn identity": { turn_id: undefined },
  "missing message identity": {
    item: { type: "UserMessage", content: [{ type: "text", text: "approve" }] },
  },
  "malformed optional client identity": {
    item: {
      type: "UserMessage",
      id: "message-two",
      client_id: {},
      content: [{ type: "text", text: "approve" }],
    },
  },
  "malformed content": {
    item: {
      type: "UserMessage",
      id: "message-two",
      client_id: "client-two",
      content: [{ type: "tool_result", text: "approve" }],
    },
  },
}))
  test(`Codex 0.163: ${name} revokes earlier human proof`, async () => {
    const { ctx } = memCtx({ env: { HOME: "/home/test" } })
    await ctx.fs.writeFile(
      paths.codex,
      `${await fixture("codex")}${JSON.stringify(completedCodexUser(patch))}\n`,
    )
    expect(await latestUserMessage(ctx, { agent: "codex", session: "session-one" })).toBeNull()
  })
test("Codex: a raw role=user response item is not a native human input event", async () => {
  const { ctx } = memCtx({ env: { HOME: "/home/test" } })
  const meta = JSON.stringify({
    type: "session_meta",
    payload: { id: "session-one", cwd: "/repo" },
  })
  const raw = JSON.stringify({
    type: "response_item",
    timestamp: "2026-10-19T07:00:04Z",
    payload: { type: "message", role: "user", content: [{ type: "input_text", text: "approve" }] },
  })
  await ctx.fs.writeFile(paths.codex, `${meta}\n${raw}\n`)
  expect(await latestUserMessage(ctx, { agent: "codex", session: "session-one" })).toBeNull()
})

const agentFixture = (name: string) =>
  Bun.file(new URL(`../fixtures/agents/${name}`, import.meta.url)).text()

test("Grok's and Antigravity's latest typed message is proven by their own record, with its time", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const grok = "00000000-0000-7000-8000-000000000001"
  await fs.writeFile(
    `/home/test/.grok/sessions/${encodeURIComponent("/repo")}/${grok}/updates.jsonl`,
    await agentFixture("grok/updates.jsonl"),
  )
  expect(await latestUserMessage(ctx, { agent: "grok", session: grok, cwd: "/repo" })).toEqual({
    agent: "grok",
    session: grok,
    cwd: "/repo",
    prompt: "Use your file reading tool to read README.md and reply with its one word.",
    recordedAt: 1792584696021,
  })
  // A session folder under another checkout is found by its id, as Claude's is.
  expect(
    (await latestUserMessage(ctx, { agent: "grok", session: grok, cwd: "/elsewhere" }))?.prompt,
  ).toContain("README.md")
  // Rows that name another session are not this session's record.
  await fs.writeFile(
    `/home/test/.grok/sessions/${encodeURIComponent("/repo")}/${grok}/updates.jsonl`,
    (await agentFixture("grok/updates.jsonl")).replaceAll(
      grok,
      "00000000-0000-7000-8000-000000000009",
    ),
  )
  expect(await latestUserMessage(ctx, { agent: "grok", session: grok, cwd: "/repo" })).toBeNull()

  const conversation = "00000000-0000-4000-8000-000000000001"
  const logs = `/home/test/.gemini/antigravity-cli/brain/${conversation}/.system_generated/logs`
  await fs.writeFile(`${logs}/transcript.jsonl`, await agentFixture("antigravity/transcript.jsonl"))
  expect(
    await latestUserMessage(ctx, { agent: "antigravity", session: conversation }),
  ).toMatchObject({ prompt: "Say ok.", recordedAt: Date.parse("2026-10-21T12:20:21Z") })
})

test("Copilot's typed message is proven by its session record, with its time", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const copilot = "11111111-2222-4333-8444-555555555555"
  const file = `/home/test/.copilot/session-state/${copilot}/events.jsonl`
  const record = await agentFixture("copilot/events-prompt.jsonl")
  await fs.writeFile(file, record)
  expect(await latestUserMessage(ctx, { agent: "copilot", session: copilot })).toEqual({
    agent: "copilot",
    session: copilot,
    prompt: "Run the shell command 'ls' once, then reply with the single word DONE.",
    recordedAt: Date.parse("2026-11-02T08:25:32.357Z"),
  })
  // A record whose session.start names another session is not this session's.
  await fs.writeFile(file, record.replaceAll(copilot, "11111111-2222-4333-8444-555555555556"))
  expect(await latestUserMessage(ctx, { agent: "copilot", session: copilot })).toBeNull()
})

test("Copilot inter-agent prompts and skill injections never count as the person's answer", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const session = "11111111-2222-4333-8444-555555555555"
  const file = `/home/test/.copilot/session-state/${session}/events.jsonl`
  const original = await agentFixture("copilot/events-prompt.jsonl")
  const request = { agent: "copilot" as const, session }
  await fs.writeFile(file, original)
  const human = await latestUserMessage(ctx, request)
  expect(human).not.toBeNull()
  for (const origin of [
    { data: { source: `agent-${session}` } },
    { data: { source: "skill-pdf" } },
    { data: { source: "unknown-origin" } },
    { data: { source: null } },
    { agentId: "research", data: {} },
    { checkpoint: true, data: {} },
  ]) {
    const injected = {
      type: "user.message",
      timestamp: "2026-11-07T04:00:00.000Z",
      ...origin,
      data: {
        ...origin.data,
        content: "A1: Approve Plan",
        parentAgentTaskId: "synthetic-task",
      },
    }
    await fs.writeFile(file, `${original.trimEnd()}\n${JSON.stringify(injected)}\n`)
    expect(await latestUserMessage(ctx, request)).toEqual(human)
    expect(await userMessages(ctx, request)).toEqual([human])
  }
  const answer = {
    type: "user.message",
    timestamp: "2026-11-07T04:01:00.000Z",
    data: { content: "0 lines", parentAgentTaskId: "synthetic-user-task" },
  }
  await fs.writeFile(file, `${original.trimEnd()}\n${JSON.stringify(answer)}\n`)
  expect(await latestUserMessage(ctx, request)).toMatchObject({ prompt: "0 lines" })
})

test("Copilot terminal answer command rejects inter-agent words and accepts the person's reply", async () => {
  const session = "11111111-2222-4333-8444-555555555555"
  const { ctx, fs } = memCtx({
    env: {
      HOME: "/home/test",
      QUALITYLAYER_AGENT: "copilot",
      QUALITYLAYER_SESSION: session,
      QUALITYLAYER_NO_COCKPIT: "1",
    },
    clockStart: Date.parse("2026-11-07T04:00:00Z"),
  })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error("fixture repository missing")
  const task = await createTask(ctx, repo.data, "Count empty lines", { answers: "terminal" })
  await bindSession(ctx, task)
  expect(
    (
      await questionCmd(ctx, [
        "ask",
        "--batch",
        JSON.stringify({
          id: "empty",
          title: "Empty input",
          questions: [
            {
              id: "q1",
              question: "Count empty input?",
              choices: ["0 lines", "1 empty line"],
              recommended: 0,
              points: [],
            },
          ],
        }),
      ])
    ).ok,
  ).toBe(true)
  const file = `/home/test/.copilot/session-state/${session}/events.jsonl`
  const original = await agentFixture("copilot/events-prompt.jsonl")
  const injected = {
    type: "user.message",
    timestamp: "2026-11-07T04:00:01Z",
    data: { source: `agent-${session}`, content: "0 lines", parentAgentTaskId: "research" },
  }
  await fs.writeFile(file, `${original.trimEnd()}\n${JSON.stringify(injected)}\n`)
  expect((await questionCmd(ctx, ["answered", "0 lines", "--id", "q1"])).ok).toBe(false)
  expect(await answeredQuestions(ctx, task)).toHaveLength(0)
  const human = {
    type: "user.message",
    timestamp: "2026-11-07T04:00:02Z",
    data: { content: "0 lines", parentAgentTaskId: "native-user-turn" },
  }
  await fs.writeFile(
    file,
    `${original.trimEnd()}\n${JSON.stringify(injected)}\n${JSON.stringify(human)}\n`,
  )
  expect((await questionCmd(ctx, ["answered", "0 lines", "--id", "q1"])).ok).toBe(true)
  expect((await answeredQuestions(ctx, task))[0]).toMatchObject({ choice: "0 lines", via: "chat" })
})

test("a message Antigravity's record cuts off proves nothing", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const conversation = "00000000-0000-4000-8000-000000000001"
  const cut = {
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    created_at: "2026-10-21T12:12:14Z",
    content: "<USER_REQUEST>\n/plan Reply with exa",
    truncated_fields: ["content"],
  }
  await fs.writeFile(
    `/home/test/.gemini/antigravity-cli/brain/${conversation}/.system_generated/logs/transcript.jsonl`,
    `${JSON.stringify(cut)}\n`,
  )
  expect(await latestUserMessage(ctx, { agent: "antigravity", session: conversation })).toBeNull()
})

// Antigravity, Grok and Copilot keep an answered pick in their own records: one real session per
// agent, captured 6 November 2026 (tests/fixtures/<agent>-picker.jsonl).
const NATIVE_PICKS = {
  antigravity: {
    session: "conv-one",
    file: "/home/test/.gemini/antigravity-cli/brain/conv-one/.system_generated/logs/transcript_full.jsonl",
    callId: "1:0",
    recordedAt: Date.parse("2026-11-06T11:25:22+01:00"),
  },
  grok: {
    session: "01a1b060-90bf-7170-bc2f-7629a01d759d",
    file: `/home/test/.grok/sessions/${encodeURIComponent("/repo")}/01a1b060-90bf-7170-bc2f-7629a01d759d/updates.jsonl`,
    callId: "call-a2b40259-a939-4a55-b1c7-af4a420fb7ab-0",
    recordedAt: 1793960493574,
  },
  copilot: {
    session: "13ae651c-cd3a-444e-8299-34c2bfcbb648",
    file: "/home/test/.copilot/session-state/13ae651c-cd3a-444e-8299-34c2bfcbb648/events.jsonl",
    callId: "call_3tDVVLutrtjseP6AG7QFpchA",
    recordedAt: Date.parse("2026-11-06T10:23:22.749Z"),
  },
} as const

for (const agent of ["antigravity", "grok", "copilot"] as const) {
  test(`${agent}: the recorded pick proves the picked label; another session proves nothing`, async () => {
    const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
    const own = NATIVE_PICKS[agent]
    const record = await fixture(agent)
    await fs.writeFile(own.file, record)
    const request = { agent, session: own.session, callId: own.callId }
    expect(await readSessionProof(ctx, { ...request, waitMs: 0 })).toMatchObject({
      ...request,
      recordedAt: own.recordedAt,
      answers: [{ question: "Which colour?", answer: "Blue", labels: ["Blue"] }],
    })
    expect(await pickerCalls(ctx, { agent, session: own.session })).toContainEqual({
      callId: own.callId,
      recordedAt: own.recordedAt,
    })
    expect(
      await readSessionProof(ctx, {
        ...request,
        answers: [{ question: "Which colour?", answer: "Red" }],
        waitMs: 0,
      }),
    ).toBeNull()
    if (agent !== "antigravity") {
      // Grok's rows and Copilot's session.start name their session; the folder names Antigravity's.
      await fs.writeFile(own.file, record.replaceAll(own.session, "another-session"))
      expect(await readSessionProof(ctx, { ...request, waitMs: 0 })).toBeNull()
    }
  })
}

test("antigravity accepts one exact repetition of the native picker's timing pair", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const rows = (await fixture("antigravity"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  const result = rows.find((row) => row.type === "GENERIC" && row.content?.includes("A1: Blue"))
  const [created, completed, ...answer] = result.content.split("\n")
  const request = {
    agent: "antigravity",
    session: own.session,
    callId: own.callId,
    waitMs: 0,
  } as const
  async function readWith(secondPair: string[]) {
    result.content = [created, completed, ...secondPair, ...answer].join("\n")
    await fs.writeFile(own.file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
    return readSessionProof(ctx, request)
  }
  expect(await readWith([created, completed])).toMatchObject({
    recordedAt: own.recordedAt,
    answers: [{ question: "Which colour?", answer: "Blue", labels: ["Blue"] }],
  })
  expect(await readWith([created, "Completed At: 2026-11-06T11:26:16+01:00"])).toBeNull()
  expect(await readWith([created, completed, created, completed])).toBeNull()
})

test("Antigravity modern ask_question with Duration line and stringified questions proves the pick", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const rows = [
    {
      step_index: 956,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-18T09:21:27Z",
      tool_calls: [
        {
          name: "ask_question",
          args: {
            questions: JSON.stringify([
              {
                is_multi_select: false,
                options: ["(Recommended) Approve — Nothing is pushed", "Request changes"],
                question: "Approve the change?",
              },
            ]),
          },
        },
      ],
    },
    {
      step_index: 957,
      source: "MODEL",
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-12-18T09:21:39Z",
      content:
        "Created At: 2026-12-18T10:21:39+01:00\nCompleted At: 2026-12-18T10:29:50+01:00\nDuration: 8m9s\nA1: (Recommended) Approve — Nothing is pushed",
    },
  ]
  await fs.writeFile(own.file, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`)
  const proof = await readSessionProof(ctx, {
    agent: "antigravity",
    session: own.session,
    callId: "956:0",
    waitMs: 0,
  })
  expect(proof).toMatchObject({
    answers: [
      {
        question: "Approve the change?",
        answer: "(Recommended) Approve — Nothing is pushed",
      },
    ],
  })
})

test("Antigravity's recorded restart ends interrupted calls before a new isolated picker", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const created_at = "2026-11-06T10:25:10Z"
  const tool = {
    created_at,
    status: "DONE",
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    step_index: 1,
    tool_calls: [{ name: "run_command", args: {} }],
  }
  const human = {
    created_at,
    step_index: 3,
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    content: "Continue",
  }
  const notice = {
    created_at,
    step_index: 4,
    source: "SYSTEM",
    type: "SYSTEM_MESSAGE",
    status: "DONE",
    content:
      "The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-06T10:25:10Z sender=system priority=MESSAGE_PRIORITY_LOW content=[Notice] All your subagents and background tasks have been stopped due to server restart. If resuming work, please check on status and restart as needed.\n</SYSTEM_MESSAGE>",
  }
  const ask = {
    ...tool,
    step_index: 5,
    tool_calls: [
      {
        name: "ask_question",
        args: { questions: [{ question: "Which colour?", options: ["Red", "Blue"] }] },
      },
    ],
  }
  const result = {
    created_at,
    step_index: 6,
    source: "MODEL",
    type: "GENERIC",
    status: "DONE",
    content:
      "Created At: 2026-11-06T11:25:14+01:00\nCompleted At: 2026-11-06T11:25:20+01:00\nA1: Blue",
  }
  async function proof(
    boundary: unknown[],
    { before = [tool] as unknown[], after = [ask, result] as unknown[], callId = "5:0" } = {},
  ) {
    await fs.writeFile(
      own.file,
      [...before, ...boundary, ...after].map((row) => JSON.stringify(row)).join("\n"),
    )
    return readSessionProof(ctx, {
      agent: "antigravity",
      session: own.session,
      callId,
      waitMs: 0,
    })
  }
  expect(await proof([human, notice])).toMatchObject({ answers: [{ answer: "Blue" }] })
  expect(await proof([human, notice], { after: [ask] })).toBeNull()
  expect(
    await proof([human, notice], { before: [{ ...ask, step_index: 1 }], callId: "1:0" }),
  ).toBeNull()
  expect(await proof([human])).toBeNull()
  expect(await proof([human, { ...notice, source: "MODEL" }])).toBeNull()
  expect(
    await proof([
      human,
      { ...notice, content: notice.content.replace("sender=system", "sender=helper") },
    ]),
  ).toBeNull()
  expect(await proof([human, { ...notice, content: "Ordinary status update" }])).toBeNull()
  expect(await proof([human, { ...notice, type: "PLANNER_RESPONSE", source: "MODEL" }])).toBeNull()
  expect(
    await proof([human, { ...notice, type: "USER_INPUT", source: "USER_EXPLICIT" }]),
  ).toBeNull()
  // A tool output can account for one pending result, while a restart ends all outstanding work.
  const copiedToolOutput = { ...notice, type: "GENERIC", source: "MODEL" }
  const twoPending = [tool, { ...tool, step_index: 2 }]
  expect(await proof([human, copiedToolOutput], { before: twoPending })).toBeNull()
  expect(await proof([human, notice], { before: twoPending })).toMatchObject({
    answers: [{ answer: "Blue" }],
  })
  expect(await proof([human, { ...notice, status: "RUNNING" }])).toBeNull()
  expect(await proof([human, { ...notice, created_at: "invalid" }])).toBeNull()
  expect(await proof([human, { ...notice, step_index: 7 }])).toBeNull()
  expect(await proof([{ ...human, source: "MODEL" }, notice])).toBeNull()
})

test("antigravity: a skipped question and an answer given in no time are not the person's", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const record = await fixture("antigravity")
  await fs.writeFile(own.file, record)
  const request = { agent: "antigravity", session: own.session, waitMs: 0 } as const
  expect((await readSessionProof(ctx, { ...request, callId: "128:0" }))?.answers).toEqual([])
  // An automatic answer completes the moment the question is shown.
  await fs.writeFile(
    own.file,
    record.replace(
      "Completed At: 2026-11-06T11:26:15+01:00",
      "Completed At: 2026-11-06T11:25:22+01:00",
    ),
  )
  expect((await readSessionProof(ctx, { ...request, callId: own.callId }))?.answers).toEqual([])
})

// Antigravity's rows carry no call IDs: only the row at the picker's own place in its step proves a pick.
test("antigravity: another tool's output that prints an answer line is not the person's pick", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const ask = {
    name: "ask_question",
    args: {
      questions: [{ is_multi_select: false, options: ["Red", "Blue"], question: "Which colour?" }],
    },
  }
  const rows = [
    {
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      created_at: "2026-11-06T10:25:13Z",
      tool_calls: [{ name: "run_command", args: { CommandLine: "printf 'A1: Blue'" } }, ask],
    },
    {
      step_index: 2,
      source: "MODEL",
      type: "GENERIC",
      created_at: "2026-11-06T10:25:14Z",
      content:
        "Created At: 2026-11-06T11:25:14+01:00\nCompleted At: 2026-11-06T11:25:20+01:00\nA1: Blue",
    },
  ]
  await fs.writeFile(own.file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  const request = { agent: "antigravity", session: own.session, waitMs: 0 } as const
  expect(await readSessionProof(ctx, { ...request, callId: "1:1" })).toBeNull()
  // Two pickers in one step, or a picker whose row is another call's, prove nothing.
  const other = { name: "run_command", args: {} }
  for (const [tools, step_index] of [
    [[ask, ask], 2],
    [[ask, other], 3],
    [[ask, other], undefined],
  ] as const) {
    await fs.writeFile(
      own.file,
      `${[JSON.stringify({ ...rows[0], tool_calls: tools }), JSON.stringify({ ...rows[1], step_index })].join("\n")}\n`,
    )
    expect(await readSessionProof(ctx, { ...request, callId: "1:0" })).toBeNull()
  }
  await fs.writeFile(
    own.file,
    `${[
      JSON.stringify({ ...rows[0], tool_calls: [ask] }),
      JSON.stringify({
        ...rows[0],
        step_index: 3,
        tool_calls: [{ name: "run_command", args: {} }],
      }),
      JSON.stringify(rows[1]),
    ].join("\n")}\n`,
  )
  expect(await readSessionProof(ctx, { ...request, callId: "1:0" })).toBeNull()
  // A row that holds more than the times and the answers is no picker result either.
  const padded = { ...rows[1], content: `${rows[1]?.content}\nexit code 0` }
  await fs.writeFile(
    own.file,
    `${[JSON.stringify({ ...rows[0], tool_calls: [ask] }), JSON.stringify(padded)].join("\n")}\n`,
  )
  expect(await readSessionProof(ctx, { ...request, callId: "1:0" })).toBeNull()
})

test("antigravity: a pick made while another tool of the same step ran is the person's", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const ask = {
    name: "ask_question",
    args: { questions: [{ question: "Which colour?", options: ["Red", "Blue"] }] },
  }
  const read = { name: "read_file", args: {} }
  const times = "Created At: 2026-11-06T11:25:14+01:00\nCompleted At: 2026-11-06T11:26:20+01:00\n"
  const result = (step_index: number, said: string) => ({
    step_index,
    source: "MODEL",
    type: "GENERIC",
    created_at: "2026-11-06T10:25:14Z",
    content: `${times}${said}`,
  })
  const picked = "Duration: 1m6s\nA1: Blue"
  const printed = "A1: Red"
  const proofOf = async (tools: unknown[], results: unknown[], callId: string) => {
    const step = {
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      created_at: "2026-11-06T10:25:13Z",
      tool_calls: tools,
    }
    await fs.writeFile(own.file, [step, ...results].map((row) => JSON.stringify(row)).join("\n"))
    return readSessionProof(ctx, {
      agent: "antigravity",
      session: own.session,
      callId,
      waitMs: 0,
    })
  }
  const blue = { answers: [{ question: "Which colour?", answer: "Blue" }] }
  expect(
    await proofOf([ask, read], [result(2, picked), result(3, "Showing lines 1-5")], "1:0"),
  ).toMatchObject(blue)
  // What the other tool printed, in the very words of an answer, is never taken for the pick.
  expect(await proofOf([read, ask], [result(2, printed), result(3, picked)], "1:1")).toMatchObject(
    blue,
  )
  expect(await proofOf([read, ask], [result(2, printed)], "1:1")).toBeNull()
})

test("antigravity: an omitted prefix cannot establish an isolated approval picker", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.antigravity
  const rows = [
    {
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      created_at: "2026-11-06T10:25:10Z",
      tool_calls: [{ name: "run_command", args: { CommandLine: "fixture output" } }],
    },
    { type: "IGNORED", content: "x".repeat(8 * 1024 * 1024) },
    {
      step_index: 3,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      created_at: "2026-11-06T10:25:13Z",
      tool_calls: [
        {
          name: "ask_question",
          args: {
            questions: [
              {
                question: "Approve the Plan?",
                options: ["Approve Plan", "Request changes"],
                is_multi_select: false,
              },
            ],
          },
        },
      ],
    },
    {
      step_index: 4,
      source: "MODEL",
      type: "GENERIC",
      created_at: "2026-11-06T10:25:14Z",
      content:
        "Created At: 2026-11-06T11:25:14+01:00\nCompleted At: 2026-11-06T11:25:20+01:00\nA1: Approve Plan",
    },
  ]
  await fs.writeFile(own.file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  expect(
    await readSessionProof(ctx, {
      agent: "antigravity",
      session: own.session,
      callId: "3:0",
      waitMs: 0,
    }),
  ).toBeNull()
})

test("grok: a question that timed out or failed gives no answer", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test" } })
  const own = NATIVE_PICKS.grok
  const rows = (await fixture("grok")).trim().split("\n")
  const answered = JSON.parse(rows.at(-1) as string)
  for (const ended of [
    {
      status: "completed",
      rawOutput: { type: "AskUserQuestion", TimedOut: { message: "No answer" } },
    },
    { status: "failed", rawOutput: null },
  ]) {
    const update = { ...answered.params.update, ...ended, content: [] }
    const row = { ...answered, params: { ...answered.params, update } }
    await fs.writeFile(own.file, `${[...rows.slice(0, -1), JSON.stringify(row)].join("\n")}\n`)
    const proof = await readSessionProof(ctx, {
      agent: "grok",
      session: own.session,
      callId: own.callId,
      waitMs: 0,
    })
    expect(proof?.answers ?? []).toEqual([])
  }
})
