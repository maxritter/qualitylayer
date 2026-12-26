// Whatever an agent was told to end its turn for brings it back, however it settles: a second opinion
// that approves, fails or runs out of time, the answer to one question, Tell me more, a need set in
// the App. An agent QualityLayer cannot wake is told to wait itself.

import { afterEach, describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { askSingleCmd } from "../../src/cli/commands/question-ask.ts"
import { pollQuestionCmd } from "../../src/cli/commands/question-manage.ts"
import { BINARY_VARIABLES } from "../../src/core/agents/binary.ts"
import { writeConfig } from "../../src/core/config.ts"
import { outsideApp } from "../../src/core/gate/outside-wait.ts"
import { roots } from "../../src/core/install/agent-settings.ts"
import { markReopened, markResolved, recordNeed, takeSetNeeds } from "../../src/core/need/need.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { runCrossReview } from "../../src/core/review/cross.ts"
import type { ReviewRun } from "../../src/core/review/cross-runs.ts"
import { dropPlanReviewWake, wakeReviewed } from "../../src/core/review/review-wake.ts"
import { enqueuePendingWake, readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { createRun } from "../../src/core/run/registry.ts"
import { openQuestion, takeMeanwhile } from "../../src/core/task/question.ts"
import { answerBatch, askBatch } from "../../src/core/task/question-batch.ts"
import { createTask, loadTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { postNeedSet } from "../../src/server/api-detail.ts"
import { postQuestionAnswer } from "../../src/server/api-questions.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const repos: TmpRepo[] = []
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup()
})

async function world(more: Record<string, string> = {}) {
  const repo = await tmpRepo()
  repos.push(repo)
  const env: Record<string, string> = {
    ...repo.env,
    QUALITYLAYER_NO_BROWSER: "1",
    QUALITYLAYER_NO_COCKPIT: "1",
    CODEX_THREAD_ID: "lead",
    ...more,
  }
  const ctx = realCtx({ cwd: repo.repo, env })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const made = await createTask(ctx, ref.data, "Add a version flag", { type: "feature" })
  await patchReadme(ctx, made, { answers: "app", approvals: "app" })
  const task = await loadTask(ctx, ref.data, made.slug)
  if (!task) throw new Error("no task")
  const prompts = async () => (await readPendingWakes(ctx, task)).map((wake) => wake.prompt)
  return { repo, env, ctx, task, id: `${task.repoId}~${task.slug}`, prompts }
}

describe("a second opinion wakes the agent that waits for it", () => {
  const reviewer = {
    approves: `const a = process.argv.slice(2)
const at = a.findIndex((one) => one === "--output-last-message" || one === "-o")
require("node:fs").writeFileSync(a[at + 1], "APPROVE\\n\\nNothing to change.")
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "APPROVE" } }))`,
    fails: `console.error("401 not signed in")
process.exit(1)`,
  }
  for (const [how, says] of [
    ["approves", "with no findings to answer"],
    ["fails", "The Plan review could not run"],
  ] as const)
    test(`one that ${how}`, async () => {
      const w = await world({ QUALITYLAYER_SESSION: "planner" })
      await w.ctx.fs.writeFile(
        join(w.task.runtimeDir, "session.json"),
        JSON.stringify({ agent: "claude-code" }),
      )
      await writeConfig(w.ctx, {
        secondOpinion: { enabled: true, plan: "always", change: "always" },
      })
      const bin = join(w.repo.root, "reviewers")
      await mkdir(bin)
      await mkdir(roots(w.ctx)?.codex ?? "", { recursive: true })
      w.env[BINARY_VARIABLES.codex] = fakeExecutable(bin, "fixture-codex", reviewer[how])
      const settled = await runCrossReview(
        realCtx({ cwd: w.repo.repo, env: w.env }),
        w.task,
        "plan",
      )
      expect(settled.ok).toBe(true)
      const [prompt, ...others] = await w.prompts()
      expect(others).toEqual([])
      expect(prompt).toContain(says)
      expect(prompt).toContain(`\`qualitylayer gate open plan --task ${w.task.slug}\``)
      // The gate the planner reopens on it has nothing more to ask for.
      await dropPlanReviewWake(w.ctx, w.task)
      expect(await w.prompts()).toEqual([])
    })

  test("one that ran out of time, and one of the change", async () => {
    const w = await world()
    const run: ReviewRun = {
      point: "verify",
      by: "codex",
      name: "Codex",
      model: "m",
      state: "timed_out",
      started: 1,
    }
    await wakeReviewed(w.ctx, w.task, run, "reviews/verify.md")
    await wakeReviewed(w.ctx, w.task, { ...run, state: "done", findings: 0 }, "reviews/verify.md")
    const [late, clean] = await w.prompts()
    expect(late).toContain("Codex ran out of time on the change")
    expect(clean).toContain("Codex's verify review finished")
    for (const prompt of [late, clean])
      expect(prompt).toContain(`\`qualitylayer next --task ${w.task.slug} --json\``)
  })
})

describe("one question in the App", () => {
  const QUESTION = JSON.stringify({
    question: "Which flag name?",
    choices: ["--version", "-V"],
    recommended: 0,
  })
  async function asked(more: Record<string, string> = {}) {
    const w = await world(more)
    const reply = await askSingleCmd(w.ctx, w.task, QUESTION, {})
    if (!reply.ok) throw new Error(reply.error.message)
    const question = await openQuestion(w.ctx, w.task)
    if (!question) throw new Error("no question")
    const poll = async (flags: Record<string, string | true> = {}) => {
      const polled = await pollQuestionCmd(w.ctx, w.task, flags)
      if (!polled.ok) throw new Error(polled.error.message)
      return polled.data as Record<string, unknown>
    }
    return { ...w, reply: reply.data as { then_do: string; wait: string }, question, poll }
  }

  test("its answer wakes the agent, once", async () => {
    const q = await asked()
    const answer = { id: q.question.id, choice: 0 }
    expect((await postQuestionAnswer(q.ctx, q.id, answer)).ok).toBe(true)
    const [prompt] = await q.prompts()
    expect(prompt).toContain("`qualitylayer question poll --json`")
    expect(await q.poll()).toMatchObject({ answered_meanwhile: [{ choice: "--version" }] })
    expect(await q.prompts()).toEqual([])
    await postQuestionAnswer(q.ctx, q.id, answer)
    expect(await q.prompts()).toEqual([])
  })

  test("Tell me more wakes it with a request `question poll` hands over, once", async () => {
    const q = await asked()
    const more = { id: q.question.id, more: { request: "What do others use?" } }
    expect((await postQuestionAnswer(q.ctx, q.id, more)).ok).toBe(true)
    expect((await q.prompts())[0]).toContain("Tell me more")
    // A session outside the App waits here, and the request ends the wait.
    expect(await q.poll({ wait: true })).toMatchObject({
      status: "more",
      request: "What do others use?",
    })
    expect(await q.prompts()).toEqual([])
    expect((await q.poll()).status).toBeUndefined()
  })

  test("the reply says how this session waits: woken by the App, or by a command of its own", async () => {
    const outside = await asked()
    expect(outside.reply.wait).toBe("qualitylayer question poll --wait")
    expect(outside.reply.then_do).toContain("`qualitylayer question poll --wait --json`")
    const inside = await asked({ QUALITYLAYER_RUN: "run-1" })
    expect(inside.reply.wait).toBe("qualitylayer question poll")
    expect(inside.reply.then_do).toContain("QualityLayer wakes this session")
  })

  test("the wait for it lasts although an earlier batch is all answered", async () => {
    const q = await asked()
    await q.ctx.fs.writeFile(
      join(q.task.runtimeDir, "question-batches.json"),
      JSON.stringify([{ id: "b0", asked: 1, questions: [], links: [] }]),
    )
    expect(await q.poll({ "wait-seconds": "1" })).toMatchObject({ waiting: true })
  })
})

test("batch answers another command handed over are not announced again", async () => {
  const w = await world()
  const ask = (id: string) => ({
    id,
    question: `Which ${id}?`,
    choices: ["A", "B"],
    recommended: 0,
    points: [1],
  })
  const asked = await askBatch(w.ctx, w.task, { id: "b1", questions: [ask("q1"), ask("q2")] })
  expect(asked.ok).toBe(true)
  const answer = async (id: string) => {
    expect((await answerBatch(w.ctx, w.task, { batch: "b1", id, choice: 1 })).ok).toBe(true)
    await enqueuePendingWake(w.ctx, w.task, {
      kind: "answers-ready",
      batchId: "b1",
      questionIds: [id],
    })
  }
  await answer("q1")
  // What `next` and every other command of the task adds to its reply.
  expect((await takeMeanwhile(w.ctx, w.task)).answered_meanwhile).toHaveLength(1)
  expect(await w.prompts()).toEqual([])
  await answer("q2")
  expect(await w.prompts()).toHaveLength(1)
})

for (const [how, settle] of [
  ["was told", takeSetNeeds],
  ["found it", (ctx: Ctx, task: Task) => markResolved(ctx, task, "T1")],
  ["did not find it", (ctx: Ctx, task: Task) => markReopened(ctx, task, "T1", "Not there")],
] as const)
  test(`a set need is not announced again once the agent ${how}`, async () => {
    const w = await world()
    await recordNeed(w.ctx, w.task, { for: "T1", words: "A service login.", kind: "login" })
    await postNeedSet(w.ctx, w.id, "T1", {})
    expect(await w.prompts()).toHaveLength(1)
    await settle(w.ctx, w.task)
    expect(await w.prompts()).toEqual([])
  })

test("a need marked set in the App wakes the agent to check it", async () => {
  const w = await world()
  const need = await recordNeed(w.ctx, w.task, {
    for: "T1",
    words: "A Stripe test key. The checkout test calls Stripe.",
    check: "STRIPE_KEY",
  })
  expect(need.ok).toBe(true)
  expect((await postNeedSet(w.ctx, w.id, "T1", { note: "in .env" })).ok).toBe(true)
  const [prompt] = await w.prompts()
  expect(prompt).toContain("T1")
  expect(prompt).toContain("in .env")
  expect(prompt).toContain("`qualitylayer next --json`")
})

test("an agent the person starts in an App terminal waits for itself", async () => {
  const w = await world()
  const start = (agent: "other" | "codex") =>
    createRun(w.ctx.home, {
      agent,
      cwd: w.repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: agent,
    })
  const inRun = (run: string) =>
    realCtx({ cwd: w.repo.repo, env: { ...w.env, QUALITYLAYER_RUN: run } })
  expect(outsideApp(inRun(start("other").id), w.task)).toBe(true)
  expect(outsideApp(inRun(start("codex").id), w.task)).toBe(false)
})
