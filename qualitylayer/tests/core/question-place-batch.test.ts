// The start's place question ("Where do you want to answer and approve?") is asked on its own and
// then stands first in the first batch. However that batch is answered (in the App, in chat, one at a
// time, after a reload), the questions behind it stay open until each is answered, and a task whose
// place question was answered by an earlier version finds them again.
import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { readGate } from "../../src/core/gate/gate.ts"
import {
  OPEN_PLAN_QUESTIONS,
  validateApprovalGuards,
} from "../../src/core/gate/gate-record-guards.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { compass } from "../../src/core/next/compass.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { PLACE_QUESTION_ID } from "../../src/core/task/place.ts"
import { openQuestion, openQuestions } from "../../src/core/task/question.ts"
import { answerFromApp, askPlace } from "../../src/core/task/question-app.ts"
import {
  answerBatch,
  answerBatchInChat,
  askBatch,
  cancelBatch,
} from "../../src/core/task/question-batch.ts"
import { openPath } from "../../src/core/task/question-store.ts"
import { questionsHoldNote } from "../../src/core/task/question-waiting.ts"
import { createTask, loadTask } from "../../src/core/task/store.ts"
import { taskSummary } from "../../src/server/api-summary.ts"
import { memCtx } from "../helpers/memCtx.ts"

const member = (id: string) => ({
  id,
  question: `Choose ${id}?`,
  choices: [{ label: "Yes" }, { label: "No" }],
  recommended: 0,
  points: [1],
})

/** A first task: the place question is open, then the agent asks two questions of its own. */
async function firstTask() {
  const mem = memCtx({
    env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "session-a", QUALITYLAYER_NO_COCKPIT: "1" },
  })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("no repo")
  const task = await createTask(mem.ctx, repo.data, "a first task")
  await bindSession(mem.ctx, task)
  expect((await askPlace(mem.ctx, task, "claude-code")).ok).toBe(true)
  const batch = { id: "b1", questions: [member("q1"), member("q2")] }
  expect((await askBatch(mem.ctx, task, batch, { agent: "claude-code" })).ok).toBe(true)
  const reload = async () => (await loadTask(mem.ctx, repo.data, task.slug)) ?? task
  const openIds = async () => (await openQuestions(mem.ctx, task)).map((q) => q.id)
  return { ctx: mem.ctx, fs: mem.fs, task, reload, openIds }
}

const inApp = (f: Awaited<ReturnType<typeof firstTask>>, id: string) =>
  answerBatch(f.ctx, f.task, { batch: "b1", id, choice: 1 }, { via: "app" })

describe("the first-run question in front of a batch", () => {
  test("answered in the App, one at a time: the next question shows until the last is answered", async () => {
    const f = await firstTask()
    expect(await f.openIds()).toEqual([PLACE_QUESTION_ID, "q1", "q2"])
    expect((await inApp(f, PLACE_QUESTION_ID)).ok).toBe(true)
    expect((await openQuestion(f.ctx, f.task))?.id).toBe("q1")
    expect(await f.openIds()).toEqual(["q1", "q2"])
    expect((await inApp(f, "q1")).ok).toBe(true)
    expect((await openQuestion(f.ctx, f.task))?.id).toBe("q2")
    expect((await inApp(f, "q2")).ok).toBe(true)
    expect(await openQuestion(f.ctx, f.task)).toBeNull()
    expect(await f.openIds()).toEqual([])
  })

  test("answered in chat: the questions behind it stay open", async () => {
    const f = await firstTask()
    const said = await answerBatchInChat(f.ctx, f.task, PLACE_QUESTION_ID, "In the App")
    expect(said.ok).toBe(true)
    expect((await openQuestion(f.ctx, f.task))?.id).toBe("q1")
    expect((await answerBatchInChat(f.ctx, f.task, "q1", "Yes")).ok).toBe(true)
    expect((await openQuestion(f.ctx, f.task))?.id).toBe("q2")
  })

  test("answered last, with the others before it", async () => {
    const f = await firstTask()
    expect((await inApp(f, "q1")).ok).toBe(true)
    expect((await inApp(f, "q2")).ok).toBe(true)
    expect(await f.openIds()).toEqual([PLACE_QUESTION_ID])
    expect((await inApp(f, PLACE_QUESTION_ID)).ok).toBe(true)
    expect(await openQuestion(f.ctx, f.task)).toBeNull()
  })

  test("a task left with the answered place question still in its file finds the next one", async () => {
    const f = await firstTask()
    expect((await inApp(f, PLACE_QUESTION_ID)).ok).toBe(true)
    // The state the task was stuck in: the answered question's file is still there.
    expect(await f.fs.exists(openPath(f.task))).toBe(true)
    const next = await openQuestion(f.ctx, f.task)
    if (next === null) throw new Error("no question shows")
    // The single-question route of the App and a cancel both work on what shows.
    expect((await answerFromApp(f.ctx, f.task, { id: next.id, choice: 0 })).ok).toBe(true)
    const cancelled = await cancelBatch(f.ctx, f.task, { batch: "b1" })
    expect(cancelled.ok && cancelled.data.cancelled).toEqual(["q2"])
    expect(await openQuestion(f.ctx, f.task)).toBeNull()
  })

  test("the Plan's approval names the open questions, and opens once they are answered", async () => {
    const f = await firstTask()
    expect((await inApp(f, PLACE_QUESTION_ID)).ok).toBe(true)
    await writeGate(f.ctx, f.task, {
      id: "g1",
      target: "01-plan.md",
      opened: f.ctx.clock.now(),
      decision: "pending",
      session: null,
    })
    const guard = async () => {
      const gate = await readGate(f.ctx, f.task)
      if (gate === null) throw new Error("no gate")
      return validateApprovalGuards(f.ctx, f.task, gate, {})
    }
    // The list gets the same number the gate holds the approval for.
    const { repoId, repoRoot, slug } = f.task
    await f.fs.writeFile(
      join(f.ctx.home, "projects", repoId, "project.json"),
      JSON.stringify({ id: repoId, paths: [repoRoot], name: "fixture" }),
    )
    const listed = await taskSummary(f.ctx, `${repoId}~${slug}`)
    expect(listed.ok && listed.data.questionsOpen).toBe(2)
    expect(await questionsHoldNote(f.ctx, f.task)).toBe(
      "2 questions wait for the person's answer; Approve stays locked until then.",
    )
    const held = await guard()
    expect(!held.ok && held.error.message).toBe(OPEN_PLAN_QUESTIONS)
    expect((await openQuestion(f.ctx, f.task))?.id).toBe("q1")
    expect((await inApp(f, "q1")).ok).toBe(true)
    expect((await inApp(f, "q2")).ok).toBe(true)
    expect(await questionsHoldNote(f.ctx, f.task)).toBeNull()
    const free = await guard()
    expect(!free.ok && free.error.message).not.toBe(OPEN_PLAN_QUESTIONS)
  })
})

describe("next beside open questions", () => {
  test("it counts each open question, names the place question, and says what the Plan waits for", async () => {
    const f = await firstTask()
    const read = async () => {
      const reply = await compass(f.ctx)
      if (!reply.ok) throw new Error(reply.error.message)
      return reply.data
    }
    const first = await read()
    expect(first.open).toMatchObject({ place: true, questions: 2 })
    expect(first.message).toContain("3 questions wait for the person's answer")
    expect(first.moves.map((move) => move.command)).toContain("qualitylayer question poll")
    await inApp(f, PLACE_QUESTION_ID)
    await inApp(f, "q1")
    const last = await read()
    expect(last.open).toMatchObject({ questions: 1 })
    expect(last.open?.place).toBeUndefined()
    expect(last.message).toContain("1 question waits for the person's answer")
    await inApp(f, "q2")
    const done = await read()
    expect(done.open).toBeUndefined()
    expect(done.message).not.toContain("wait")
    expect(done.moves.map((move) => move.command)).not.toContain("qualitylayer question poll")
  })

  test("`question cancel` still withdraws a question asked alone", async () => {
    const f = await firstTask()
    const cancelled = await questionCmd(f.ctx, ["cancel", "--id", PLACE_QUESTION_ID])
    expect(cancelled.ok).toBe(true)
    expect(await f.openIds()).toEqual(["q1", "q2"])
  })
})
