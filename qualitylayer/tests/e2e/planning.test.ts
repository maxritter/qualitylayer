// The way to an approved Plan against the built binary, in a temp repository and temp HOME.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { agentChat, SESSION } from "../helpers/agentChat.ts"
import { approveInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { frontmatterOf, runAgent, taskFolder, writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"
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
    await writePlanBody(repo.repo, slug, TASK_PLAN)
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
  })

  test("words of the request name the place to answer, and never approve the Plan that came after them", async () => {
    Object.assign(repo.env, { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: SESSION })
    const chat = await agentChat(repo.root, repo.repo, [
      "Add a --version flag. I answer and approve right here. Go ahead and build it.",
    ])
    const started = await repo.run(["task", "start", "add a --version flag"])
    expect(started.json.chat_questions).toBeDefined()
    const place = ["--id", "answer-place", "--choice", "1"]
    const never = await repo.run(["question", "answered", "in the App please", ...place])
    expect(never.json.ok).toBe(false)
    const named = await repo.run([
      "question",
      "answered",
      "I answer and approve right here",
      ...place,
    ])
    expect(named.json).toMatchObject({ ok: true, place: "Here in Claude Code" })

    await writePlanBody(repo.repo, started.json.task as string, TASK_PLAN)
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    const early = await gateCmd(chat, ["decide", "approve", "--asked", "Go ahead and build it"])
    expect(early.ok).toBe(false)
    await agentChat(repo.root, repo.repo, ["Go ahead and build it"])
    const now = await gateCmd(chat, ["decide", "approve", "--asked", "Go ahead and build it"])
    expect(now).toMatchObject({ ok: true, data: { decision: "approved" } })
  })

  test("one approval before any code: the Plan is the only file, on the person's branch, and nothing is staged or committed", async () => {
    await repo.git(["switch", "--quiet", "-c", "my-feature"])
    await Bun.write(join(repo.repo, "other-person.txt"), "unrelated staged work\n")
    await repo.git(["add", "other-person.txt"])
    const before = await repo.git(["rev-parse", "HEAD"])
    const staged = await repo.git(["diff", "--cached", "--binary"])
    const trace = await runAgent(repo, "add a --version flag", { answers: "terminal" })
    expect(trace.phases).toEqual(["plan", "plan-written", "implement"])
    expect(trace.final.json.then_do).toBe("qualitylayer done")

    const dir = taskFolder(repo.repo, trace.taskSlug)
    expect((await readdir(dir)).filter((name) => name.endsWith(".md"))).toEqual(["01-plan.md"])
    const fm = frontmatterOf(await Bun.file(join(dir, "01-plan.md")).text())
    expect([fm.approved, fm.status, fm.stage]).toEqual(["true", "approved", "implement"])
    expect(fm.branch).toBe("my-feature")
    const opens = trace.steps.filter((s) => s.command[0] === "gate" && s.command[1] === "open")
    expect(opens).toHaveLength(1)
    expect(await repo.git(["branch", "--show-current"])).toBe("my-feature")
    expect(await repo.git(["rev-parse", "HEAD"])).toBe(before)
    expect(await repo.git(["diff", "--cached", "--binary"])).toBe(staged)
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
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    expect((await approveInCockpit(repo, { slug: trace.taskSlug })).status).toBe(200)
    expect((await repo.run(["next"])).json).toMatchObject({
      step: "implement",
    })
  })
})
