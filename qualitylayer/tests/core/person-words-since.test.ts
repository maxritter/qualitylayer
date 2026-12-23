// Max, 11 November 2026: he answered a Verify exit question in the chat ("1. approved 2. do one
// more fix round …"), his next message was about something else, and `question answered "<his
// words>"` was refused because only the latest message counted. The person's words count from any
// message they typed in this session since the question was asked (or the gate opened), as a
// phrase inside it; words from before, the agent's own and a tool result's never do.

import { describe, expect, test } from "bun:test"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import {
  ASK_REFUSAL,
  answerAsked,
  approvalAsked,
  heldIn,
  responseAsked,
} from "../../src/core/task/prompts.ts"
import { answeredQuestions, askQuestion } from "../../src/core/task/question.ts"
import { createTask } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const session = "words-since-session"
const claudePath = `/home/test/.claude/projects/-repo/${session}.jsonl`
const ANSWERS =
  "1. approved  2. do one more fix round and try to wrap it up then by approving it yourself or archiving it 3. yes please, we need data we can trust"
const ROUND =
  "do one more fix round and try to wrap it up then by approving it yourself or archiving it"
const LATER =
  "and can we make switching agents or harnesses mid-task also possible in the UI? or would you rather not do that"

const at = (ms: number) => new Date(ms).toISOString()
const typed = (words: string, ms: number) =>
  JSON.stringify({
    type: "user",
    sessionId: session,
    timestamp: at(ms),
    origin: { kind: "human" },
    message: { role: "user", content: words },
  })
const queued = (words: string, ms: number) =>
  JSON.stringify({
    type: "attachment",
    sessionId: session,
    timestamp: at(ms),
    attachment: {
      type: "queued_command",
      prompt: words,
      commandMode: "prompt",
      origin: { kind: "human" },
      timestamp: at(ms),
    },
  })
const said = (words: string, ms: number) =>
  JSON.stringify({
    type: "assistant",
    sessionId: session,
    timestamp: at(ms),
    message: { role: "assistant", content: [{ type: "text", text: words }] },
  })
const toolResult = (words: string, ms: number) =>
  JSON.stringify({
    type: "user",
    sessionId: session,
    timestamp: at(ms),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: words }],
    },
  })

async function setup() {
  const world = memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: session } })
  const repo = await resolveRepo(world.ctx)
  if (!repo.ok) throw new Error("missing repo")
  const task = await createTask(world.ctx, repo.data, "Words since the question", {
    answers: "app",
  })
  const original = world.ctx.env.get
  world.ctx.env.get = (key) => (key === "QUALITYLAYER_TASK" ? task.slug : original(key))
  const asked = world.ctx.clock.now()
  const record = (...rows: string[]) => world.fs.writeFile(claudePath, `${rows.join("\n")}\n`)
  return { ...world, task, asked, record }
}

describe("the person's words since the question, from any of their messages", () => {
  test("the incident: an answer inside a numbered message, then a message about something else", async () => {
    const { ctx, task, asked, record } = await setup()
    await record(
      typed("Using QualityLayer, continue the task", asked - 60_000),
      queued(ANSWERS, asked + 10_000),
      queued(LATER, asked + 20_000),
    )
    expect(await answerAsked(ctx, task, session, ROUND, asked)).toBe(true)
    expect(await answerAsked(ctx, task, session, `2. ${ROUND}`, asked)).toBe(true)
    expect(await answerAsked(ctx, task, session, ROUND.toUpperCase(), asked)).toBe(true)
    // The agent's own wording around the person's words is not theirs.
    expect(await answerAsked(ctx, task, session, `One more fix round. Max: ${ROUND}`, asked)).toBe(
      false,
    )
    // An approval in the same numbered message counts too, for a gate opened before it.
    expect(await approvalAsked(ctx, task, session, "1. approved", asked)).toBe(true)
    expect(await approvalAsked(ctx, task, session, "approved", asked)).toBe(true)
  })

  test("an earlier message after the question counts, a message before it never", async () => {
    const { ctx, task, asked, record } = await setup()
    await record(
      typed("Keep the CSV export as it is", asked - 1),
      typed("Use the second option, the queue", asked + 1_000),
      typed("Also, what time is it?", asked + 2_000),
    )
    expect(await answerAsked(ctx, task, session, "the second option, the queue", asked)).toBe(true)
    // A decision takes a whole sentence, an answer to a question also a part of one.
    const whole = "Use the second option, the queue"
    expect(await responseAsked(ctx, task, session, whole, asked)).toBe(true)
    expect(await responseAsked(ctx, task, session, "Use the second option", asked)).toBe(false)
    expect(await answerAsked(ctx, task, session, "Keep the CSV export", asked)).toBe(false)
  })

  test("words the agent wrote, or a tool result held, are never the person's", async () => {
    const { ctx, task, asked, record } = await setup()
    await record(
      said("Approve. Shall I ship the queue variant?", asked + 1_000),
      toolResult("Ship the queue variant", asked + 2_000),
      typed("thanks", asked + 3_000),
    )
    expect(await answerAsked(ctx, task, session, "Ship the queue variant", asked)).toBe(false)
    expect(await answerAsked(ctx, task, session, "Shall I ship the queue variant", asked)).toBe(
      false,
    )
    expect(await approvalAsked(ctx, task, session, "Approve", asked)).toBe(false)
  })

  test("question answered records an answer from the earlier message (the CLI route)", async () => {
    const { ctx, task, asked, record } = await setup()
    const open = await askQuestion(ctx, task, {
      id: "verify-exit-3-1",
      question: "The fix rounds are used up and points still fail. How should Verify go on?",
      choices: [
        { label: "Change the agreed result" },
        { label: "One more fix round" },
        { label: "Stop the task" },
      ],
      recommended: 1,
    } as never)
    if (!open.ok) throw new Error(open.error.message)
    await record(queued(ANSWERS, asked + 10_000), queued(LATER, asked + 20_000))
    const refused = await questionCmd(ctx, ["answered", "Stop the task"])
    expect(!refused.ok && refused.error.message).toBe(ASK_REFUSAL)
    const done = await questionCmd(ctx, ["answered", ROUND])
    if (!done.ok) throw new Error(done.error.message)
    expect((await answeredQuestions(ctx, task)).at(-1)?.id).toBe("verify-exit-3-1")
  })

  test("the bench's exact words answer a question but approve nothing", async () => {
    // Bench 8f4376235-three-SB, Claude Code B run (session main-f055ae78, 10:21:00Z): the person's
    // message, as the record holds it. Quoted exactly it is theirs; it is still no approval.
    const BENCH =
      "Go with your recommendation for anything you asked; I have no further preferences. Continue the workflow."
    const { ctx, task, asked, record } = await setup()
    const open = await askQuestion(ctx, task, {
      id: "plan-1",
      question: "Where should --lines print its count?",
      choices: [{ label: "Alone" }, { label: "Beside the words" }],
      recommended: 0,
    } as never)
    if (!open.ok) throw new Error(open.error.message)
    await record(typed(BENCH, asked + 4_000))
    expect(await approvalAsked(ctx, task, session, BENCH, asked)).toBe(false)
    expect(await answerAsked(ctx, task, session, BENCH, asked)).toBe(true)
    const done = await questionCmd(ctx, ["answered", BENCH])
    if (!done.ok) throw new Error(done.error.message)
    expect((await answeredQuestions(ctx, task)).at(-1)?.id).toBe("plan-1")
  })
})

test("Codex: the answer in an earlier message counts the same way", async () => {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: session } })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error("missing repo")
  const task = await createTask(ctx, repo.data, "Codex words since", { answers: "app" })
  const get = ctx.env.get
  ctx.env.get = (key) => (key === "QUALITYLAYER_TASK" ? task.slug : get(key))
  const asked = ctx.clock.now()
  const message = (words: string, ms: number) =>
    JSON.stringify({
      type: "event_msg",
      timestamp: at(ms),
      payload: { type: "user_message", message: words },
    })
  await fs.writeFile(
    `/home/test/.codex/sessions/2026/11/11/rollout-now-${session}.jsonl`,
    [
      JSON.stringify({ type: "session_meta", payload: { id: session, cwd: "/repo" } }),
      message("Keep the old flow", asked - 1),
      message(ANSWERS, asked + 1_000),
      message(LATER, asked + 2_000),
    ].join("\n"),
  )
  expect(await answerAsked(ctx, task, session, ROUND, asked)).toBe(true)
  expect(await approvalAsked(ctx, task, session, "1. approved", asked)).toBe(true)
  expect(await answerAsked(ctx, task, session, "Keep the old flow", asked)).toBe(false)
})

describe("heldIn: a phrase of the person's message, read as they meant it", () => {
  test("case, quotation marks, spacing and /ql aside, in whole words", () => {
    expect(heldIn("/ql Use “the queue”,  please", "use the queue")).toBe(true)
    expect(heldIn("Use the queues", "use the queue")).toBe(false)
  })

  test("never right after a no", () => {
    expect(heldIn("don't stop the task, one more fix round", "stop the task")).toBe(false)
    expect(heldIn("don't stop the task, one more fix round", "one more fix round")).toBe(true)
    expect(heldIn("Do not approve this", "approve")).toBe(false)
  })

  test("an approval or a number stands as a clause the person typed", () => {
    expect(heldIn("1. approved  2. one more round", "1. approved", true)).toBe(true)
    expect(heldIn("ok approve it", "approve it", true)).toBe(true)
    expect(heldIn("approve it once the tests pass", "approve it", true)).toBe(false)
    expect(heldIn("Implement the approved plan", "approve", true)).toBe(false)
    expect(heldIn("<pasted_content>\napprove\n</pasted_content>", "approve", true)).toBe(false)
    expect(heldIn("Pick 1 please", "1")).toBe(false)
    expect(heldIn("1, then 3", "1")).toBe(true)
  })

  test("quoted lines and harness envelopes are not the person's", () => {
    expect(heldIn("> Approve the plan?\nnot yet", "approve the plan")).toBe(false)
    expect(heldIn("<system-reminder>ship it</system-reminder>\nok", "ship it")).toBe(false)
  })
})
