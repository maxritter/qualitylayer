import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { runInAgent } from "../helpers/agentProcess.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())
const session = "11111111-aaaa-4bbb-8ccc-000000000001"
async function setup(terminal = false) {
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = session
  await repo.run([
    "task",
    "start",
    "never stop with App work open",
    ...(terminal ? ["--terminal"] : []),
  ])
  await repo.run([
    "question",
    "ask",
    "--batch",
    JSON.stringify({
      id: "stop-batch",
      questions: [
        { id: "q1", question: "Keep it?", choices: ["Yes", "No"], recommended: 0, points: [1] },
      ],
    }),
  ])
}
const stop = (extra: Record<string, unknown> = {}, env: Record<string, string> = {}) =>
  repo.run(["hook", "live"], {
    env,
    input: JSON.stringify({
      hook_event_name: "Stop",
      session_id: session,
      cwd: repo.repo,
      ...extra,
    }),
  })
test("Terminal numbered questions allow the turn to end for the next human answer", async () => {
  await setup(true)
  expect((await stop()).stdout).toBe("")
})
test("pending App questions allow the turn to end without consuming their stored records", async () => {
  await setup()
  const projects = join(repo.home, ".qualitylayer", "projects")
  const [found] = [...new Bun.Glob("*/tasks/*/question-batches.json").scanSync({ cwd: projects })]
  if (!found) throw new Error("Stored fixture batch missing")
  const path = join(projects, found)
  const before = await Bun.file(path).text()
  const first = await stop()
  expect(first.code).toBe(0)
  expect(first.stdout).toBe("")
  expect(await Bun.file(path).text()).toBe(before)
  expect((await stop({ stop_hook_active: true })).stdout).toBe("")
  await repo.run(["status"])
  expect((await stop({ stop_hook_active: true })).stdout).toBe("")
  expect((await repo.run(["question", "poll"])).json.ok).toBe(true)
  expect((await stop({ stop_hook_active: true })).stdout).toBe("")
  expect((await stop({ stop_hook_active: true })).stdout).toBe("")
})
test("a user interrupt in the trusted transcript allows the turn to end", async () => {
  await setup()
  const transcript = join(repo.home, ".claude", "projects", "fixture", `${session}.jsonl`)
  await Bun.write(
    transcript,
    `${JSON.stringify({ type: "user", message: { content: "[Request interrupted by user]" } })}\n`,
  )
  expect((await stop({ transcript_path: transcript })).stdout).toBe("")
})
test("another session's unbound Stop cannot block this task", async () => {
  await setup()
  expect(
    (await stop({ session_id: "unbound-session" }, { CLAUDE_CODE_SESSION_ID: "unbound-session" }))
      .stdout,
  ).toBe("")
})
test("the former planner can stop after a different bound session takes workflow ownership", async () => {
  await setup()
  const builder = "22222222-aaaa-4bbb-8ccc-000000000002"
  const status = (await repo.run(["status"])).json.task as { slug: string }
  expect(
    (
      await repo.run(["task", "takeover", status.slug], {
        env: { CLAUDE_CODE_SESSION_ID: builder },
      })
    ).json.ok,
  ).toBe(true)
  expect((await stop()).stdout).toBe("")
  // The new owner can also wait for the person without an extra continuation.
  expect((await stop({ session_id: builder }, { CLAUDE_CODE_SESSION_ID: builder })).stdout).toBe("")
})

test("explicit archive stops task work without completing it, and restore starts no agent", async () => {
  await setup()
  const before = (await repo.run(["status"])).json.task as { slug: string; stage: string }
  expect((await repo.run(["task", "archive"])).json.ok).toBe(false)
  expect((await repo.run(["task", "archive", before.slug])).json.ok).toBe(false)
  const args = ["task", "archive", before.slug, "--asked", "archive this task"]
  const [archived] = await runInAgent(repo, [{ args }])
  expect(archived?.json).toMatchObject({
    ok: true,
    archived: true,
    stage: before.stage,
    task: before.slug,
  })
  expect((await stop()).stdout).toBe("")
  const resumed = await repo.run(["task", "takeover", before.slug])
  expect(
    String(resumed.json.error ? JSON.stringify(resumed.json.error) : resumed.stdout),
  ).toContain("archiv")
  const restored = await repo.run(["task", "restore", before.slug])
  expect(restored.json).toMatchObject({ ok: true, archived: false, stage: before.stage })
  expect(String(restored.json.message)).toContain("No agent was started")
})
test("a fresh repository and malformed hook input remain silent", async () => {
  repo = await tmpRepo()
  expect((await stop()).stdout).toBe("")
  expect((await repo.run(["hook", "stop"], { input: "invalid JSON" })).stdout).toBe("")
})
test("an intentional done reply allows Stop even when an earlier question remains open", async () => {
  await setup()
  expect(
    (await repo.run(["task", "handback", "This request needs no planned implementation."])).json
      .done,
  ).toBe(true)
  expect((await stop()).stdout).toBe("")
})

test("a need the person sets in the App is picked up and resolved", async () => {
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = session
  // The bounded wait runs out of its slice; a short slice gets there without a 100 s wait.
  repo.env.QUALITYLAYER_NEED_SLICE_MS = "1500"
  await repo.run(["task", "start", "wait for a login"])
  await repo.run([
    "need",
    "A service login. The agent cannot sign in.",
    "--for",
    "T1",
    "--kind",
    "login",
  ])
  expect((await stop()).stdout).toBe("")
  expect((await stop({ reason: "user_interrupt" })).stdout).toBe("")
  const app = await startCockpit(repo)
  try {
    const tasks = (await app.json("/api/tasks")).tasks as { id: string }[]
    const set = await app.json(
      `/api/tasks/${encodeURIComponent(tasks[0]?.id ?? "")}/needs/T1/set`,
      { method: "POST", body: JSON.stringify({ note: "Signed in locally" }) },
    )
    expect(set.ok).toBe(true)
    expect((await repo.run(["status"])).code).toBe(0)
    expect((await repo.run(["need", "resolved", "T1"])).json.state).toBe("resolved")
    expect((await stop()).stdout).toBe("")
  } finally {
    await app.kill()
  }
})

test("a helper check or its end does not force the lead to start another wait", async () => {
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = session
  await repo.run(["task", "start", "helper owns its check"])
  const projects = join(repo.home, ".qualitylayer", "projects")
  const [found] = [...new Bun.Glob("*/tasks/*").scanSync({ cwd: projects, onlyFiles: false })]
  const runtime = join(projects, found ?? "missing")
  await Bun.write(
    join(runtime, "checks", "helper-check.progress.json"),
    JSON.stringify({
      check: "helper-check",
      scope: "slice 2",
      started: Date.now(),
      command: "bun run test",
      i: 1,
      of: 1,
      files: { done: 0, total: null },
      passed: 0,
      failed: 0,
      pid: process.pid,
      heartbeat: Date.now(),
      running: true,
    }),
  )
  const subagent = (hook_event_name: "SubagentStart" | "SubagentStop") =>
    repo.run(["hook", "live"], {
      input: JSON.stringify({
        hook_event_name,
        session_id: session,
        agent_id: "slice-2-helper",
        agent_type: "general-purpose",
        cwd: repo.repo,
      }),
    })
  await repo.run(["hook", "live"], {
    input: JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: session,
      tool_name: "Agent",
      tool_use_id: "call-1",
      tool_input: { description: "Read the import path", subagent_type: "general-purpose" },
      cwd: repo.repo,
    }),
  })
  await subagent("SubagentStart")
  // The person reads what the helper is for, not its kind.
  const rows = [...new Bun.Glob("**/live/*/agents/*.json").scanSync({ cwd: repo.home, dot: true })]
  expect(await Bun.file(join(repo.home, rows[0] ?? "")).json()).toMatchObject({
    words: "Read the import path",
  })
  expect((await stop()).stdout).toBe("")
  await subagent("SubagentStop")
  expect((await stop()).stdout).toBe("")
})

for (const terminal of [true, false]) {
  test(`${terminal ? "Terminal" : "App"} Plan approval without a stored question keeps its own turn boundary`, async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = session
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ answers: terminal ? "terminal" : "app" }),
    )
    const { walkTaskTo } = await import("../helpers/taskWalk.ts")
    const walked = await walkTaskTo(repo, "Plain approval boundary", "plan-gate", undefined, [
      terminal ? "--terminal" : "--app",
    ])
    const { realCtx } = await import("../../src/ctx.ts")
    const { resolveRepo } = await import("../../src/core/paths.ts")
    const { loadTask } = await import("../../src/core/task/store.ts")
    const { readGate } = await import("../../src/core/gate/gate.ts")
    const { openQuestion } = await import("../../src/core/task/question.ts")
    const ctx = realCtx({ env: repo.env, cwd: repo.repo }),
      project = await resolveRepo(ctx)
    if (!project.ok) throw new Error("Fixture project missing")
    const task = await loadTask(ctx, project.data, walked.slug)
    if (!task) throw new Error("Fixture task missing")
    expect(task.answers).toBe(terminal ? "terminal" : "app")
    expect(await openQuestion(ctx, task)).toBeNull()
    const before = await readGate(ctx, task)
    expect(before?.decision).toBe("pending")
    const stopped = await stop()
    expect(stopped.stdout).toBe("")
    expect(await readGate(ctx, task)).toEqual(before)
  })
}
