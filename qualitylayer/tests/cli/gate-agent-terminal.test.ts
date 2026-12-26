// `gate decide approve` at a terminal: a terminal alone is not the person. An agent can give its
// command a terminal (a PTY), so inside an agent's session only the person's words approve.

import { afterEach, expect, test } from "bun:test"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import {
  ensureFinalReview,
  readGate,
  recordChatApproval,
  reopenVerify,
  wait,
} from "../../src/core/gate/gate.ts"
import { compass } from "../../src/core/next.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { observePickerCompletion } from "../../src/core/task/picker-completion.ts"
import { recordPrompt } from "../../src/core/task/prompts.ts"
import { patchReadme, readEvents } from "../../src/core/task/store.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const streams = [process.stdin, process.stdout] as const
const before = streams.map((stream) => Object.getOwnPropertyDescriptor(stream, "isTTY"))

function terminal(): void {
  for (const stream of streams)
    Object.defineProperty(stream, "isTTY", { value: true, configurable: true })
}

afterEach(() => {
  streams.forEach((stream, index) => {
    const descriptor = before[index]
    if (descriptor) Object.defineProperty(stream, "isTTY", descriptor)
    else delete (stream as { isTTY?: boolean }).isTTY
  })
})

async function review(env: Record<string, string>) {
  const f = await verifyFixture(undefined, { env })
  await f.judge()
  await writeAgentVerify(f)
  const task = await f.reload()
  const gate = await ensureFinalReview(f.ctx, task)
  if (!gate) throw new Error("Missing Review")
  return { ...f, task, gate }
}

for (const [agent, env] of [
  ["Codex session id", { CODEX_SESSION_ID: "build-session" }],
  ["Claude Code session", { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "build-session" }],
  ["agent that names no session", { QUALITYLAYER_AGENT: "pi" }],
] as const)
  test(`an agent's command with a terminal does not approve its own Review (${agent})`, async () => {
    const f = await review(env)
    terminal()
    const decided = await gateCmd(f.ctx, ["decide", "approve"])
    expect(decided.ok).toBe(false)
    if (decided.ok) throw new Error("approved")
    expect(decided.error.message).toContain("Only a person approves a gate")
    expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  })

test("words the person did not type do not approve from an agent's terminal either", async () => {
  const f = await review({ CODEX_SESSION_ID: "build-session" })
  terminal()
  const decided = await gateCmd(f.ctx, ["decide", "approve", "--asked", "approve"])
  expect(decided.ok).toBe(false)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
})

test("a person's typed approval during a recheck saves and closes the task, as the App's click does", async () => {
  const f = await review({})
  // A change during the review reopened it (Verify rechecking); nothing is open when the person approves.
  const reopened = await reopenVerify(f.ctx, f.task)
  expect(reopened?.ok).toBe(true)
  expect((await f.reload()).stage).toBe("verify")
  terminal()
  const decided = await gateCmd(f.ctx, ["decide", "approve"])
  expect(decided.ok, JSON.stringify(decided)).toBe(true)
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.id).toBe(f.gate.id)
  expect(approved?.decision).toBe("approved")
  expect(approved?.approvedDuring).toBe("verify")
  expect(approved?.settled).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
})

const closedOnce = async (f: Awaited<ReturnType<typeof review>>) => {
  expect((await f.reload()).stage).toBe("shipped")
  const gate = await readGate(f.ctx, f.task)
  expect(gate?.id).toBe(f.gate.id)
  expect(gate?.decision).toBe("approved")
  expect(gate?.settled).toBe(true)
  const events = await readEvents(f.ctx, f.task)
  expect(
    events.filter((event) => event.event === "gate_decided" && event.target === "final"),
  ).toHaveLength(1)
  expect(events.filter((event) => event.event === "task_shipped")).toHaveLength(1)
}

test("what an agent sends to its own session headless is no approval, by the hook or quoted", async () => {
  const session = "review-session"
  const claude = (f: Awaited<ReturnType<typeof review>>, content: string, entrypoint: string) => ({
    ...{ type: "user", sessionId: session, timestamp: f.clock.now(), entrypoint },
    message: { role: "user", content },
  })
  const codex = (f: Awaited<ReturnType<typeof review>>, text: string, trigger: string) =>
    [
      { type: "task_started", turn_attribution: { turn_trigger: trigger } },
      { type: "user_message", message: text },
    ].map((payload) => ({ type: "event_msg", timestamp: f.clock.now(), payload }))
  const meta = { type: "session_meta", payload: { id: session, cwd: "/repo", source: "cli" } }
  for (const [env, file, rows] of [
    [
      { CLAUDE_CODE_SESSION_ID: session },
      `.claude/projects/-repo/${session}.jsonl`,
      (f: Awaited<ReturnType<typeof review>>) => [
        claude(f, "show me the diff first", "cli"),
        claude(f, "approve", "sdk-cli"),
      ],
    ],
    [
      { CODEX_THREAD_ID: session },
      `.codex/sessions/2026/12/26/rollout-now-${session}.jsonl`,
      (f: Awaited<ReturnType<typeof review>>) => [
        meta,
        ...codex(f, "show me the diff first", "user"),
        ...codex(f, "approve", "exec"),
      ],
    ],
  ] as const) {
    const f = await review({ HOME: "/home/test", ...env })
    await bindSession(f.ctx, f.task)
    f.clock.set(f.clock.now() + 5_000)
    await f.ctx.fs.writeFile(
      `/home/test/${file}`,
      rows(f)
        .map((row) => JSON.stringify(row))
        .join("\n"),
    )
    expect(await recordPrompt(f.ctx, { session, prompt: "approve" })).toBe(false)
    expect(await recordChatApproval(f.ctx, { session, prompt: "approve" })).toBeNull()
    expect((await gateCmd(f.ctx, ["decide", "approve", "--asked", "approve"])).ok).toBe(false)
    expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  }
})

/** The person types `words` into the session's chat, as Claude Code's transcript and the prompt hook keep it. */
async function typed(f: Awaited<ReturnType<typeof review>>, session: string, words: string) {
  f.clock.set(f.clock.now() + 5_000)
  await f.ctx.fs.writeFile(
    `/home/test/.claude/projects/-repo/${session}.jsonl`,
    JSON.stringify({
      type: "user",
      sessionId: session,
      timestamp: f.clock.now(),
      message: { role: "user", content: words },
    }),
  )
  expect(await recordPrompt(f.ctx, { session, prompt: words })).toBe(true)
}

const CHAT = { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "review-session" }

test("the person's approval at their own terminal closes the task at once: no verb, no wait", async () => {
  const f = await review({})
  terminal()
  const decided = await gateCmd(f.ctx, ["decide", "approve"])
  expect(decided.ok, JSON.stringify(decided)).toBe(true)
  await closedOnce(f)
  // The agent's next read moves nothing.
  expect((await compass(f.ctx)).ok).toBe(true)
  await closedOnce(f)
})

test("approve typed in the session's chat closes the task at once", async () => {
  const f = await review(CHAT)
  await bindSession(f.ctx, f.task)
  await typed(f, CHAT.CLAUDE_CODE_SESSION_ID, "approve")
  const told = await recordChatApproval(f.ctx, {
    session: CHAT.CLAUDE_CODE_SESSION_ID,
    prompt: "approve",
  })
  expect(told).not.toBeNull()
  expect((await readGate(f.ctx, f.task))?.by).toBe("chat")
  await closedOnce(f)
  expect((await compass(f.ctx)).ok).toBe(true)
  await closedOnce(f)
})

test("the agent's `gate decide approve --asked` with the person's own words closes the task at once", async () => {
  const f = await review(CHAT)
  await bindSession(f.ctx, f.task)
  await typed(f, CHAT.CLAUDE_CODE_SESSION_ID, "approve")
  const decided = await gateCmd(f.ctx, ["decide", "approve", "--asked", "approve"])
  expect(decided.ok, JSON.stringify(decided)).toBe(true)
  await closedOnce(f)
})

test("a wait for approval running when the approval lands hears it once and closes nothing a second time", async () => {
  const f = await review({})
  terminal()
  // The person approves at their own terminal; the agent's status check hears it and closes nothing a second time.
  const decided = await gateCmd(f.ctx, ["decide", "approve"])
  expect(decided.ok, JSON.stringify(decided)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const heard = await wait(f.ctx, f.task)
  expect(heard.ok && heard.data.decision).toBe("approved")
  await closedOnce(f)
  // Its next read moves nothing. Until it runs `ship`, a second read hears the same approval again
  // (the landing steps are still its move) and closes nothing a second time.
  expect((await compass(f.ctx)).ok).toBe(true)
  await closedOnce(f)
  const again = await wait(f.ctx, await f.reload())
  expect(again.ok && again.data.decision).toBe("approved")
  await closedOnce(f)
})

test("a person at their own terminal, in no agent session, approves", async () => {
  const f = await review({})
  terminal()
  const decided = await gateCmd(f.ctx, ["decide", "approve"])
  expect(decided.ok, JSON.stringify(decided)).toBe(true)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
})

// The final step's text has the agent ask the one approval from the reply's `your_turn` and
// `chat_review`; the gate is already open, so the reply that turns to the person carries both.
const REPLY = { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "final-reply-session" }

test("approvals in the App: the reply that turns Verify to the person asks nothing in the chat", async () => {
  const f = await verifyFixture(undefined, { env: REPLY })
  await patchReadme(f.ctx, f.task, { answers: "app" })
  const reply = await f.judge()
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("final")
  expect(reply.data.chat_review).toBeUndefined()
})

test("approvals in the agent: the reply that turns Verify to the person carries its approval question and direct picker approval closes the task", async () => {
  const f = await verifyFixture(undefined, { env: REPLY })
  await patchReadme(f.ctx, f.task, { answers: "terminal" })
  await bindSession(f.ctx, f.task)
  const reply = await f.judge()
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("final")
  expect(reply.data.your_turn).toEqual(expect.any(String))
  const review = reply.data.chat_review as { gate: string; question: string }[]
  expect(review.at(-1)).toMatchObject({ gate: "final", question: "Approve the change?" })
  const pickerCalls = (reply.data.chat_questions as { calls?: unknown[] } | undefined)?.calls
  expect(pickerCalls).toHaveLength(1)
  const call = pickerCalls?.[0] as {
    questions: { question: string; options: { label: string }[] }[]
  }
  const firstQuestion = call.questions[0]
  const approveLabel = firstQuestion?.options.find((o) => o.label.startsWith("Approve"))?.label
  if (!firstQuestion || !approveLabel) throw new Error("missing Approve option")
  const answers = { [firstQuestion.question]: [approveLabel] }
  f.clock.set(f.clock.now() + 5_000)
  await f.ctx.fs.writeFile(
    `/home/test/.claude/projects/-repo/${REPLY.CLAUDE_CODE_SESSION_ID}.jsonl`,
    `${[
      {
        sessionId: REPLY.CLAUDE_CODE_SESSION_ID,
        timestamp: new Date(f.clock.now()).toISOString(),
        message: {
          role: "assistant",
          content: [{ type: "tool_use", id: "final-direct", name: "AskUserQuestion", input: call }],
        },
      },
      {
        sessionId: REPLY.CLAUDE_CODE_SESSION_ID,
        timestamp: new Date(f.clock.now() + 1).toISOString(),
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "final-direct", content: "answered" }],
        },
        toolUseResult: { answers },
      },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n")}\n`,
  )
  const observed = await observePickerCompletion(f.ctx, await f.reload(), {
    session_id: REPLY.CLAUDE_CODE_SESSION_ID,
    tool_name: "AskUserQuestion",
    tool_use_id: "final-direct",
    tool_input: call,
  })
  expect(observed).toMatchObject({ recorded: 1, pending: 0 })
  expect((await readGate(f.ctx, await f.reload()))?.decision).toBe("approved")
  expect((await f.reload()).stage).toBe("shipped")
})

test("approvals in the App: a direct picker approval for the final gate is refused", async () => {
  const f = await verifyFixture(undefined, { env: REPLY })
  await patchReadme(f.ctx, f.task, { answers: "app" })
  await bindSession(f.ctx, f.task)
  const reply = await f.judge()
  if (!reply.ok) throw new Error(reply.error.message)
  const forgedCall = {
    questions: [
      {
        question: "Approve the change?",
        options: [{ label: "Approve" }, { label: "Request changes" }],
      },
    ],
  }
  const answers = { "Approve the change?": ["Approve"] }
  f.clock.set(f.clock.now() + 5_000)
  await f.ctx.fs.writeFile(
    `/home/test/.claude/projects/-repo/${REPLY.CLAUDE_CODE_SESSION_ID}.jsonl`,
    `${[
      {
        sessionId: REPLY.CLAUDE_CODE_SESSION_ID,
        timestamp: new Date(f.clock.now()).toISOString(),
        message: {
          role: "assistant",
          content: [
            { type: "tool_use", id: "forged-final", name: "AskUserQuestion", input: forgedCall },
          ],
        },
      },
      {
        sessionId: REPLY.CLAUDE_CODE_SESSION_ID,
        timestamp: new Date(f.clock.now() + 1).toISOString(),
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "forged-final", content: "answered" }],
        },
        toolUseResult: { answers },
      },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n")}\n`,
  )
  const observed = await observePickerCompletion(f.ctx, await f.reload(), {
    session_id: REPLY.CLAUDE_CODE_SESSION_ID,
    tool_name: "AskUserQuestion",
    tool_use_id: "forged-final",
    tool_input: forgedCall,
  })
  expect(observed).toMatchObject({ recorded: 0, pending: 0 })
  expect((await readGate(f.ctx, await f.reload()))?.decision).toBe("pending")
})
