import { afterAll, afterEach, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { bindSession, keyOf } from "../../src/core/task/binding.ts"
import { answeredQuestions, changeAnswer, writeAnswered } from "../../src/core/task/question.ts"
import {
  answerBatch,
  answerMore,
  askBatch,
  pendingClarifications,
  pollBatch,
  readBatch,
} from "../../src/core/task/question-batch.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { type World, world } from "../helpers/lastingWorld.ts"
import { BINARY, ensureBuilt } from "../helpers/tmpRepo.ts"

type Agent = "claude-code" | "codex" | "pi" | "opencode"
beforeAll(ensureBuilt)
const worlds: World[] = []
const observations: { agent: Agent; session: string; event: string; notice: unknown }[] = []
afterAll(async () => {
  const out = process.env.QUALITYLAYER_TEST_HOOK_NOTICE_EVIDENCE
  if (out)
    await Bun.write(
      out,
      JSON.stringify(
        {
          scope: "Isolated dummy fixtures only; no real native data or provider calls",
          observations,
        },
        null,
        2,
      ),
    )
})
afterEach(async () => {
  for (const fixture of worlds.splice(0)) await fixture.cleanup()
})
/** The variable each agent's own commands carry their session in. */
const SESSION_VARIABLE: Record<Agent, string> = {
  "claude-code": "CLAUDE_CODE_SESSION_ID",
  codex: "CODEX_THREAD_ID",
  pi: "PI_SESSION_ID",
  opencode: "OPENCODE_SESSION_ID",
}

async function fixture(agent: Agent) {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo("planning-hook-fixture")
  const session = `dummy-${agent}-planning-owner`
  const vars = {
    HOME: join(w.root, "home"),
    USERPROFILE: join(w.root, "home"),
    QUALITYLAYER_HOME: w.home,
    QUALITYLAYER_NO_COCKPIT: "1",
    QUALITYLAYER_AGENT: agent,
    QUALITYLAYER_SESSION: session,
    [SESSION_VARIABLE[agent]]: session,
    PATH: process.env.PATH ?? "",
  }
  const ctx = realCtx({ cwd: repo.dir, env: vars })
  const task = await createTask(ctx, repo.ref, "Dummy planning delivery probe")
  await patchReadme(ctx, task, { stage: "plan", answers: "app" })
  task.stage = "plan"
  task.answers = "app"
  await bindSession(ctx, task)
  const batch = "dummy-planning-batch"
  const asked = await askBatch(
    ctx,
    task,
    {
      id: batch,
      small: "Only two isolated fixture choices",
      questions: ["scope", "shape"].map((id) => ({
        id,
        question: `Dummy ${id} choice?`,
        choices: [{ label: "First" }, { label: "Second" }],
        recommended: 0,
        points: [1],
        late: true,
      })),
    },
    { agent },
  )
  expect(asked.ok, JSON.stringify(asked)).toBe(true)
  const invoke = async (payloadSession = session, event = "PreToolUse") => {
    // The agent's own hook command: the built binary.
    const child = Bun.spawn([BINARY, "hook", "live"], {
      cwd: repo.dir,
      env: vars,
      stdin: new Blob([
        JSON.stringify({
          session_id: payloadSession,
          cwd: repo.dir,
          hook_event_name: event,
          tool_name: "Read",
          tool_input: { file_path: "README.md" },
        }),
      ]),
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" })
    const notice = stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line)?.hookSpecificOutput?.additionalContext)
      .find((value) => typeof value === "string" && value.includes("question poll --batch")) as
      | string
      | undefined
    if (notice)
      expect(notice).toBe(
        `The App saved updates for batch ${batch}. Read them with \`qualitylayer question poll --batch ${batch} --json\`.`,
      )
    observations.push({ agent, session: payloadSession, event, notice })
    return notice ?? null
  }
  const poll = async () => {
    const reply = await questionCmd(ctx, ["poll", "--batch", batch])
    expect(reply.ok, JSON.stringify(reply)).toBe(true)
    if (!reply.ok) throw new Error(reply.error.message)
    observations.push({ agent, session, event: "question poll", notice: reply.data })
    return reply.data as Awaited<ReturnType<typeof pollBatch>>
  }
  return { w, repo, ctx, task, session, batch, vars, invoke, poll }
}

for (const agent of ["claude-code", "codex", "pi", "opencode"] as const) {
  test(`${agent}: fresh and corrected App answers notify until one poll consumes each version`, async () => {
    const f = await fixture(agent)
    expect(await f.invoke()).toBeNull()
    expect((await answerBatch(f.ctx, f.task, { batch: f.batch, id: "scope", choice: 0 })).ok).toBe(
      true,
    )
    for (let i = 0; i < 2; i++) expect(await f.invoke()).not.toBeNull()
    expect((await f.poll()).answered_meanwhile).toMatchObject([{ id: "scope", choice: "First" }])
    expect(await f.invoke()).toBeNull()
    const number = (await answeredQuestions(f.ctx, f.task))[0]?.number
    expect(number).toBeDefined()
    expect((await changeAnswer(f.ctx, f.task, { number: number as number, choice: 1 })).ok).toBe(
      true,
    )
    for (let i = 0; i < 2; i++) expect(await f.invoke()).not.toBeNull()
    expect((await f.poll()).changed_answers).toMatchObject([
      { number, was: "First", now: "Second" },
    ])
    expect(await f.invoke()).toBeNull()
    expect((await f.poll()).changed_answers).toBeUndefined()
  })

  test(`${agent}: observation distinguishes consumed clarification delivery from still-open clarification work`, async () => {
    const f = await fixture(agent)
    expect(
      (
        await answerBatch(f.ctx, f.task, {
          batch: f.batch,
          id: "shape",
          more: { request: "Explain the dummy tradeoff" },
        })
      ).ok,
    ).toBe(true)
    expect(await f.invoke()).not.toBeNull()
    const first = await f.poll()
    expect(first.more_requests).toMatchObject([
      { id: "shape", request: "Explain the dummy tradeoff" },
    ])
    expect(
      (await readBatch(f.ctx, f.task, f.batch))?.questions.find((q) => q.id === "shape")?.more
        ?.taken,
    ).toBeNumber()
    expect((await pollBatch(f.ctx, f.task, f.batch)).more_requests).toEqual([])
    expect((await f.poll()).more_requests).toHaveLength(1)
    expect(await pendingClarifications(f.ctx, f.task)).toHaveLength(1)
    expect(await f.invoke()).not.toBeNull()
    expect(
      (
        await answerMore(f.ctx, f.task, "shape", {
          request_at: first.more_requests[0]?.request_at,
          found: { text: "Dummy tradeoff explanation", evidence: ["README.md:1"] },
        })
      ).ok,
    ).toBe(true)
    expect(await pendingClarifications(f.ctx, f.task)).toEqual([])
    expect(await f.invoke()).toBeNull()
  })

  test(`${agent}: notice excludes foreign batch members, sessions, workflow owners and Terminal tasks`, async () => {
    const f = await fixture(agent)
    expect((await answerBatch(f.ctx, f.task, { batch: f.batch, id: "scope", choice: 0 })).ok).toBe(
      true,
    )
    const history = await answeredQuestions(f.ctx, f.task)
    await writeAnswered(f.ctx, f.task, [
      ...history,
      {
        id: "outside-this-batch",
        number: 99,
        question: "Unrelated dummy question",
        choice: "Unrelated",
        at: Date.now(),
        delivered: false,
      },
    ])
    expect(await f.invoke()).not.toBeNull()
    expect(await f.invoke("unbound-session")).toBeNull()
    const other = "other-bound-session",
      otherCtx = realCtx({
        cwd: f.repo.dir,
        env: {
          ...f.vars,
          QUALITYLAYER_SESSION: other,
          [SESSION_VARIABLE[agent]]: other,
        },
      })
    await bindSession(otherCtx, f.task)
    expect(await f.invoke(other)).toBeNull()
    expect((await questionCmd(otherCtx, ["poll", "--batch", f.batch])).ok).toBe(false)
    const owner = join(f.task.runtimeDir, "live", "owner.json"),
      previous = await f.ctx.fs.readFile(owner)
    await f.ctx.fs.atomicWrite(owner, JSON.stringify({ key: keyOf(other), at: Date.now() }))
    expect(await f.invoke()).toBeNull()
    await f.ctx.fs.atomicWrite(owner, previous)
    await patchReadme(f.ctx, f.task, { answers: "terminal" })
    // An answer saved in the App before the task moved to its agent still reaches the session.
    expect(await f.invoke()).toContain(`--batch ${f.batch}`)
    await patchReadme(f.ctx, f.task, { answers: "app" })
    expect(await f.invoke(f.session, "PostToolUse")).toBeNull()
    expect((await f.poll()).answered_meanwhile).toMatchObject([{ id: "scope" }])
    expect(await f.invoke()).toBeNull()
    expect(
      (await answeredQuestions(f.ctx, f.task)).find((answer) => answer.id === "outside-this-batch")
        ?.delivered,
    ).toBe(false)
  })
}
