import { afterEach, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import {
  addComment,
  putDrafts,
  readComments,
  resolveComments,
  take,
} from "../../src/core/gate/comments.ts"
import { open, readGate, record, settle } from "../../src/core/gate/gate.ts"
import { brief } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { answerBatch, askBatch } from "../../src/core/task/question-batch.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"
import { withDecision } from "./build-session.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null

// One scripted walk for the file: each test starts from a copy of the stop it needs (the Plan, the
// end of the planning session, or the final approval) and does what it checks on its own copy.
const walk = ladder({ rungs: ["plan", "planned", "final"] })

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: "plan" | "planned" | "final") {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

/** The Plan with one decision and its agents' file, written over what the task started with. */
async function writePlan(folder: string): Promise<void> {
  const plan = join(folder, "01-plan.md")
  await Bun.write(plan, replaceBody(await Bun.file(plan).text(), withDecision(TASK_PLAN)))
  const agents = join(folder, "agents/01-plan.md")
  await Bun.write(agents, keepRequest(await Bun.file(agents).text(), TASK_PLAN_AGENTS))
}

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

test("a mid-build App comment reaches the next reply until the agent takes it", async () => {
  const trace = await at("planned")
  cockpit = await startCockpit(repo)
  const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
  const id = tasks.find((t) => t.slug === trace.taskSlug)?.id ?? ""
  const posted = await cockpit.api(`/api/tasks/${encodeURIComponent(id)}/comments`, {
    method: "PUT",
    body: JSON.stringify({
      doc: "build",
      comments: [{ quote: "", remark: "Include the title in the success message" }],
    }),
  })
  expect(posted.status).toBe(200)
  const env = { QUALITYLAYER_SESSION: "build-comments" }
  const started = await repo.run(["build", "start", "--task", trace.taskSlug], { env })
  expect(started.json.local_comments).toBe(1)
  expect(String(started.json.instructions)).toContain("qualitylayer comments take")
  const repeated = await repo.run(["brief", "implement"], { env })
  expect(repeated.json.local_comments).toBe(1)
  expect(String(repeated.json.instructions)).toContain("qualitylayer comments take")
  const taken = await repo.run(["comments", "take"])
  expect(taken.json.comments).toEqual([
    expect.objectContaining({
      remark: "Include the title in the success message",
      delivered: true,
    }),
  ])
  expect((await repo.run(["brief", "implement"], { env })).json.local_comments).toBeUndefined()
})

test("sent Verify document notes reach the agent while final approval and draft answers stay pending", async () => {
  const trace = await at("final")
  expect((await repo.run(["gate", "open", "final", "--task", trace.taskSlug])).json.ok).toBe(true)
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error("fixture repository is missing")
  const task = await loadTask(ctx, found.data, trace.taskSlug)
  if (!task) throw new Error("fixture task is missing")
  const before = await readGate(ctx, task)
  expect(before).toMatchObject({ target: "final", decision: "pending" })
  const note = await addComment(ctx, task, {
    doc: "03-verify.md",
    quote: "",
    remark: "Name the version flag in the guide",
  })
  await putDrafts(ctx, task, "final", [
    { quote: "", remark: "An unsent item answer", item: "verify:done:fixture", kind: "change" },
  ])
  const taken = await repo.run(["comments", "take", "--task", trace.taskSlug])
  expect(taken.json.comments).toEqual([
    expect.objectContaining({ id: note.id, remark: note.remark, delivered: true }),
  ])
  const records = await readComments(ctx, task)
  expect(records.find((row) => row.doc === "final")?.delivered).not.toBe(true)
  expect(await readGate(ctx, task)).toMatchObject({
    id: before?.id,
    target: "final",
    decision: "pending",
  })
  expect((await repo.run(["comments", "take", "--task", trace.taskSlug])).json.comments).toEqual([])
})

test("a bound Change resolved without prose preserves its thread and lets the Plan be drafted and the gate reopen", async () => {
  const trace = await at("plan")
  const folder = join(repo.repo, "docs", "plans", trace.taskSlug)
  await writePlan(folder)
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error("fixture repository is missing")
  const task = await loadTask(ctx, found.data, trace.taskSlug)
  if (!task) throw new Error("fixture task is missing")
  await ctx.fs.writeFile(
    join(task.runtimeDir, "gate.json"),
    JSON.stringify({
      id: "origin-change",
      target: "01-plan.md",
      opened: ctx.clock.now(),
      decision: "pending",
    }),
  )
  expect(
    (
      await askBatch(ctx, task, {
        id: "change-batch",
        questions: [
          {
            id: "change-question",
            question: "Change this decision?",
            choices: ["Agree", "Change"],
            gate: "01-plan.md",
            gateId: "origin-change",
            item: "plan:decision:d1",
            points: [1],
          },
        ],
      })
    ).ok,
  ).toBe(true)
  expect(
    (await answerBatch(ctx, task, { batch: "change-batch", id: "change-question", choice: 1 })).ok,
  ).toBe(true)
  await take(ctx, task)
  const comment = (await readComments(ctx, task)).find(
    (c) => c.originQuestion?.id === "change-question",
  )
  if (!comment) throw new Error("actual gate answer did not produce its bound comment")
  expect(comment.kind).toBe("change")
  expect((await record(ctx, task, "changes", { by: "cockpit" })).ok).toBe(true)
  const gate = await readGate(ctx, task)
  if (!gate) throw new Error("missing changed gate")
  expect((await settle(ctx, task, gate)).ok).toBe(true)
  // The unresolved Change still reaches the agent, and the gate does not reopen past it.
  const pending = await repo.run(["comments", "take", "--task", trace.taskSlug])
  expect(pending.json.comments).toEqual([expect.objectContaining({ id: comment.id })])
  const blocked = await open(ctx, task, "01-plan.md")
  expect(blocked.ok).toBe(false)
  if (!blocked.ok) expect(blocked.error.message).toContain(comment.id)
  expect((await resolveComments(ctx, task, [comment.id])).remaining).toBe(0)
  const retained = (await readComments(ctx, task)).find((c) => c.id === comment.id)
  expect(retained).toMatchObject({
    originQuestion: comment.originQuestion,
    resolved: expect.any(Number),
  })
  expect(retained?.answer).toBeUndefined()
  const drafted = await brief(ctx, "plan")
  expect(drafted.ok).toBe(true)
  if (drafted.ok) {
    // Nothing is held back: the next step is the Plan's draft (a light Plan has no review to wait for).
    expect(drafted.data.then_do).toBe("qualitylayer plan draft")
    expect(drafted.data.comments).toBeUndefined()
  }
  expect((await open(ctx, task, "01-plan.md")).ok).toBe(true)
})

test("answered Plan comments keep their threads and let the agent go on to the Plan draft", async () => {
  const trace = await at("plan")
  const folder = join(repo.repo, "docs", "plans", trace.taskSlug)
  await writePlan(folder)
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error("fixture repository is missing")
  const task = await loadTask(ctx, found.data, trace.taskSlug)
  if (!task) throw new Error("fixture task is missing")
  const threads = []
  for (const quote of ["Done means", "Approach"]) {
    const comment = await addComment(ctx, task, { doc: "01-plan.md", quote, remark: "Agree" })
    threads.push(comment.id)
  }
  await take(ctx, task)
  await resolveComments(ctx, task, threads, "Kept as agreed")
  expect(await take(ctx, task)).toEqual([])

  const drafted = await brief(ctx, "plan")
  expect(drafted.ok).toBe(true)
  if (!drafted.ok) throw new Error("brief refused the fixture")
  expect(drafted.data.comments).toBeUndefined()
  expect(drafted.data.then_do).toBe("qualitylayer plan draft")
  expect(await readComments(ctx, task)).toEqual(
    expect.arrayContaining(
      threads.map((id) =>
        expect.objectContaining({ id, answer: "Kept as agreed", delivered: true }),
      ),
    ),
  )

  const change = await addComment(ctx, task, {
    doc: "01-plan.md",
    quote: "Summary",
    section: "summary",
    remark: "Make the success message include the title",
  })
  // The agent takes the comment with where it stands in the Plan.
  const pending = await repo.run(["comments", "take", "--task", trace.taskSlug])
  expect(pending.json.comments).toEqual([
    expect.objectContaining({
      id: change.id,
      where: { section: "Summary", original: "summary", moved: false, ambiguous: false },
    }),
  ])
  const refused = await repo.run(["gate", "open", "plan"])
  expect(refused.code).toBe(1)
  expect(String((refused.json.error as Record<string, unknown>).message)).toContain(change.id)
  await resolveComments(ctx, task, [change.id], "Updated the success message wording")
  expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
})
