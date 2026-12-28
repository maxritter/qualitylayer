// End to end against the built binary in a temp repository and temp HOME: the scripted agent
// drives the verbs from `task start` through the Plan to the stop before Implement, for a feature
// and for a bug, and starts Implement as the user would (`build start`).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { replyInstructions } from "../helpers/brief.ts"
import { approveInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { frontmatterOf, runAgent, taskFolder, writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { typedInChat } from "../helpers/typedInChat.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

describe("planning: the Plan to the stop before Implement", () => {
  test("a genuine question to the person is retained until that chat's own words answer it", async () => {
    // The question is bound to the chat that asks it, and only that chat's own words answer it.
    repo.env.CLAUDE_CODE_SESSION_ID = "plan-session"
    const started = await repo.run(["task", "start", "add a --version flag", "--terminal"])
    const slug = started.json.task as string
    const dir = taskFolder(repo.repo, slug)
    await writePlanBody(repo.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
    expect(
      (
        await repo.run([
          "question",
          "show",
          JSON.stringify({
            id: "format",
            question: "Which output format?",
            choices: ["Text", "JSON"],
            recommended: 0,
          }),
        ])
      ).json.ok,
    ).toBe(true)
    const projects = await readdir(join(repo.home, ".qualitylayer", "projects"))
    expect(
      await Bun.file(
        join(
          repo.home,
          ".qualitylayer",
          "projects",
          projects[0] ?? "",
          "tasks",
          slug,
          "question.json",
        ),
      ).json(),
    ).toMatchObject({ id: "format" })
    expect(frontmatterOf(await Bun.file(join(dir, "01-plan.md")).text()).stage).toBe("plan")
    expect((await repo.run(["question", "answered", "Text"])).json.ok).toBe(false)
    await typedInChat(repo, "plan-session", "Text")
    expect((await repo.run(["question", "answered", "Text"])).json.ok).toBe(true)
    expect((await repo.run(["plan", "draft"])).json.ok).toBe(true)
  })

  test("a feature runs the Plan and stops with the prompt for Implement", async () => {
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ secondOpinion: { enabled: true } }),
    )
    const trace = await runAgent(repo, "add a --version flag", { answers: "terminal" })
    expect(trace.phases).toEqual(["plan", "stop:implement"])

    const stop = trace.final.json
    expect(stop.stop).toBe("implement")
    expect(stop.step).toBe("implement")
    expect(stop.moves).toEqual(
      expect.arrayContaining([expect.objectContaining({ command: "qualitylayer build start" })]),
    )

    const dir = taskFolder(repo.repo, trace.taskSlug)
    // The Plan is the one file before the build, approved; the cards wait for the build session.
    expect((await readdir(dir)).filter((name) => name.endsWith(".md")).sort()).toEqual([
      "01-plan.md",
    ])
    const fm = frontmatterOf(await Bun.file(join(dir, "01-plan.md")).text())
    expect([fm.approved, fm.status, fm.stage]).toEqual(["true", "approved", "implement"])
    // One gate before any code: the Plan's, opened once.
    const opens = trace.steps.filter((s) => s.command[0] === "gate" && s.command[1] === "open")
    expect(opens).toHaveLength(1)
    // Nothing was built.
    expect(await Bun.file(join(repo.repo, "src", "built-1.ts")).exists()).toBe(false)
  })

  test("a small task is handed back from its Plan with its file preserved", async () => {
    const trace = await runAgent(repo, "fix the typo in the usage line", {
      handback: "one line, nothing to decide",
    })
    expect(trace.phases).toEqual(["plan", "handback"])
    expect(trace.final.json.done).toBe(true)
    expect(await replyInstructions(trace.final.json)).toContain("concise prompt")
    expect(
      await Bun.file(join(repo.repo, "docs", "plans", trace.taskSlug, "01-plan.md")).exists(),
    ).toBe(true)
    expect((await repo.run(["tasks"])).json.tasks).toEqual([
      expect.objectContaining({ task: trace.taskSlug, status: "abandoned" }),
    ])
  })

  test("the plan stays on disk on the user's branch without committing or changing shared staging", async () => {
    await repo.git(["switch", "--quiet", "-c", "my-feature"])
    await Bun.write(join(repo.repo, "other-person.txt"), "unrelated staged work\n")
    await repo.git(["add", "other-person.txt"])
    const before = await repo.git(["rev-parse", "HEAD"])
    const staged = await repo.git(["diff", "--cached", "--binary"])
    const trace = await runAgent(repo, "add a --version flag", { build: true, stopAt: "implement" })
    const dir = taskFolder(repo.repo, trace.taskSlug)
    expect(await repo.git(["branch", "--show-current"])).toBe("my-feature")
    expect(frontmatterOf(await Bun.file(join(dir, "01-plan.md")).text()).branch).toBe("my-feature")
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(before)
    expect(await repo.git(["diff", "--cached", "--binary"])).toBe(staged)
    expect(await repo.git(["ls-files", "--", `docs/plans/${trace.taskSlug}`])).toBe("")
    expect(await Bun.file(join(dir, "agents", "02-implement.md")).text()).toContain("#### T1")
  })

  test("the Plan has one gate and waits for its decision; a word after `next` moves nothing", async () => {
    const started = await repo.run(["task", "start", "add a --version flag", "--terminal"])
    const slug = started.json.task as string
    const dir = taskFolder(repo.repo, slug)
    await writePlanBody(repo.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
    // The chat cannot approve anything: `accept` after `next` is no way past the Plan.
    expect((await repo.run(["next", "accept"])).json.ok).not.toBe(false)
    expect(frontmatterOf(await Bun.file(join(dir, "01-plan.md")).text()).stage).toBe("plan")
    expect((await repo.run(["plan", "draft"])).json.ok).toBe(true)
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect(frontmatterOf(await Bun.file(join(dir, "01-plan.md")).text()).stage).toBe("plan")
    expect((await approveInCockpit(repo, { slug })).status).toBe(200)
    expect((await repo.run(["next"])).json.step).toBe("implement")
  })

  test("a changes decision returns comments; resolve and a reopened gate proceed", async () => {
    // The person asks for changes in the App while the agent waits.
    const trace = await runAgent(repo, "add a --version flag", {
      answers: "app",
      gate: () => "leave",
    })
    const cockpit = await startCockpit(repo)
    try {
      const id = encodeURIComponent(
        ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? "",
      )
      expect(
        (
          await cockpit.api(`/api/tasks/${id}/comments`, {
            method: "PUT",
            body: JSON.stringify({
              doc: "01-plan.md",
              comments: [{ quote: "", remark: "name the constant" }],
            }),
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await cockpit.api(`/api/tasks/${id}/gate`, {
            method: "POST",
            body: JSON.stringify({ decision: "changes" }),
          })
        ).status,
      ).toBe(200)
    } finally {
      await cockpit.stop()
    }
    const changes = await repo.run(["comments", "take"])
    const comments = changes.json.comments as Record<string, unknown>[]
    expect(comments).toHaveLength(1)
    expect(comments[0]?.remark).toBe("name the constant")
    expect(comments[0]?.doc).toBe("01-plan.md")
    // Resolved, the gate opens again and the approval goes on to the build.
    expect(
      (await repo.run(["comments", "resolve", "all", "--answer", "Named it."])).json.remaining,
    ).toBe(0)
    expect((await repo.run(["plan", "draft"])).json.ok).toBe(true)
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect((await approveInCockpit(repo, { slug: trace.taskSlug })).status).toBe(200)
    expect((await repo.run(["next"])).json).toMatchObject({
      step: "implement",
    })
  })
})
