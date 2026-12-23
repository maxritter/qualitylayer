// End to end against the built binary in a temp repository and temp HOME: the scripted agent
// drives the verbs from `task start` through the Plan to the stop before Implement, for a feature
// and for a bug, and starts Implement as the user would (`build start`).

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { helperBrief, replyInstructions } from "../helpers/brief.ts"
import { approveInCockpit, startCockpit } from "../helpers/cockpit.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { frontmatterOf, runAgent, taskFolder, writePlanBody } from "../helpers/scriptedAgent.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { typedInChat } from "../helpers/typedInChat.ts"
import { ladder, type Rung } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

// The tests that open a plain task at its Plan, or at the Implement stop, start from a copy of one
// scripted walk instead of walking it each.
const walk = ladder({ rungs: ["plan", "planned", "shipped"] })

/** The plain task as the scripted agent left it at `rung`, in this test's repository. */
async function at(rung: Rung) {
  repo.cleanup()
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

type Helper = { id?: string; role: string; model?: string; when?: string; brief_file: string }

/** Five numbered questions for helpers, under their heading in the Plan's agents' file. */
const MANY_QUESTIONS = [1, 2, 3, 4, 5]
  .map((n) => `${n}. **How does part ${n} of the CLI work today?** Start at the entry point.`)
  .join("\n")

/** The Plan's agents' file with these numbered questions for helpers. */
const withQuestions = (questions: string) =>
  `${TASK_PLAN_AGENTS}\n## Questions for helpers\n\n${questions}\n\n**Key context pointers:**\n\n- \`src/main.ts\`\n`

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

  test("a repository that ignores docs/plans still reaches the build; the plan stays out of git", async () => {
    await Bun.write(join(repo.repo, ".gitignore"), "/docs/*\n")
    await repo.git(["add", ".gitignore"])
    await repo.git(["commit", "--quiet", "-m", "ignore docs"])
    const trace = await runAgent(repo, "add a --version flag", { build: true, stopAt: "implement" })
    expect(trace.final.json).toMatchObject({ phase: "implement" })
    expect(await repo.git(["log", "-1", "--format=%s"])).toBe("ignore docs")
    expect(
      await Bun.file(
        join(taskFolder(repo.repo, trace.taskSlug), "agents", "02-implement.md"),
      ).text(),
    ).toContain("#### T1")
  })

  test("a bug's Plan holds its diagnosis, the before and after, and the fix; no questions go to helpers", async () => {
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ secondOpinion: { enabled: true } }),
    )
    const trace = await runAgent(repo, "unknown flags exit 0", {
      type: "bugfix",
      build: true,
      stopAt: "implement",
    })
    expect(trace.phases).toEqual(["plan", "stop:implement", "implement"])
    const plan = trace.steps.find((s) => s.result.json.phase === "plan")
    expect(plan?.result.json.type).toBe("bugfix")
    expect(plan?.result.json.helper).toBeUndefined()
    expect(plan?.result.json.helpers).toBeUndefined()
    // A bug's Plan (plan-bugfix): the diagnosis in front of the person, What breaks and Why, and
    // the reproduction as Done means with its before and after. The phase text wraps its lines.
    const instructions = (await replyInstructions(plan?.result.json)).replace(/\s+/g, " ")
    expect(instructions).toContain("| Step | Action | Before the fix | After the fix |")
    expect(String(trace.final.json.flow_line)).toContain(
      "1 slice in 1 wave, longest path 3 tasks, built in this session, no second opinion on the change (not risky)",
    )
    const written = await Bun.file(join(taskFolder(repo.repo, trace.taskSlug), "01-plan.md")).text()
    expect(written).toContain("## What breaks")
    expect(written).toContain("## Why")
  })

  test("the agent names the task; the user's words stay with the request", async () => {
    const words =
      "We need to build the backend and cockpit for Teams. Solo users get an upgrade nudge."
    const started = await repo.run(["task", "start", words, "--title", "Teams backend and Cockpit"])
    const slug = started.json.task as string
    expect(slug).toEndWith("-teams-backend-and-cockpit")
    const plan = await Bun.file(join(taskFolder(repo.repo, slug), "01-plan.md")).text()
    expect(plan).toContain("\n# Teams backend and Cockpit\n")
    expect(frontmatterOf(plan).title).toBe("Teams backend and Cockpit")
    const agents = await Bun.file(join(taskFolder(repo.repo, slug), "agents", "01-plan.md")).text()
    expect(agents).toContain("Solo users get an upgrade nudge.")

    expect((await repo.run(["task", "set", "title=Teams sharing and gating"])).json.ok).toBe(true)
    const renamed = await Bun.file(join(taskFolder(repo.repo, slug), "01-plan.md")).text()
    expect(frontmatterOf(renamed).title).toBe("Teams sharing and gating")
    expect(renamed).toContain("\n# Teams sharing and gating\n")
  })

  test("without a name, the task is called by its first sentence, cut short", async () => {
    const started = await repo.run([
      "task",
      "start",
      "We need to build the backend and cockpit functionality for our Teams features in QualityLayer. More.",
    ])
    const plan = await Bun.file(
      join(taskFolder(repo.repo, started.json.task as string), "01-plan.md"),
    ).text()
    const title = frontmatterOf(plan).title as string
    expect(title.length).toBeLessThanOrEqual(60)
    expect(title).toEndWith("…")
  })

  test("questions for helpers go to blind helpers, once, on each agent's helper model", async () => {
    const briefed = async (questions: string) => {
      const started = await repo.run(["task", "start", "add a --version flag", "--terminal"])
      await writePlanBody(
        repo.repo,
        started.json.task as string,
        TASK_PLAN,
        withQuestions(questions),
      )
      const reply = (await repo.run(["brief", "plan"])).json
      const again = (await repo.run(["brief", "plan"])).json
      await repo.run(["task", "abandon"])
      return { reply, again }
    }
    repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
    const { reply: many, again } = await briefed(MANY_QUESTIONS)
    const helpers = (many.helpers ?? [many.helper]) as Helper[]
    expect(helpers.every((h) => h.role === "research" && h.model === "sonnet")).toBe(true)
    // Handed out once: the next brief starts none.
    expect(again.helper).toBeUndefined()
    expect(again.helpers).toBeUndefined()
    // The brief carries the questions, never the goal.
    const briefs = await Promise.all(helpers.map((helper) => helperBrief(helper)))
    expect(briefs.join("\n")).toContain("How does part 1 of the CLI work today?")
    for (const brief of briefs) expect(brief).not.toContain("semantic version")
    // Each brief is also a file, exactly as the reply carries it.
    for (const helper of helpers) {
      expect(Object.hasOwn(helper, "brief")).toBe(false)
      expect(await Bun.file(String(helper.brief_file)).text()).toBe(await helperBrief(helper))
    }

    // This session: no helper; the instructions carry the fallback.
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ models: { "claude-code": { helpers: "session" } } }),
    )
    const { reply: off } = await briefed(MANY_QUESTIONS)
    expect(off.helper).toBeUndefined()
    expect(off.helpers).toBeUndefined()
    expect(await replyInstructions(off)).toContain("helpers are set to This session")

    delete repo.env.CLAUDE_CODE_SESSION_ID
    repo.env.CODEX_THREAD_ID = "test-thread"
    const { reply: codex } = await briefed(MANY_QUESTIONS)
    const codexHelper = (codex.helper ?? (codex.helpers as unknown[])[0]) as {
      model?: string
      effort?: string
    }
    expect(codexHelper.model).toBe("gpt-6.2-sol")
    expect(codexHelper.effort).toBe("medium")
  })

  test("the build session builds the cards itself: the reply hands it the next card, never a helper", async () => {
    repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
    const trace = await runAgent(repo, "add a --version flag", {
      build: true,
      stopAt: "implement",
      cards: cardsOfSlices([{}, {}, {}]),
    })
    expect(trace.final.json.phase).toBe("implement")
    expect(trace.final.json.next_task).toMatchObject({ id: "T1" })
    expect(trace.final.json.helper).toBeUndefined()
    expect(trace.final.json.helpers).toBeUndefined()
  }, 180_000)

  test("a helper's progress line lands from any directory, even another repository's", async () => {
    const cockpit = await startCockpit(repo)
    try {
      repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
      const started = await repo.run(["task", "start", "add a --version flag", "--terminal"])
      await writePlanBody(
        repo.repo,
        started.json.task as string,
        TASK_PLAN,
        withQuestions(MANY_QUESTIONS),
      )
      const reply = (await repo.run(["brief", "plan"])).json
      const helper = ((reply.helpers ?? [reply.helper]) as { id: string; brief_file: string }[])[0]
      if (helper === undefined) throw new Error("no research helper was handed out")
      expect(await helperBrief(helper)).toContain(`--agent ${helper.id}`)
      const elsewhere = join(repo.root, "elsewhere")
      await repo.git(["init", "--quiet", "--initial-branch=main", elsewhere])
      expect(
        (await repo.run(["progress", "reading the plan", "--agent", helper.id], { cwd: elsewhere }))
          .json.ok,
      ).toBe(true)
      expect(
        (await repo.run(["progress", "back home", "--agent", helper.id], { cwd: repo.root })).json
          .ok,
      ).toBe(true)
      const listed = (await cockpit.json("/api/tasks")).tasks as {
        helpers: { id: string; line: string | null; state: string }[]
      }[]
      expect(listed[0]?.helpers.find((h) => h.id === helper.id)).toMatchObject({
        line: "back home",
        state: "running",
      })
      expect(
        (await repo.run(["progress", "r9-nope", "anything"], { cwd: elsewhere })).json.ok,
      ).toBe(false)
    } finally {
      await cockpit.kill()
    }
  })

  test("native clients receive QualityLayer progress without native checklist metadata or setup offers", async () => {
    const started = await repo.run(["task", "start", "add a --version flag"])
    expect(started.json.ok).toBe(true)
    for (const agent of ["unknown", "claude-code", "codex"]) {
      delete repo.env.CLAUDE_CODE_SESSION_ID
      delete repo.env.CODEX_THREAD_ID
      if (agent === "claude-code") repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
      if (agent === "codex") repo.env.CODEX_THREAD_ID = "test-thread"
      const reply = await repo.run(["brief", "plan"])
      expect(reply.json.ok).toBe(true)
      expect(reply.json.phase).toBe("plan")
      expect(reply.json.steps).toBeUndefined()
      expect(reply.json.steps_tool).toBeUndefined()
      expect(await replyInstructions(reply.json)).not.toMatch(
        /task list may be switched off|TaskCreate|TaskUpdate|TodoWrite|update_plan/,
      )
    }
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

  test("reopening a gate with unresolved comments is refused", async () => {
    await runAgent(repo, "add a --version flag", {
      answers: "app",
      gate: () => "leave",
    })
    const cockpit = await startCockpit(repo)
    try {
      const id = encodeURIComponent(
        ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? "",
      )
      await cockpit.api(`/api/tasks/${id}/comments`, {
        method: "PUT",
        body: JSON.stringify({
          doc: "01-plan.md",
          comments: [{ quote: "", remark: "too vague" }],
        }),
      })
      await cockpit.api(`/api/tasks/${id}/gate`, {
        method: "POST",
        body: JSON.stringify({ decision: "changes" }),
      })
    } finally {
      await cockpit.stop()
    }
    const refused = await repo.run(["gate", "open", "plan"])
    expect(refused.json.ok).toBe(false)
    expect((refused.json.error as Record<string, string>).message).toContain("unresolved")
  })

  test("the ui flag is set while the task is planned, never after the approval", async () => {
    await at("plan")
    expect((await repo.run(["task", "set", "ui=true"])).json.ok).toBe(true)
    const after = await repo.run(["brief", "plan"])
    expect(after.json.phase).toBe("plan")
    expect(after.json.ui).toBe(true)
    await repo.run(["task", "abandon"])
    await runAgent(repo, "add a --help flag")
    expect((await repo.run(["task", "set", "ui=true"])).json.ok).toBe(false)
  })

  test("the Plan reply names the artifact tools only for a UI task, from the agent's skills", async () => {
    repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
    const skill = (name: string) => `---\nname: ${name}\ndescription: an artifact skill\n---\n`
    await Bun.write(
      join(repo.home, ".claude", "skills", "impeccable", "SKILL.md"),
      skill("impeccable"),
    )
    await runAgent(repo, "add a --version flag", { stopAt: "plan" })
    const plain = await repo.run(["brief", "plan"])
    expect(plain.json.phase).toBe("plan")
    expect(plain.json.artifact_tools).toBeUndefined()
    await repo.run(["task", "abandon"])
    await runAgent(repo, "add a settings page", { stopAt: "plan", ui: true })
    const ui = await repo.run(["brief", "plan"])
    expect(ui.json.artifact_tools).toEqual(["impeccable"])
  })

  test("the Plan reply hands each artifact the Plan shows to a fresh check, once, and a fixed page is not checked again", async () => {
    repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ designReview: "designs" }),
    )
    const trace = await runAgent(repo, "add a settings page", { stopAt: "plan", ui: true })
    const dir = taskFolder(repo.repo, trace.taskSlug)
    for (const name of ["list", "detail"])
      await repo.run(["artifact", "new", name, "--purpose", `The ${name} screen`])
    const fence = (name: string) => `\`\`\`artifact\nartifacts/${name}.html\n\`\`\``
    const planPath = join(dir, "01-plan.md")
    await Bun.write(
      planPath,
      replaceBody(
        await Bun.file(planPath).text(),
        `${TASK_PLAN}\n\n${fence("list")}\n\n${fence("detail")}\n`,
      ),
    )

    const checks = async (reply: Record<string, unknown>) =>
      ((reply.helpers ?? (reply.helper ? [reply.helper] : [])) as Helper[]).filter(
        (h) => h.role === "artifact-check",
      )
    const reply = (await repo.run(["brief", "plan"])).json
    const handed = await checks(reply)
    expect(handed).toHaveLength(2)
    for (const helper of handed) {
      // The artifact check runs on the agent's design-review model (Settings › Reviews).
      expect(helper).toMatchObject({ when: "after-draft", model: "opus" })
      const brief = await helperBrief(helper)
      const name = /named `(list|detail)`/.exec(brief)?.[1] ?? ""
      expect(["list", "detail"]).toContain(name)
      // The four pictures, wide and phone, light and dark, and what was asked for.
      for (const [width, theme] of [
        [1440, "light"],
        [1440, "dark"],
        [390, "light"],
        [390, "dark"],
      ])
        expect(brief).toContain(`artifact shot ${name} --width ${width} --theme ${theme} --out `)
      expect(brief).toContain("The binary prints its version")
      expect(brief).toContain(`change no file`)
    }
    expect(reply.artifact_checks).toEqual([
      expect.objectContaining({ artifact: "list", report: "reviews/artifact-list.md" }),
      expect.objectContaining({ artifact: "detail", report: "reviews/artifact-detail.md" }),
    ])

    // A check's report saved with `helper result` is that artifact's review, where `plan draft` reads it.
    const first = handed[0] as Helper
    const named = /named `(list|detail)`/.exec(await helperBrief(first))?.[1] ?? ""
    const reportFile = join(repo.root, "dc-report.md")
    await Bun.write(reportFile, "# Artifact check\n\n1. The toggle is hard to find.\n")
    const saved = await repo.run(["helper", "result", String(first.id), "--file", reportFile])
    expect(saved.json).toMatchObject({ ok: true, file: `reviews/artifact-${named}.md` })
    expect(await Bun.file(join(dir, "reviews", `artifact-${named}.md`)).text()).toContain(
      "The toggle is hard to find.",
    )

    // Handed out once: the same pages are not checked again.
    expect(await checks((await repo.run(["brief", "plan"])).json)).toHaveLength(0)
    // A page the planner fixed after its check is not checked again: the planner confirms its own
    // fixes and answers each finding.
    const list = join(dir, "artifacts", "list.html")
    await Bun.write(list, `${await Bun.file(list).text()}\n<!-- the toggle moved -->\n`)
    expect(await checks((await repo.run(["brief", "plan"])).json)).toHaveLength(0)
  })

  test("the brief of a Plan already written hands out no template", async () => {
    const trace = await at("plan")
    await writePlanBody(repo.repo, trace.taskSlug, TASK_PLAN, TASK_PLAN_AGENTS)
    await repo.run(["brief", "plan"])
    const again = await repo.run(["brief", "plan"])
    expect(again.json.existing).toBe(true)
    expect(again.json.template).toBeUndefined()
  })

  test("a new request starts its Plan while a shipped task waits for its ship step (ship_waiting)", async () => {
    const trace = await at("shipped")
    // The ship step's state stays in QualityLayer's folder.
    const projects = join(repo.home, ".qualitylayer", "projects")
    const [project] = await readdir(projects)
    const stateFile = join(projects, project ?? "", "tasks", trace.taskSlug, "ship.json")
    const state = JSON.parse(await Bun.file(stateFile).text()) as Record<string, unknown>
    await Bun.write(stateFile, `${JSON.stringify({ ...state, announced: false })}\n`)

    // An agent's session starts it: a script's `task start` gets the bare script reply.
    repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
    const fresh = await repo.run(["task", "start", "add a flag", "--terminal"])
    expect(fresh.json).toMatchObject({
      ok: true,
      ship_waiting: [
        { task: trace.taskSlug, command: `qualitylayer ship --task ${trace.taskSlug}` },
      ],
    })
    // Creating the Plan did not use the waiting ship step up.
    expect((await repo.run(["next"])).json.task).toBe(fresh.json.task)
    const ship = await repo.run(["ship", "--task", trace.taskSlug])
    expect(ship.json.phase).toBe("ship")
    expect(ship.json.task).toBe(trace.taskSlug)
  })

  test("the App lists the three step documents, and the Implement start per agent", async () => {
    await at("planned")
    const cockpit = await startCockpit(repo)
    try {
      const id = encodeURIComponent(
        ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? "",
      )
      const task = (await cockpit.json(`/api/tasks/${id}`)).task as {
        docs: { name: string; label: string; approved: boolean }[]
        implementStart: { agents: { agent: string; prompt: string }[] } | null
      }
      expect(task.docs.map((d) => d.label)).toEqual(["Plan", "Implement", "Verify"])
      expect(task.docs.find((d) => d.name === "01-plan.md")?.approved).toBe(true)
      expect(task.implementStart?.agents.map((a) => a.agent)).toEqual([
        "claude-code",
        "antigravity",
        "codex",
        "pi",
        "oh-my-pi",
        "opencode",
        "cursor",
        "grok",
        "copilot",
        "other",
      ])
    } finally {
      await cockpit.stop()
    }
  })
})
