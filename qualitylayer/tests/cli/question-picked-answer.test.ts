// A pick in the agent's own dialog is the person's answer. An agent reports it with `question answered`,
// as it does typed words, though no message of the person's holds it (seen on Antigravity, 28 December
// 2026: refused, then recorded in silence, and the agent stopped to ask a second time).

import { expect, test } from "bun:test"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { chatQuestions } from "../../src/core/task/chat-questions.ts"
import { answeredQuestions, openQuestion, showQuestion } from "../../src/core/task/question.ts"
import { createTask } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const SESSION = "0a1b2c3d-0000-4000-8000-000000000001"
const RECORD = `/home/test/.gemini/antigravity-cli/brain/${SESSION}/.system_generated/logs/transcript.jsonl`

async function asked() {
  const w = memCtx({
    env: {
      HOME: "/home/test",
      QUALITYLAYER_AGENT: "antigravity",
      ANTIGRAVITY_CONVERSATION_ID: SESSION,
    },
  })
  const repo = await resolveRepo(w.ctx)
  if (!repo.ok) throw new Error("No fixture repository")
  const task = await createTask(w.ctx, repo.data, "Expense export", { answers: "terminal" })
  await bindSession(w.ctx, task)
  const shown = await showQuestion(
    w.ctx,
    task,
    { id: "format", question: "Which format?", choices: ["CSV", "JSON"], recommended: 0 },
    { agent: "antigravity" },
  )
  if (!shown.ok) throw new Error(shown.error.message)
  const [args] = (await chatQuestions(w.ctx, [shown.data], { agent: "antigravity" })).calls
  /** The person picks the second choice in the dialog; nothing is typed. */
  const pick = async () => {
    const time = (plus: number) => new Date(w.clock.now() + plus).toISOString()
    const rows = [
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: time(1000),
        tool_calls: [{ name: "ask_question", args }],
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "GENERIC",
        created_at: time(2000),
        content: `Created At: ${time(2000)}\nCompleted At: ${time(9000)}\nA1: JSON`,
      },
    ]
    await w.fs.writeFile(RECORD, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
    w.clock.set(w.clock.now() + 10_000)
  }
  return { ...w, task, pick }
}

test("the pick is recorded when the agent reports it, and naming it again says the same", async () => {
  const { ctx, task, pick } = await asked()
  await pick()
  expect(await questionCmd(ctx, ["answered", "--id", "format", "JSON"])).toMatchObject({
    ok: true,
    data: { recorded: true, answered: { id: "format", choice: "JSON", via: "chat" } },
  })
  expect(await openQuestion(ctx, task)).toBeNull()
  expect(await questionCmd(ctx, ["answered", "--id", "format", "JSON"])).toMatchObject({
    ok: true,
    data: { recorded: true, answered: { choice: "JSON" } },
  })
  expect(await answeredQuestions(ctx, task)).toHaveLength(1)
})

test("words the person never picked or typed are still refused", async () => {
  const { ctx, task } = await asked()
  expect(await questionCmd(ctx, ["answered", "--id", "format", "JSON"])).toMatchObject({
    ok: false,
    error: { code: "bad_args" },
  })
  expect((await openQuestion(ctx, task))?.id).toBe("format")
})
