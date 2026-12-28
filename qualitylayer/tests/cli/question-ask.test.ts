// `qualitylayer question ask` from the built binary: it saves the question and blocks until the App
// answers, writing its heartbeat; it says `waiting` when its slice ends (shortened here with
// QUALITYLAYER_ASK_SLICE_MS), marks the question when it is interrupted, is refused in a build, and
// an answer given while no `ask` waits comes back with the next `next`. The person's side is the
// core the App's route calls. Temp repository, temp HOME.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"

import { askWaits, BUILD_ALREADY_ASKED, questionCmd } from "../../src/cli/commands/question.ts"
import { openExit } from "../../src/core/next/verify-exit.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { bindSession, clearTaskBindings } from "../../src/core/task/binding.ts"
import { recordPrompt } from "../../src/core/task/prompts.ts"
import { answeredQuestions, openQuestion, readHeartbeat } from "../../src/core/task/question.ts"
import { answerFromApp, homeQuestionDir } from "../../src/core/task/question-app.ts"
import { answerBatch, readBatch } from "../../src/core/task/question-batch.ts"
import { createTask, loadTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { legacyVerifyExit } from "../helpers/legacyVerifyExit.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

test("typed confirmation cannot be forged from a substring in either answer mode", async () => {
  for (const answers of ["app", "terminal"] as const) {
    const w = memCtx({
      env: {
        HOME: "/fake-home/test",
        CLAUDE_CODE_SESSION_ID: "confirmation-session",
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    const repo = await resolveRepo(w.ctx)
    if (!repo.ok) throw new Error("fixture repo missing")
    const task = await createTask(w.ctx, repo.data, "Confirmation context", { answers })
    await bindSession(w.ctx, task)
    const shown = await questionCmd(w.ctx, [
      "show",
      JSON.stringify({
        id: "confirm",
        question: "Did you check the result?",
        choices: [{ label: "Confirmed" }, { label: "Not yet" }],
        recommended: 0,
        why: "Only the person can check.",
      }),
    ])
    expect(shown.ok).toBe(true)
    await w.fs.writeFile(
      "/fake-home/test/.claude/projects/-repo/confirmation-session.jsonl",
      JSON.stringify({
        type: "user",
        sessionId: "confirmation-session",
        timestamp: w.clock.now() + 1,
        message: { role: "user", content: "I have not Confirmed this" },
      }),
    )
    await recordPrompt(w.ctx, {
      session: "confirmation-session",
      prompt: "I have not Confirmed this",
    })
    expect((await questionCmd(w.ctx, ["answered", "Confirmed", "--id", "confirm"])).ok).toBe(false)
    expect(await openQuestion(w.ctx, task)).not.toBeNull()
  }
})

test("a question that settles a Plan decision follows the approval side; a Discuss question follows answers", async () => {
  const world = async (answers: "app" | "terminal", approvals: "app" | "terminal") => {
    const w = memCtx({
      env: {
        HOME: "/fake-home/test",
        CLAUDE_CODE_SESSION_ID: `split-${answers}-${approvals}`,
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    const found = await resolveRepo(w.ctx)
    if (!found.ok) throw new Error("no repo")
    const t = await createTask(w.ctx, found.data, "Split questions", { answers, approvals })
    await bindSession(w.ctx, t)
    return w
  }
  const yourCall = JSON.stringify({
    ...JSON.parse(question("your-call")),
    choices: [
      { label: "A: keep numbered choices", kind: "agree" },
      { label: "B: add the pickers", kind: "change" },
    ],
    settles: ["plan:decision:d7"],
  })
  const approvalsHere = await world("app", "terminal")
  expect(await questionCmd(approvalsHere.ctx, ["ask", yourCall])).toMatchObject({
    ok: true,
    data: { status: "asked_in_chat" },
  })
  const questionsHere = await world("terminal", "app")
  expect(await questionCmd(questionsHere.ctx, ["ask", question("discuss-here")])).toMatchObject({
    ok: true,
    data: { status: "asked_in_chat" },
  })
  const cancelled = await questionCmd(questionsHere.ctx, ["cancel", "--id", "discuss-here"])
  expect(cancelled.ok).toBe(true)
  const inApp = await questionCmd(questionsHere.ctx, ["ask", yourCall])
  expect(inApp.ok).toBe(true)
  expect(JSON.stringify(inApp)).not.toContain("asked_in_chat")
})

test("Terminal single, batch and more return ready pickers without an App wait", async () => {
  const w = memCtx({
    env: {
      HOME: "/fake-home/test",
      CLAUDE_CODE_SESSION_ID: "terminal-session",
      QUALITYLAYER_NO_COCKPIT: "1",
    },
  })
  const found = await resolveRepo(w.ctx)
  if (!found.ok) throw new Error("no repo")
  const t = await createTask(w.ctx, found.data, "Terminal questions", { answers: "terminal" })
  await bindSession(w.ctx, t)
  const began = w.clock.now()
  const asked = await questionCmd(w.ctx, [
    "ask",
    question("single-terminal"),
    "--wait-seconds",
    "1",
  ])
  expect(asked).toMatchObject({
    ok: true,
    data: {
      status: "asked_in_chat",
      your_turn: expect.any(String),
      chat_questions: { agent: "claude-code", ids: [["single-terminal"]] },
    },
  })
  expect(w.clock.now()).toBe(began)
  expect(await w.fs.exists(join(t.runtimeDir, "question-heartbeat"))).toBe(false)
  await answerFromApp(w.ctx, t, {
    id: "single-terminal",
    more: { request: "Explain the single question" },
  })
  await w.fs.writeFile(
    "/repo/single-more.json",
    JSON.stringify({
      question: "Keep only the current session?",
      found: { text: "Only the current session survives." },
    }),
  )
  expect(
    await questionCmd(w.ctx, ["more", "single-terminal", "--file", "/repo/single-more.json"]),
  ).toMatchObject({ ok: true, data: { chat_questions: { ids: [["single-terminal"]] } } })
  await questionCmd(w.ctx, ["cancel", "--id", "single-terminal"])
  const batch = {
    id: "terminal-batch",
    title: "Scope",
    questions: ["a", "b", "c"].map((id) => ({
      id,
      question: `Choose ${id}?`,
      choices: ["One", "Two", "Three"],
      multi: true,
      recommended: 0,
      points: [],
    })),
  }
  expect(await questionCmd(w.ctx, ["ask", "--batch", JSON.stringify(batch)])).toMatchObject({
    ok: true,
    data: { your_turn: expect.any(String), chat_questions: { ids: [["a", "b", "c"]] } },
  })
  await answerBatch(w.ctx, t, { batch: batch.id, id: "a", more: { request: "Explain" } })
  await w.fs.writeFile(
    "/repo/more.json",
    JSON.stringify({
      question: "Choose the improved a?",
      found: { text: "Here is the missing context." },
    }),
  )
  expect(await questionCmd(w.ctx, ["more", "a", "--file", "/repo/more.json"])).toMatchObject({
    ok: true,
    data: { your_turn: expect.any(String), chat_questions: { ids: [["a"]] } },
  })
  expect((await readBatch(w.ctx, t))?.questions[0]?.question).toBe("Choose the improved a?")
  expect(w.clock.now()).toBe(began)
  expect(await openQuestion(w.ctx, t)).not.toBeNull()
})

test("Terminal numbered answers require a native human message typed since the question and retain multiple picks", async () => {
  const w = memCtx({
    env: {
      HOME: "/fake-home/test",
      CLAUDE_CODE_SESSION_ID: "typed-session",
      QUALITYLAYER_NO_COCKPIT: "1",
    },
  })
  const found = await resolveRepo(w.ctx)
  if (!found.ok) throw new Error("no repo")
  const t = await createTask(w.ctx, found.data, "Typed terminal answers", { answers: "terminal" })
  await bindSession(w.ctx, t)
  await questionCmd(w.ctx, [
    "ask",
    "--batch",
    JSON.stringify({
      id: "typed",
      title: "Scope",
      questions: ["a", "b", "c"].map((id) => ({
        id,
        question: `Choose ${id}?`,
        choices: ["One", "Two", "Three"],
        multi: true,
        recommended: 0,
        points: [],
      })),
    }),
  ])
  expect((await questionCmd(w.ctx, ["answered", "1, 3", "--id", "a"])).ok).toBe(false)
  const file = "/fake-home/test/.claude/projects/-repo/typed-session.jsonl"
  const message = (text: string, at: number) =>
    JSON.stringify({
      type: "user",
      sessionId: "typed-session",
      timestamp: new Date(at).toISOString(),
      message: { role: "user", content: text },
    })
  await w.fs.writeFile(file, message("1, 3", w.clock.now() + 1))
  expect((await questionCmd(w.ctx, ["answered", "1, 3", "--id", "a"])).ok).toBe(true)
  expect((await answeredQuestions(w.ctx, t))[0]).toMatchObject({
    picked: [0, 2],
    pickedLabels: ["One", "Three"],
    via: "chat",
  })
  await w.fs.append(file, `\n${message("Wait for me", w.clock.now() + 2)}`)
  // A message sent while the agent works counts, so answers typed back to back each bind; words
  // nobody typed since the question was asked do not.
  expect((await questionCmd(w.ctx, ["answered", "2", "--id", "b"])).ok).toBe(false)
  expect(await answeredQuestions(w.ctx, t)).toHaveLength(1)
})

const BUILD_ASKED_TEXT =
  "The App shows the question. Go on with everything that does not depend on the answer; do not wait for it and do not end your turn on it. The answer comes with a later reply: as answered_meanwhile in the reply of a later QualityLayer command, or sooner with `qualitylayer question poll`."

async function appTask(session: string) {
  const w = memCtx({
    env: { HOME: "/fake-home/test", CLAUDE_CODE_SESSION_ID: session, QUALITYLAYER_NO_COCKPIT: "1" },
  })
  const found = await resolveRepo(w.ctx)
  if (!found.ok) throw new Error("no repo")
  const t = await createTask(w.ctx, found.data, "Build questions", { answers: "app" })
  await bindSession(w.ctx, t)
  return { w, t }
}

describe("question ask during the build", () => {
  for (const stage of ["implement", "verify"] as const)
    test(`${stage}: it records the card and returns at once with the build reply`, async () => {
      const { w, t } = await appTask(`build-${stage}`)
      await patchReadme(w.ctx, t, { stage })
      const began = w.clock.now()
      const asked = await questionCmd(w.ctx, ["ask", question(`build-${stage}`)])
      expect(asked).toMatchObject({ ok: true, data: { status: "asked", id: `build-${stage}` } })
      if (!asked.ok) throw new Error(asked.error.message)
      const reply = asked.data as Record<string, unknown>
      expect(reply.then_do).toBe(BUILD_ASKED_TEXT)
      expect(reply.wait).toBeUndefined()
      expect(w.clock.now()).toBe(began)
      expect(await readHeartbeat(w.ctx, t)).toBeNull()
      expect((await openQuestion(w.ctx, t))?.id).toBe(`build-${stage}`)
      // The person's answer reaches the build agent with its next poll.
      expect((await answerFromApp(w.ctx, t, { id: `build-${stage}`, choice: 1 })).ok).toBe(true)
      const polled = await questionCmd(w.ctx, ["poll"])
      expect(polled).toMatchObject({
        ok: true,
        data: {
          answered_meanwhile: [{ id: `build-${stage}`, choice: "Yes, store them in Postgres" }],
        },
      })
    })

  test("a batch asked in the build says to go on, not to wait", async () => {
    const { w, t } = await appTask("build-batch")
    await patchReadme(w.ctx, t, { stage: "implement" })
    const asked = await questionCmd(w.ctx, [
      "ask",
      "--batch",
      JSON.stringify({
        id: "build-batch",
        questions: [
          { id: "q", question: "Keep it?", choices: ["Yes", "No"], recommended: 0, points: [] },
        ],
      }),
    ])
    expect(asked.ok).toBe(true)
    if (!asked.ok) throw new Error(asked.error.message)
    const reply = asked.data as Record<string, unknown>
    expect(reply.then_do).toBe(
      "The App shows the questions. Go on with everything that does not depend on an answer; do not wait for them and do not end your turn on them. The answers come with a later reply: as answered_meanwhile in the reply of a later QualityLayer command, or sooner with `qualitylayer question poll --batch build-batch`.",
    )
    expect(reply.wait).toBeUndefined()
  })

  test("an explicit --wait-seconds still waits that long, then says to go on", async () => {
    const { w, t } = await appTask("build-bounded")
    await patchReadme(w.ctx, t, { stage: "implement" })
    const waited = await questionCmd(w.ctx, [
      "ask",
      question("build-bounded"),
      "--wait-seconds",
      "1",
    ])
    expect(waited).toMatchObject({
      ok: true,
      data: { status: "waiting", then_do: BUILD_ASKED_TEXT },
    })
    if (!waited.ok) throw new Error(waited.error.message)
    expect((waited.data as Record<string, unknown>).wait).toBeUndefined()
  })

  for (const stage of ["plan"] as const)
    test(`${stage}: it waits for the answer as before`, async () => {
      const { w, t } = await appTask(`planning-${stage}`)
      await patchReadme(w.ctx, t, { stage })
      const waited = await questionCmd(w.ctx, [
        "ask",
        question(`planning-${stage}`),
        "--wait-seconds",
        "1",
      ])
      expect(waited).toMatchObject({
        ok: true,
        data: { status: "waiting", wait: "qualitylayer question poll --wait" },
      })
      if (!waited.ok) throw new Error(waited.error.message)
      // Outside the App nothing but the wait brings the agent back.
      expect(String((waited.data as Record<string, unknown>).then_do)).toContain(
        "run `qualitylayer question poll --wait --json`",
      )
    })

  test("Verify's exit question is recorded once and the build goes on", async () => {
    const f = await verifyFixture(undefined, { env: { QUALITYLAYER_NO_COCKPIT: "1" } })
    for (const _ of [1, 2]) {
      await f.judge(false)
      // The failed judgement keeps the task in Verify: the session takes its fix round.
      await verifyVerbCmd(f.ctx, "fix")
      f.commitCode()
    }
    await f.judge(false)
    const reply = await legacyVerifyExit(f)
    const exit = reply.data.question as Record<string, unknown>
    const current = await f.reload()
    expect(current.stage).toBe("verify")
    expect(askWaits(current)).toBe(false)
    const began = f.clock.now()
    // Sent a second time it is open already: the reply says so, and tells the agent what to do.
    for (const thenDo of [BUILD_ASKED_TEXT, BUILD_ALREADY_ASKED]) {
      const asked = await questionCmd(f.ctx, ["ask", JSON.stringify(exit)])
      expect(asked).toMatchObject({ ok: true, data: { status: "asked", id: exit.id } })
      if (!asked.ok) throw new Error(asked.error.message)
      const said = asked.data as Record<string, unknown>
      expect(said.then_do).toBe(thenDo)
      expect(said.already).toBe(thenDo === BUILD_ALREADY_ASKED ? true : undefined)
      expect(said.wait).toBeUndefined()
    }
    expect(f.clock.now()).toBe(began)
    expect(await readHeartbeat(f.ctx, current)).toBeNull()
    // One card, however often it was sent, with QualityLayer's own words.
    expect((await openQuestion(f.ctx, current))?.question).toBe(String(exit.question))
  })

  test("an unasked Verify exit cannot consume chat text, and a new same-chat answer works across checkouts and compaction", async () => {
    const session = "4adabcde-1234-4567-8123-123456789012"
    const other = "5adabcde-1234-4567-8123-123456789012"
    const f = await verifyFixture(undefined, {
      answers: "app",
      env: {
        HOME: "/fake-home/test",
        CLAUDE_CONFIG_DIR: "/fake-home/test/.claude",
        CLAUDE_CODE_SESSION_ID: session,
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    for (const _ of [1, 2]) {
      await f.judge(false)
      await verifyVerbCmd(f.ctx, "fix")
      f.commitCode()
    }
    await f.judge(false)
    const task = await f.reload()
    const exit = await openExit(f.ctx, task, "environment", { fixable: true })
    const question = exit.question as { id: string }
    await bindSession(f.ctx, task)
    const report = "One more fix round"
    const transcript = "/fake-home/test/.claude/projects/-work-original"
    const typed = (id: string, at: number, summary = false) => ({
      type: "user",
      sessionId: id,
      timestamp: at,
      message: { role: "user", content: report },
      ...(summary ? { isCompactSummary: true } : {}),
    })
    const write = (id: string, rows: unknown[]) =>
      f.fs.writeFile(join(transcript, `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n"))
    const old = typed(session, f.clock.now())
    await write(session, [old])
    const answer = () => questionCmd(f.ctx, ["answered", report, "--id", question.id])

    expect(await answer()).toMatchObject({
      ok: false,
      error: {
        message: expect.stringContaining("has not been asked"),
        missing: [{ move: "qualitylayer brief verify" }],
      },
    })
    expect(await verifyVerbCmd(f.ctx, "fix")).toMatchObject({
      ok: false,
      error: { missing: [{ move: "qualitylayer brief verify" }] },
    })
    expect(await openQuestion(f.ctx, task)).toBeNull()
    await f.clock.sleep(10)
    expect(await questionCmd(f.ctx, ["ask", JSON.stringify(question)])).toMatchObject({ ok: true })
    const asked = await openQuestion(f.ctx, task)
    if (!asked) throw new Error("The canonical question was not registered")
    await write(other, [typed(other, asked.asked + 1)])
    await write(session, [
      old,
      typed(session, asked.asked, true),
      typed(session, asked.asked + 2, true),
    ])
    expect(await answer()).toMatchObject({ ok: false })
    await write(session, [
      old,
      typed(session, asked.asked + 2, true),
      typed(session, asked.asked + 3),
    ])
    expect(await answer()).toMatchObject({ ok: true })
    expect((await answeredQuestions(f.ctx, task)).at(-1)).toMatchObject({
      id: question.id,
      choice: report,
      via: "chat",
    })
    expect(await verifyVerbCmd(f.ctx, "fix")).toMatchObject({ ok: true, data: { mode: "fixing" } })
  })

  for (const stage of ["implement", "verify"] as const)
    test(`${stage}: a need's question is recorded once and the build goes on`, async () => {
      const { w, t } = await appTask(`need-${stage}`)
      await patchReadme(w.ctx, t, { stage })
      await w.fs.writeFile(
        join(t.runtimeDir, "needs.json"),
        JSON.stringify({ needs: [{ for: "T1", what: "The staging API key", state: "open" }] }),
      )
      const began = w.clock.now()
      for (const thenDo of [BUILD_ASKED_TEXT, BUILD_ALREADY_ASKED]) {
        const asked = await questionCmd(w.ctx, ["ask", question("need-T1-key")])
        expect(asked).toMatchObject({ ok: true, data: { status: "asked", id: "need-T1-key" } })
        if (!asked.ok) throw new Error(asked.error.message)
        const said = asked.data as Record<string, unknown>
        expect(said.then_do).toBe(thenDo)
        expect(said.wait).toBeUndefined()
      }
      expect(w.clock.now()).toBe(began)
      expect(await readHeartbeat(w.ctx, t)).toBeNull()
    })
})

let repo: TmpRepo
let ctx: Ctx
let slug = ""

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = "session-a"
  const made = await repo.run(["task", "start", "keep sessions across a restart", "--app"])
  slug = made.json.task as string
  // The binary names the repository by its real path, behind the temp folder's symlink.
  ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
}, 60_000)

afterAll(() => repo?.cleanup())

async function task(): Promise<Task> {
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error("no repo")
  const loaded = await loadTask(ctx, found.data, slug)
  if (loaded === null) throw new Error("no task")
  return loaded
}

const question = (id: string) =>
  JSON.stringify({
    id,
    question: `Keep open sessions across a restart (${id})?`,
    why: "A restart drops only the sessions open at that moment.",
    choices: ["No, keep them in memory", "Yes, store them in Postgres"],
    recommended: 0,
    ahead: 3,
  })

/** `question ask` running in the background, as Claude Code runs it. */
function asking(id: string, env: Record<string, string> = {}, raw = question(id)) {
  const proc = Bun.spawn([BINARY, "question", "ask", raw, "--json"], {
    cwd: repo.repo,
    env: { ...repo.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  })
  const result = (async () => {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (stdout.trim() === "") return { code, json: { stderr } as Record<string, unknown> }
    return { code, json: JSON.parse(stdout) as Record<string, unknown> }
  })()
  return { proc, result }
}

describe("question ask", () => {
  for (const identity of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"]) {
    test(`fresh ${identity} startup is listed before a task question and delivers its App answer once`, async () => {
      const fresh = await tmpRepo()
      fresh.env[identity] = "fresh-startup-owner"
      const cockpit = await startCockpit(fresh)
      try {
        const created = (
          await fresh.run([
            "task",
            "start",
            "Add CSV export for the activity report",
            "--title",
            "Activity report export",
          ])
        ).json
        expect(created).toMatchObject({ ok: true, created: true, phase: "plan" })
        const tasks = (await cockpit.json("/api/tasks")).tasks as {
          id: string
          slug: string
          title: string
        }[]
        expect(tasks).toHaveLength(1)
        expect(tasks[0]).toMatchObject({ slug: created.task, title: "Activity report export" })
        expect((await cockpit.json("/api/home-questions")).questions).toEqual([])
        expect(
          (
            await fresh.run([
              "question",
              "ask",
              "--batch",
              JSON.stringify({
                id: "initial",
                questions: [
                  {
                    id: "format",
                    question: "Which format?",
                    choices: ["CSV", "JSON"],
                    recommended: 0,
                    points: [],
                  },
                ],
              }),
            ])
          ).json.ok,
        ).toBe(true)
        // Started in an agent, the task asks there: the App takes its answers once the task asks in the App.
        expect((await fresh.run(["task", "set", "answers=app", "approvals=app"])).json.ok).toBe(
          true,
        )
        const id = encodeURIComponent(tasks[0]?.id ?? "")
        const answer = await cockpit.api(`/api/tasks/${id}/interaction/turn/answer`, {
          method: "POST",
          body: JSON.stringify({ batch: "initial", id: "format", choice: 1 }),
        })
        expect(answer.status).toBe(200)
        expect((await fresh.run(["question", "poll"])).json).toMatchObject({
          ok: true,
          answered_meanwhile: [{ id: "format", choice: "JSON" }],
        })
        expect((await fresh.run(["question", "poll"])).json.answered_meanwhile).toBeUndefined()
        expect((await fresh.run(["next"])).json.task).toBe(created.task)
        expect((await cockpit.json("/api/tasks")).tasks as unknown[]).toHaveLength(1)
      } finally {
        await cockpit.kill()
        fresh.cleanup()
      }
    })
  }
  test("an outside-App batch tells the agent to run question poll --wait", async () => {
    const fresh = await tmpRepo()
    try {
      const opened = await fresh.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({
          id: "wait-reply",
          questions: [
            { id: "q", question: "Keep it?", choices: ["Yes", "No"], recommended: 0, points: [1] },
          ],
        }),
      ])
      expect(opened.json).toMatchObject({
        ok: true,
        wait: "qualitylayer question poll --batch wait-reply --wait",
      })
      expect(String(opened.json.then_do)).toContain(
        "qualitylayer question poll --batch wait-reply --wait --json",
      )
    } finally {
      fresh.cleanup()
    }
  })
  test("a genuine taskless Home question is visible without creating a task", async () => {
    const fresh = await tmpRepo()
    const cockpit = await startCockpit(fresh)
    try {
      expect((await cockpit.json("/api/projects")).projects).toEqual([])
      expect((await fresh.run(["question", "show", question("intake")])).json.ok).toBe(true)
      const projects = (await cockpit.json("/api/projects")).projects as { id: string }[]
      expect(projects).toHaveLength(1)
      const home = await cockpit.json("/api/home-questions")
      expect(home.questions).toEqual([
        expect.objectContaining({
          project: expect.objectContaining({ id: projects[0]?.id }),
          question: expect.objectContaining({ id: "intake" }),
        }),
      ])
      expect((await cockpit.json("/api/tasks")).tasks).toEqual([])
    } finally {
      await cockpit.kill()
      fresh.cleanup()
    }
  })
  test("a new request while a task is open selects its own Plan task on Home", async () => {
    const busy = await tmpRepo()
    busy.env.CLAUDE_CODE_SESSION_ID = "session-new-request"
    const cockpit = await startCockpit(busy)
    try {
      const open = (await busy.run(["task", "start", "keep sessions across a restart", "--app"]))
        .json
      const created = (
        await busy.run([
          "task",
          "start",
          "add Microsoft Teams as a connector next to Slack",
          "--app",
        ])
      ).json
      expect(created.created).toBe(true)
      expect(created.phase).toBe("plan")
      expect(created.task).not.toBe(open.task)
      // A long step text moves to a brief file; the reply's own line says what happened.
      expect(String(created.message)).toContain("Started a new task")
      expect(`${created.message} ${created.instructions}`).not.toContain("which one")
      expect((await busy.run(["question", "show", question("teams")])).json.ok).toBe(true)
      const listed = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
      expect(listed).toHaveLength(2)
      const fresh = listed.find((one) => one.slug === created.task)
      expect(fresh).toBeDefined()
      const freshPage = await cockpit.json(`/api/tasks/${encodeURIComponent(fresh?.id ?? "")}`)
      expect((freshPage.task as { question: { id: string } }).question.id).toBe("teams")
      const id = listed.find((one) => one.slug === open.task)?.id ?? ""
      const page = await cockpit.json(`/api/tasks/${encodeURIComponent(id)}`)
      expect(JSON.stringify(page)).not.toContain("teams")
      expect((await busy.run(["next"])).json.task).toBe(created.task)
    } finally {
      await cockpit.kill()
      busy.cleanup()
    }
  })

  test("a bounded wait keeps the App URL internal, names the waiter, and preserves a late answer", async () => {
    const cockpit = await startCockpit(repo)
    try {
      const shown = await repo.run(["question", "show", question("bounded")])
      expect(String(shown.json.app)).toContain(slug)
      const waited = await repo.run(["question", "ask", question("bounded"), "--wait-seconds", "1"])
      expect(waited.json).toMatchObject({ status: "waiting", app: shown.json.app })
      expect(waited.json.wait).toBe("qualitylayer question poll --wait")
      expect(String(waited.json.then_do)).toContain("qualitylayer question poll --wait --json")
      expect(String(waited.json.then_do)).not.toContain("with the app link")
      expect(String(waited.json.then_do)).not.toContain(String(shown.json.app))
      expect(String(waited.json.then_do)).not.toContain("Run the same command again")
      expect((await answerFromApp(ctx, await task(), { id: "bounded", choice: 0 })).ok).toBe(true)
      // The agent's next verb reply (here its brief) carries the answer, once.
      const resumed = await repo.run(["brief"])
      expect(resumed.json.answered_meanwhile).toEqual([
        expect.objectContaining({
          status: "answered",
          id: "bounded",
          choice: "No, keep them in memory",
        }),
      ])
      expect((await repo.run(["brief"])).json.answered_meanwhile).toBeUndefined()
    } finally {
      await cockpit.kill()
    }
  })

  test("a bounded wait rejects a missing value and invalid durations", async () => {
    for (const value of ["0", "-1", "511", "not-a-number", "1.5", ""]) {
      const args = ["question", "ask", question("invalid-wait"), "--wait-seconds"]
      if (value !== "") args.push(value)
      const reply = await repo.run(args)
      expect(reply.json.ok).toBe(false)
      expect(String((reply.json.error as { message: string }).message)).toContain("--wait-seconds")
    }
  })

  test("says waiting when its slice ends, so a shell cap never kills it", async () => {
    const began = Date.now()
    const { result } = asking("q5", { QUALITYLAYER_ASK_SLICE_MS: "800" })
    const { json } = await result
    expect(json).toMatchObject({ status: "waiting", id: "q5" })
    expect(String(json.then_do)).toContain("qualitylayer question poll")
    expect(Date.now() - began).toBeLessThan(15_000)
  })

  test("the final approval question asked after the App approved and shipped the task returns at once, on that task", async () => {
    // Seen in 12.0.0-beta.52: the person approved the final review in the App two seconds after
    // `gate open final`; the gate shipped the task (and released the session) before the agent's
    // background `question ask` ran, so no open task was left. The ask fell back to the Home
    // question, where no gate exists, and waited its whole 8.5-minute slice.
    const shipped = await tmpRepo()
    shipped.env.CLAUDE_CODE_SESSION_ID = "session-shipped"
    try {
      const made = (await shipped.run(["task", "start", "count lines too", "--app"])).json
      const shippedCtx = realCtx({ env: shipped.env, cwd: realpathSync(shipped.repo) })
      const found = await resolveRepo(shippedCtx)
      if (!found.ok) throw new Error("no repo")
      const t = await loadTask(shippedCtx, found.data, String(made.task))
      if (t === null) throw new Error("no task")
      const now = Date.now()
      await shippedCtx.fs.writeFile(
        join(t.runtimeDir, "gate.json"),
        JSON.stringify({
          id: "7a0d02b7-final",
          target: "final",
          opened: now - 2_000,
          decision: "approved",
          decided: now - 100,
          by: "cockpit",
          settled: true,
        }),
      )
      await patchReadme(shippedCtx, t, { stage: "shipped" })
      await clearTaskBindings(shippedCtx, t)
      const began = Date.now()
      const reply = await shipped.run([
        "question",
        "ask",
        JSON.stringify({
          id: "q9",
          question: "Approve the change?",
          choices: ["Approve", "Request changes"],
          recommended: 0,
          ahead: 0,
          grade: 1,
          why: "All Done means points passed independent verification.",
          gate: "final",
          gateId: "7a0d02b7-final",
          points: [],
        }),
        "--wait-seconds",
        "20",
      ])
      expect(Date.now() - began).toBeLessThan(15_000)
      expect(reply.json).toMatchObject({ ok: true, status: "decided", decision: "approved" })
      expect(String(reply.json.then_do)).toContain("qualitylayer next")
      // Nothing was asked anywhere: neither on the shipped task nor on the App's home page.
      const home = homeQuestionDir(projectRuntimeDir(shippedCtx, found.data.id))
      expect(await shippedCtx.fs.exists(join(home, "question.json"))).toBe(false)
      expect(await shippedCtx.fs.exists(join(t.runtimeDir, "question.json"))).toBe(false)
    } finally {
      shipped.cleanup()
    }
  })
})
