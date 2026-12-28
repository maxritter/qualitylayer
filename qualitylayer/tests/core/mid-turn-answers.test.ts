// A message the person sends while the agent works is theirs the same as one sent between turns:
// Claude Code takes it in at the next step ("absorbed_mid_turn") and records it in a queued_command
// attachment, not in a user row, and the prompt hook does not see it. Answers and approvals typed
// that way must bind to the person, and typed words must land on the choice they name.

import { describe, expect, test } from "bun:test"
import { resolveRepo } from "../../src/core/paths.ts"
import {
  answerAsked,
  approvalAsked,
  chatApproval,
  explicitApproval,
  quoteAsked,
  responseAsked,
  typedMessages,
} from "../../src/core/task/prompts.ts"
import { answerQuestion, askQuestion } from "../../src/core/task/question.ts"
import { latestUserMessage, userMessages } from "../../src/core/task/session-proof.ts"
import { createTask } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const session = "persona-session"
const claudePath = `/home/test/.claude/projects/-repo/${session}.jsonl`
const fixture = Bun.file(
  new URL("../fixtures/claude-absorbed-mid-turn.jsonl", import.meta.url),
).text()
const TYPED_AT = Date.parse("2026-10-22T13:05:27.338Z")
const BEFORE = Date.parse("2026-10-22T13:05:00.000Z")

async function setup(extra = "") {
  const world = memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: session } })
  const repo = await resolveRepo(world.ctx)
  if (!repo.ok) throw new Error("missing repo")
  const task = await createTask(world.ctx, repo.data, "Mid-turn answers", { answers: "app" })
  const original = world.ctx.env.get
  world.ctx.env.get = (key) => (key === "QUALITYLAYER_TASK" ? task.slug : original(key))
  await world.fs.writeFile(claudePath, (await fixture) + extra)
  return { ...world, task }
}
const userRow = (words: string, at: string) =>
  `${JSON.stringify({
    type: "user",
    sessionId: session,
    timestamp: at,
    origin: { kind: "human" },
    message: { role: "user", content: words },
  })}\n`

describe("Claude Code: a message absorbed mid-turn", () => {
  test("is read from its queued_command attachment, at the time the person sent it", async () => {
    const { ctx } = await setup()
    const request = { agent: "claude-code" as const, session }
    const messages = await userMessages(ctx, request)
    expect(messages?.map((m) => m?.prompt)).toEqual([
      "Using QualityLayer, continue planning task hello",
      "1. Approve",
    ])
    expect(messages?.[1]?.recordedAt).toBe(TYPED_AT)
    expect(await latestUserMessage(ctx, request)).toMatchObject({ prompt: "1. Approve" })
  })

  test("a background task's notification is nobody's message", async () => {
    const { ctx } = await setup(
      userRow(
        "<task-notification>\n<task-id>x</task-id>\n</task-notification>",
        "2026-10-22T13:08:33.000Z",
      ).replace(
        '"origin":{"kind":"human"}',
        '"origin":{"kind":"task-notification","producer":"session-task"}',
      ),
    )
    const found = await userMessages(ctx, { agent: "claude-code", session })
    expect(found?.map((m) => m?.prompt)).not.toContain(expect.stringContaining("task-notification"))
    expect((await latestUserMessage(ctx, { agent: "claude-code", session }))?.prompt).toBe(
      "1. Approve",
    )
  })

  test("approves the Plan though the hook never saw it", async () => {
    const { ctx, task } = await setup()
    expect(await approvalAsked(ctx, task, session, "1. Approve", BEFORE)).toBe(true)
    expect(await approvalAsked(ctx, task, session, "approve", BEFORE)).toBe(true)
    expect(await responseAsked(ctx, task, session, "1. Approve", BEFORE)).toBe(true)
    expect(await quoteAsked(ctx, task, session, "Approve")).toBe(true)
  })

  test("is not older than the gate it answers", async () => {
    const { ctx, task } = await setup()
    expect(await approvalAsked(ctx, task, session, "1. Approve", TYPED_AT + 1)).toBe(false)
    expect(await typedMessages(ctx, task, session, TYPED_AT + 1)).toEqual([])
  })

  test("belongs to its own session only", async () => {
    const { ctx, task } = await setup()
    expect(await approvalAsked(ctx, task, "another-session", "1. Approve", BEFORE)).toBe(false)
  })

  test("a later message of the person's leaves an approval or an answer they typed theirs", async () => {
    const { ctx, task } = await setup(
      userRow("Wait, change the scope first", "2026-10-22T13:06:00.000Z"),
    )
    // The words stay the person's; whether a later message withdraws them is the agent's reading.
    expect(await approvalAsked(ctx, task, session, "1. Approve", BEFORE)).toBe(true)
    // Several answers sent back to back: each is the person's, not only the last one.
    expect(await answerAsked(ctx, task, session, "1. Approve", BEFORE)).toBe(true)
    expect(await answerAsked(ctx, task, session, "Wait, change the scope first", BEFORE)).toBe(true)
    expect(await answerAsked(ctx, task, session, "something else", BEFORE)).toBe(false)
  })

  test("words the person never typed are refused", async () => {
    const { ctx, task } = await setup()
    expect(await answerAsked(ctx, task, session, "2", BEFORE)).toBe(false)
    expect(await approvalAsked(ctx, task, session, "approve and ship", BEFORE)).toBe(false)
  })
})

test("a number in front of Approve is an approval only for the first choice", () => {
  for (const words of [
    "1. Approve",
    "1) approve",
    "1 approve",
    "option 1: Approve",
    "/ql 1. approve",
    "approve",
  ])
    expect(chatApproval(words) && explicitApproval(words)).toBe(true)
  for (const words of [
    "2. Approve",
    "1. Request changes",
    "10. Approve",
    "do not approve",
    "1. Approve it and ship",
  ])
    expect(chatApproval(words) || explicitApproval(words)).toBe(false)
})

describe("the other agents record a message sent mid-turn as their own user row", () => {
  const codexRow = (payload: object, at: string) =>
    `${JSON.stringify({ type: "event_msg", timestamp: at, payload })}\n`
  test("Codex: a user_message between a tool call and its output", async () => {
    const { ctx } = memCtx({ env: { HOME: "/home/test" } })
    const meta = JSON.stringify({
      type: "session_meta",
      timestamp: "2026-10-22T13:00:00.000Z",
      payload: { id: "codex-one", cwd: "/repo" },
    })
    const call = JSON.stringify({
      type: "response_item",
      timestamp: "2026-10-22T13:05:20.000Z",
      payload: { type: "function_call", name: "shell", call_id: "c1", arguments: "{}" },
    })
    const output = JSON.stringify({
      type: "response_item",
      timestamp: "2026-10-22T13:05:40.000Z",
      payload: { type: "function_call_output", call_id: "c1", output: "ok" },
    })
    await ctx.fs.writeFile(
      "/home/test/.codex/sessions/2026/10/22/rollout-now-codex-one.jsonl",
      `${meta}\n${call}\n${codexRow({ type: "user_message", message: "1. Approve" }, "2026-10-22T13:05:27.000Z")}${output}\n`,
    )
    const found = await userMessages(ctx, { agent: "codex", session: "codex-one" })
    expect(found?.map((m) => [m?.prompt, m?.recordedAt])).toEqual([
      ["1. Approve", Date.parse("2026-10-22T13:05:27.000Z")],
    ])
  })

  test("Pi: a user message between a tool call and its result", async () => {
    const { ctx } = memCtx({ env: { HOME: "/home/test" } })
    const rows = [
      { type: "session", id: "pi-one", cwd: "/repo", timestamp: "2026-10-22T13:00:00.000Z" },
      {
        type: "message",
        timestamp: "2026-10-22T13:05:20.000Z",
        message: { role: "assistant", content: [] },
      },
      {
        type: "message",
        timestamp: "2026-10-22T13:05:27.000Z",
        message: { role: "user", content: [{ type: "text", text: "1" }] },
      },
      {
        type: "message",
        timestamp: "2026-10-22T13:05:40.000Z",
        message: { role: "toolResult", content: [] },
      },
    ]
    await ctx.fs.writeFile(
      "/home/test/.pi/agent/sessions/--repo--/now_pi-one.jsonl",
      `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
    )
    const found = await userMessages(ctx, { agent: "pi", session: "pi-one" })
    expect(found?.map((m) => m?.prompt)).toEqual(["1"])
  })
})

describe("typed answers land on the choice they name", () => {
  const CHOICES = [{ label: "Hello, World!" }, { label: "Hello, world!" }, { label: "hello world" }]
  async function open(choices: { label: string }[] = CHOICES, recommended = 0) {
    const world = memCtx()
    const repo = await resolveRepo(world.ctx)
    if (!repo.ok) throw new Error("missing repo")
    const task = await createTask(world.ctx, repo.data, "Typed answers", { answers: "app" })
    await askQuestion(world.ctx, task, {
      id: "print",
      question: "What should it print?",
      choices,
      recommended,
    } as never)
    return { ...world, task }
  }

  test("an exact label wins over a label that differs only in case", async () => {
    const { ctx, task } = await open()
    const done = await answerQuestion(ctx, task, "Hello, world!", { via: "chat" })
    expect(done.ok && done.data.choice).toBe("Hello, world!")
  })

  test("a bare number answers with the label of that choice", async () => {
    const { ctx, task } = await open()
    const done = await answerQuestion(ctx, task, "2", { via: "chat" })
    expect(done.ok && done.data.choice).toBe("Hello, world!")
    expect(done.ok && done.data.entry?.words).toBeUndefined()
  })

  test("the person's own words that name no choice stay their own answer", async () => {
    const { ctx, task } = await open()
    const done = await answerQuestion(ctx, task, "print the date instead", { via: "chat" })
    expect(done.ok && done.data.choice).toBe("print the date instead")
    expect(done.ok && done.data.entry?.words).toBe(true)
  })

  test("a number beyond the choices stays words", async () => {
    const { ctx, task } = await open()
    const done = await answerQuestion(ctx, task, "7", { via: "chat" })
    expect(done.ok && done.data.entry?.words).toBe(true)
  })
})
