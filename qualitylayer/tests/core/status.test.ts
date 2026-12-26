import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { liveTaskFor, probeCheckout } from "../../src/core/status/report.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { openQuestion, showQuestion } from "../../src/core/task/question.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

test("session status selects only its bound open task, including after rebinding", async () => {
  const repo = await tmpRepo()
  try {
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const checkout = probeCheckout(repo.repo)
    if (checkout === null) throw new Error("temporary repository has no checkout")
    const first = await createTask(ctx, checkout.repo, "First task")
    const second = await createTask(ctx, checkout.repo, "Second task")
    repo.env.QUALITYLAYER_SESSION = "first-session"
    await bindSession(realCtx({ env: repo.env, cwd: repo.repo }), first)
    repo.env.QUALITYLAYER_SESSION = "second-session"
    await bindSession(realCtx({ env: repo.env, cwd: repo.repo }), second)
    expect((await liveTaskFor(ctx, checkout, "first-session"))?.task.slug).toBe(first.slug)
    expect((await liveTaskFor(ctx, checkout, "second-session"))?.task.slug).toBe(second.slug)
    // A task on this branch is no substitute for a session binding.
    await patchReadme(ctx, first, { branch: checkout.branch })
    // No other session claims the branch's task any more.
    repo.env.QUALITYLAYER_SESSION = "first-session"
    await bindSession(realCtx({ env: repo.env, cwd: repo.repo }), second)
    expect(await liveTaskFor(ctx, checkout, "fresh-session")).toBeNull()
    expect((await liveTaskFor(ctx, checkout, "first-session"))?.task.slug).toBe(second.slug)
    expect(
      (await showQuestion(ctx, second, { question: "Still open?", choices: ["Continue", "Stop"] }))
        .ok,
    ).toBe(true)
    expect((await openQuestion(ctx, second))?.question).toBe("Still open?")
    await ctx.fs.writeFile(join(second.runtimeDir, "archived.json"), "{}")
    expect(await liveTaskFor(ctx, checkout, "first-session")).toBeNull()
  } finally {
    repo.cleanup()
  }
})

test("a task started by hand in a terminal window shows there, and an agent's window shows only its own", async () => {
  const repo = await tmpRepo()
  try {
    repo.env.TMUX_PANE = "%7"
    const byHand = realCtx({ env: repo.env, cwd: repo.repo })
    const checkout = probeCheckout(repo.repo)
    if (checkout === null) throw new Error("temporary repository has no checkout")
    const task = await createTask(byHand, checkout.repo, "Beta change")
    const person = { ...repo.env, QUALITYLAYER_SESSION_BINARY: "off" }
    const at = (env: typeof repo.env) => liveTaskFor(realCtx({ env, cwd: repo.repo }), checkout, "")
    expect((await at(person))?.task.slug).toBe(task.slug)
    expect(await at({ ...person, CODEX_THREAD_ID: "an-agent" })).toBeNull()
  } finally {
    repo.cleanup()
  }
})

describe("qualitylayer status", () => {
  let repo: TmpRepo
  beforeAll(async () => {
    await ensureBuilt()
  })
  afterEach(() => repo.cleanup())

  test("reports no task until one starts, and names no team asks", async () => {
    repo = await tmpRepo()
    const quiet = await repo.run(["status"])
    expect(quiet.json).toEqual({ ok: true, task: null })

    await repo.run(["task", "start", "add a --version flag to the cli", "--type", "feature"])
    const both = await repo.run(["status"])
    expect(both.json.task).toMatchObject({ stage: "plan" })
    expect(both.json).not.toHaveProperty("asks_for_you")
  })

  test("at the stop after the Plan the task is at Implement and the user's move is to start the build", async () => {
    repo = await tmpRepo()
    const planned = await runAgent(repo, "add a --version flag to the cli")
    expect(planned.final.json.stop).toBe("implement")
    const status = await repo.run(["status"])
    expect(status.json.task).toMatchObject({ stage: "implement", kind: "Feature" })
    // Past the Plan nothing is open in the task's items: the band says no items need the person.
    expect(status.json.open_items).toBe(0)
  })

  test("documentary proposals do not count as attention; a genuine question does", async () => {
    repo = await tmpRepo()
    await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
    const status = await repo.run(["status"])
    expect(status.json.task).toMatchObject({ stage: "plan" })
    expect(status.json.open_items).toBe(0)
    // No question is open: the band has no next question to name.
    expect(status.json.question).toBeUndefined()
    repo.env.CODEX_THREAD_ID = "status-question-fixture"
    const created = await repo.run([
      "task",
      "start",
      "choose the version flag scope",
      "--type",
      "feature",
      "--title",
      "Version question",
      "--app",
    ])
    expect(created.json).toMatchObject({ ok: true, phase: "plan", created: true })
    const slug = String(created.json.task)
    expect((await repo.run(["status"])).json.task).toMatchObject({ slug, stage: "plan" })
    expect(
      (
        await repo.run([
          "question",
          "ask",
          "--batch",
          JSON.stringify({
            id: "status-scope",
            questions: [
              {
                id: "version-scope",
                question: "Should version work on every subcommand?",
                choices: ["Every subcommand", "Root only"],
                recommended: 0,
                points: [],
              },
            ],
          }),
        ])
      ).json.ok,
    ).toBe(true)
    const asking = await repo.run(["status"])
    if (asking.json.ok !== true) throw new Error(JSON.stringify(asking.json))
    expect(asking.json.task).toMatchObject({ slug, stage: "plan" })
    expect(asking.json.open_items).toBe(1)
    const questionText = asking.json.question
    if (typeof questionText !== "string") throw new Error("Status did not name the real question")
    expect(questionText).toBe("Should version work on every subcommand?")
    const server = await startCockpit(repo)
    try {
      const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
      const task = tasks.find((task) => task.slug === slug)
      if (!task) throw new Error("The App did not load the session's Plan task")
      const detail = (await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)).task as {
        question: { id: string; question: string } | null
      }
      if (
        !detail.question ||
        typeof detail.question.id !== "string" ||
        typeof detail.question.question !== "string"
      )
        throw new Error("The real Plan question is not open in the App")
      expect(detail.question.question).toBe(questionText)
      const reply = await server.api(`/api/tasks/${encodeURIComponent(task.id)}/question/answer`, {
        method: "POST",
        body: JSON.stringify({ id: detail.question.id, choice: 0 }),
      })
      expect(reply.status).toBe(200)
      expect(await reply.json()).toMatchObject({ ok: true })
    } finally {
      await server.kill()
    }
    const answered = await repo.run(["status"])
    expect(answered.json.task).toMatchObject({ slug, stage: "plan" })
    expect(answered.json.question).toBeUndefined()
    expect(answered.json.open_items).toBe(0)
    expect((await repo.run(["question", "poll"])).json.answered_meanwhile).toMatchObject([
      { id: "version-scope", choice: "Every subcommand" },
    ])
    expect((await repo.run(["question", "poll"])).json.answered_meanwhile ?? []).toEqual([])
  })
})
