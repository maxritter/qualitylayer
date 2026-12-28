// Outside the App an agent waits for the person with a command. However long they take, their answer
// reaches it: where a background command that ends starts the agent's next turn, one wait has no time
// limit; any other agent repeats a short one. A wait whose agent is gone takes no answer.

import { afterEach, describe, expect, test } from "bun:test"
import { waitGateCmd } from "../../src/cli/commands/gate-wait.ts"
import { pollQuestionCmd } from "../../src/cli/commands/question-manage.ts"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { commandEndWakes } from "../../src/core/agents/wakes.ts"
import { waitWords } from "../../src/core/gate/outside-wait.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { waitSliceMs } from "../../src/core/run/watch-runtime.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { answeredQuestions } from "../../src/core/task/question.ts"
import { answerBatch, askBatch } from "../../src/core/task/question-batch.ts"
import { createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const repos: TmpRepo[] = []
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup()
})

const IDENTITY = {
  "claude-code": { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s1" },
  codex: { CODEX_THREAD_ID: "s1" },
  pi: {},
} as const

async function world(agent: keyof typeof IDENTITY) {
  const repo = await tmpRepo()
  repos.push(repo)
  const env: Record<string, string> = {
    ...repo.env,
    ...IDENTITY[agent],
    QUALITYLAYER_AGENT: agent,
    QUALITYLAYER_NO_BROWSER: "1",
    QUALITYLAYER_NO_COCKPIT: "1",
  }
  const ctx = realCtx({ cwd: repo.repo, env })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const made = await createTask(ctx, ref.data, "Add a version flag", { type: "feature" })
  await patchReadme(ctx, made, { answers: "app", approvals: "app" })
  const task = await loadTask(ctx, ref.data, made.slug)
  if (!task) throw new Error("no task")
  const ask = (id: string) => ({
    id,
    question: `Which ${id}?`,
    choices: ["A", "B"],
    recommended: 0,
    points: [1],
  })
  const asked = await askBatch(
    ctx,
    task,
    { id: "b1", questions: [ask("q1"), ask("q2")] },
    { agent },
  )
  if (!asked.ok) throw new Error(asked.error.message)
  const answer = (id: string) => answerBatch(ctx, task, { batch: "b1", id, choice: 1 })
  return { repo, env, ctx, task, answer }
}

const data = (result: { ok: boolean }) =>
  (result as { ok: true; data: Record<string, unknown> }).data

test("only agents a finished background command wakes wait without a limit", async () => {
  expect(NATIVE_AGENTS.filter(commandEndWakes).sort()).toEqual([
    "antigravity",
    "claude-code",
    "copilot",
    "grok",
    "opencode",
  ])
  const claude = await world("claude-code")
  const codex = await world("codex")
  expect(waitSliceMs(claude.ctx)).toBe(Number.POSITIVE_INFINITY)
  expect(waitSliceMs(claude.ctx, 5)).toBe(5000)
  expect(waitSliceMs(codex.ctx)).toBe(540_000)
  const words = (ctx: typeof claude.ctx) => waitWords(ctx, "the wait", "they answer")
  expect(words(claude.ctx)).toContain("in the background, once, and end your turn")
  expect(words(codex.ctx)).toContain("do not send a message to the `final` channel")
  expect(words(codex.ctx)).toContain("write_stdin")
  const pi = await world("pi")
  expect(words(pi.ctx)).toContain("run it again each time")
  expect(words(pi.ctx)).toContain("send you any message")
})

test("a repeated wait answers in one short line, with only what is new", async () => {
  const w = await world("codex")
  const poll = async () =>
    data(await pollQuestionCmd(w.ctx, w.task, { wait: true, batch: "b1", "wait-seconds": "1" }))
  const still = await poll()
  expect(Object.keys(still).sort()).toEqual(["then_do", "waiting"])
  expect(String(still.then_do).length).toBeLessThan(120)
  // One of two answers is there: it is handed over, and the wait goes on.
  await w.answer("q1")
  expect(await poll()).toMatchObject({ waiting: true, answered_meanwhile: [{ id: "q1" }] })
})

describe("a wait without a limit", () => {
  test("ends when the task is archived", async () => {
    const w = await world("claude-code")
    const waits = Promise.all([
      pollQuestionCmd(w.ctx, w.task, { wait: true, batch: "b1" }),
      waitGateCmd(w.ctx, w.task, []),
    ])
    await setArchived(w.ctx, w.task, true)
    for (const reply of await waits) expect(String(data(reply).then_do)).toContain("next")
  })

  test.skipIf(process.platform === "win32")(
    "takes no answer once its agent is gone, and hands it over while the agent is there",
    async () => {
      await ensureBuilt()
      const w = await world("claude-code")
      const start = () =>
        Bun.spawn(
          ["/bin/sh", "-c", `echo $$; "${BINARY}" question poll --batch b1 --wait --json; true`],
          {
            cwd: w.repo.repo,
            env: w.env,
            stdout: "pipe",
            stderr: "ignore",
          },
        )
      const lost = start()
      await Bun.sleep(1500)
      lost.kill("SIGKILL")
      await lost.exited
      await w.answer("q1")
      await w.answer("q2")
      // Its output ends once the wait itself has.
      expect((await new Response(lost.stdout).text()).trim()).toBe(String(lost.pid))
      expect((await answeredQuestions(w.ctx, w.task)).map((a) => a.delivered)).toEqual([
        false,
        false,
      ])
      const kept = start()
      expect(await new Response(kept.stdout).text()).toContain('"answered_meanwhile"')
    },
  )
})
