// Batch members are published before Done means exist; `question link` sets their points later.
import { expect, test } from "bun:test"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { answerQuestion } from "../../src/core/task/question.ts"
import { answerBatch, askBatch, readBatch } from "../../src/core/task/question-batch.ts"
import { createTask, patchReadme, readmePath } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function world() {
  const mem = memCtx({
    env: {
      CLAUDE_CODE_SESSION_ID: "linker",
      QUALITYLAYER_NO_COCKPIT: "1",
    },
  })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("no repo")
  const task = await createTask(mem.ctx, repo.data, "link answers")
  await bindSession(mem.ctx, task)
  const asked = await askBatch(mem.ctx, task, {
    id: "b1",
    title: "Scope",
    questions: ["q1", "q2", "q3"].map((id) => ({
      id,
      question: `Choose ${id}?`,
      choices: ["Yes", "No"],
      recommended: 0,
      points: [],
    })),
  })
  expect(asked.ok).toBe(true)
  return { ...mem, task }
}
async function writeDoneMeans(w: Awaited<ReturnType<typeof world>>, count: number) {
  const path = readmePath(w.task)
  const body = Array.from(
    { length: count },
    (_, i) => `### ${i + 1}. Outcome ${i + 1}.\n\nIt shows.\n`,
  ).join("\n")
  const text = (await w.ctx.fs.readFile(path)).replace(
    /## Done means\n\n<!--[\s\S]*?-->\n/,
    `## Done means\n\n${body}\n`,
  )
  await w.ctx.fs.writeFile(path, text)
}
const points = async (w: Awaited<ReturnType<typeof world>>, id: string) =>
  (await readBatch(w.ctx, w.task, "b1"))?.links.find((l) => l.questionId === id)?.points

test("question link sets the points an answer settles, validated against Done means", async () => {
  const w = await world()
  await writeDoneMeans(w, 4)
  const linked = await questionCmd(w.ctx, ["link", "q1", "--points", "1,3"])
  expect(linked).toMatchObject({ ok: true, data: { id: "q1", points: [1, 3] } })
  expect(await points(w, "q1")).toEqual([1, 3])
  // The link also lands on an answered question, and a repeat replaces it.
  expect((await answerBatch(w.ctx, w.task, { batch: "b1", id: "q2", choice: 0 })).ok).toBe(true)
  expect((await questionCmd(w.ctx, ["link", "q2", "--points", "4"])).ok).toBe(true)
  expect(await points(w, "q2")).toEqual([4])
  expect((await questionCmd(w.ctx, ["link", "q1", "--points", "2"])).ok).toBe(true)
  expect(await points(w, "q1")).toEqual([2])
  // `none` clears.
  expect((await questionCmd(w.ctx, ["link", "q1", "--points", "none"])).ok).toBe(true)
  expect(await points(w, "q1")).toEqual([])
})

test("question link refuses a point that is not in Done means, an unknown question and bad input", async () => {
  const w = await world()
  expect(await questionCmd(w.ctx, ["link", "q1", "--points", "1"])).toMatchObject({
    ok: false,
    error: { code: "bad_args", message: expect.stringContaining("Done means") },
  })
  await writeDoneMeans(w, 3)
  for (const bad of ["4", "0", "1,x", "1.5", ""]) {
    expect(await questionCmd(w.ctx, ["link", "q1", "--points", bad])).toMatchObject({
      ok: false,
      error: { code: "bad_args" },
    })
  }
  expect(await questionCmd(w.ctx, ["link", "q1", "--points", "4"])).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("1, 2, 3") },
  })
  expect(await questionCmd(w.ctx, ["link", "nope", "--points", "1"])).toMatchObject({
    ok: false,
    error: { code: "bad_args" },
  })
  expect(await questionCmd(w.ctx, ["link", "q1"])).toMatchObject({ ok: false })
  expect(await points(w, "q1")).toEqual([])
})

test("question reply accepts --points and links them", async () => {
  const w = await world()
  await writeDoneMeans(w, 3)
  expect((await answerBatch(w.ctx, w.task, { batch: "b1", id: "q3", choice: 1 })).ok).toBe(true)
  // Hand the answer over so a reply may be recorded.
  await questionCmd(w.ctx, ["poll"])
  const replied = await questionCmd(w.ctx, ["reply", "q3", "--text", "Done", "--points", "2,3"])
  expect(replied.ok).toBe(true)
  expect(await points(w, "q3")).toEqual([2, 3])
  const refused = await questionCmd(w.ctx, ["reply", "q3", "--text", "Again", "--points", "9"])
  expect(refused.ok).toBe(false)
  expect(await points(w, "q3")).toEqual([2, 3])
})

async function bareWorld() {
  const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "alone", QUALITYLAYER_NO_COCKPIT: "1" } })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("no repo")
  const task = await createTask(mem.ctx, repo.data, "single question")
  await bindSession(mem.ctx, task)
  await patchReadme(mem.ctx, task, { answers: "app" })
  return { ...mem, task: { ...task, answers: "app" as const } }
}
const single = (id: string) =>
  JSON.stringify({ id, question: `Pick ${id}?`, choices: ["Yes", "No"], recommended: 0 })

test("link and reply on a question asked alone say it has no batch, not that none exists", async () => {
  const w = await bareWorld()
  expect((await questionCmd(w.ctx, ["show", single("s1")])).ok).toBe(true)
  for (const args of [
    ["link", "s1", "--points", "none"],
    ["reply", "s1", "--text", "Done"],
  ])
    expect(await questionCmd(w.ctx, args)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("asked alone, not in a batch") },
    })
  expect((await answerQuestion(w.ctx, w.task, "Yes")).ok).toBe(true)
  expect(await questionCmd(w.ctx, ["reply", "s1", "--text", "Done"])).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("already in Decided with you") },
  })
  // An id that was never asked keeps the plain refusal.
  expect(await questionCmd(w.ctx, ["link", "zz", "--points", "none"])).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("no batch question has the id zz") },
  })
})

test("question show says when it replaced an open question", async () => {
  const w = await bareWorld()
  const first = await questionCmd(w.ctx, ["show", single("s1")])
  expect(first.ok && (first.data as Record<string, unknown>).replaced).toBeUndefined()
  const second = await questionCmd(w.ctx, ["show", single("s2")])
  expect(second).toMatchObject({
    ok: true,
    data: { replaced: expect.stringContaining("s1") },
  })
})

test("a batch with several long facts is refused once, naming each choice", async () => {
  const w = await bareWorld()
  const long = "x".repeat(201)
  const member = (id: string) => ({
    id,
    question: `Choose ${id}?`,
    choices: [
      { label: "A", facts: [long, long] },
      { label: "B", facts: ["short"] },
    ],
    grade: 2,
    recommended: 0,
    points: [],
  })
  const refused = await askBatch(w.ctx, w.task, {
    id: "b1",
    title: "Facts",
    questions: [member("q1"), member("q2")],
  })
  expect(refused).toMatchObject({ ok: false })
  if (refused.ok) throw new Error("expected a refusal")
  expect(refused.error.message).toContain('choice "A" of q1 (2 long)')
  expect(refused.error.message).toContain('choice "A" of q2 (2 long)')
})

test("the batch reply leads with the line to say, before the echoed batch", async () => {
  const w = await bareWorld()
  const file = "/tmp/b1.json"
  await w.ctx.fs.writeFile(
    file,
    JSON.stringify({
      id: "b1",
      title: "Scope",
      questions: [
        { id: "q1", question: "Go?", choices: [{ label: "Yes" }, { label: "No" }], points: [] },
      ],
    }),
  )
  const asked = await questionCmd(w.ctx, ["ask", "--batch", "--file", file])
  if (!asked.ok) throw new Error(asked.error.message)
  const keys = Object.keys(asked.data as object)
  expect(keys.indexOf("then_do")).toBeLessThan(keys.indexOf("batch"))
})
