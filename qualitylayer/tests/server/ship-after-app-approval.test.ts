// The person approves the change in the App and chooses no pull request: the task is shipped at
// once. The agent's bare `ship` (no task name, no binding that names it) still finds that task and
// hands out its landing steps, instead of "No open task".

import { afterAll, beforeAll, expect, test } from "bun:test"
import { ensureFinalReview, readGate, saveDecision, settle } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { listTasks, loadTask } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let ctx: Ctx

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  await runAgent(repo, "add a --version flag to the cli", {
    answers: "app",
    build: true,
    gate: (t) => (t === "final" ? "leave" : "approve"),
  })
  ctx = realCtx({ env: repo.env, cwd: repo.repo })
}, 240_000)

afterAll(() => repo?.cleanup())

test("a bare ship after the App's approval lands the shipped task", async () => {
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  const row = (await listTasks(ctx, found.data)).find((t) => t.stage === "verify")
  if (!row) throw new Error("No task in Verify")
  const reviewing = await loadTask(ctx, found.data, row.slug)
  if (!reviewing) throw new Error("Missing task")
  const shown = await ensureFinalReview(ctx, reviewing)
  if (!shown) throw new Error("Missing Review")
  const saved = await saveDecision(ctx, reviewing, "approved", {
    by: "cockpit",
    gateId: shown.id,
    revision: shown.revision,
  })
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  const gate = await readGate(ctx, reviewing)
  if (!gate) throw new Error("Missing gate")
  expect((await settle(ctx, reviewing, gate, { app: true })).ok).toBe(true)
  expect((await loadTask(ctx, found.data, row.slug))?.stage).toBe("shipped")
  // A session the task is not bound to: neither QUALITYLAYER_TASK nor a session key names it.
  const env = { ...repo.env }
  delete env.QUALITYLAYER_TASK
  delete env.CLAUDE_CODE_SESSION_ID
  delete env.CODEX_THREAD_ID
  // The approval closed the task: what the agent asks next names its closing step, not a new task.
  const command = `qualitylayer ship --task ${row.slug}`
  const next = await repo.run(["next", "--json"], { env })
  expect(next.json.message).toContain(command)
  expect((next.json.moves as { command: string }[])[0]?.command).toBe(command)
  const waited = await repo.run(["gate", "wait", "--json"], { env })
  expect(waited.json).toMatchObject({ ok: true, decision: "approved", task: row.slug })
  expect(waited.json.then_do).toContain(command)
  const shipped = await repo.run(["ship"], { env })
  expect(shipped.json.ok, shipped.stdout).toBe(true)
  expect(shipped.json.task).toBe(row.slug)
  // Once its closing step ran, nothing waits and the usual answer is back.
  const after = await repo.run(["next", "--json"], { env })
  expect(after.json.message).toBe("No open task in this repository.")
  expect((await repo.run(["gate", "wait", "--json"], { env })).json.error).toMatchObject({
    code: "no_task",
  })
})
