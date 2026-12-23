import { expect, test } from "bun:test"
import { moveStateOf } from "#engine"
import { markSet, recordNeed } from "../../src/core/need/need.ts"
import { movesOf, waitingFor } from "../../src/core/next/moves.ts"
import { verifyWait } from "../../src/core/next/verify-wait.ts"
import { openQuestion, requestMore, showQuestion } from "../../src/core/task/question.ts"
import { writeCardsIn } from "../helpers/cardFiles.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

test("pending permission allows a stop only when the agent has no independent work", async () => {
  const f = await verifyFixture()
  await f.judge(false, true)
  const task = await f.reload()
  const permission = await recordNeed(f.ctx, task, {
    for: "T1",
    kind: "permission",
    words: "Allow a test export. This check needs the owner's consent.",
  })
  expect(permission.ok).toBe(true)
  const state = async () => (await moveStateOf(f.ctx, task)).state
  expect(waitingFor(await state())).toBe("the person's permission")
  expect(movesOf(await state())).toMatchObject([{ command: "qualitylayer next", by: "person" }])
  await writeCardsIn(f.fs, task.dir, TASK_CARDS)
  expect(waitingFor(await state())).toBeNull()
  await writeCardsIn(f.fs, task.dir, TASK_CARDS.replaceAll("- [ ]", "- [x]"))
  expect(waitingFor(await state())).toBe("the person's permission")
  expect((await markSet(f.ctx, task, "T1", "Approved")).ok).toBe(true)
  expect(waitingFor(await state())).toBeNull()
})

test("a terminal question gives the person the turn, a clarification gives it back", async () => {
  const { ctx, reload } = await verifyFixture()
  const task = { ...(await reload()), answers: "terminal" as const }
  const asked = await showQuestion(ctx, task, {
    id: "theme",
    question: "Which theme?",
    choices: ["Light", "Dark"],
    recommended: 0,
  })
  expect(asked.ok).toBe(true)
  const question = await openQuestion(ctx, task)
  for (const mode of ["checking", "fixing", "rechecking"] as const) {
    expect(await verifyWait(ctx, task, mode, question)).toBe("question")
  }
  expect(await verifyWait(ctx, { ...task, answers: "app" }, "checking", question)).toBeNull()
  expect(await verifyWait(ctx, { ...task, answers: "app" }, "fixing", question, 1)).toBeNull()
  expect((await requestMore(ctx, task, "theme", "How do they differ?")).ok).toBe(true)
  expect(await verifyWait(ctx, task, "fixing", await openQuestion(ctx, task))).toBeNull()
})
