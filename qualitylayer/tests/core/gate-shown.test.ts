// Review is read before approve: while the App runs, a final gate answered in the App counts typed
// approvals only from when the App showed Approve on a page. A message typed before that approves what
// nobody could read yet (persona runB: "approve" typed 6 s after the gate opened, while the page still
// said "Approve opens when the review is ready"). The App's own button needs no such wait.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import {
  approvalFloor,
  ensureFinalReview,
  FINAL,
  type GateFile,
  markGateShown,
  readGate,
  recheckedReview,
  record,
  recordChatApproval,
} from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { appendEvent, createTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"

const SESSION = "codex-session-1"

async function finalGate(running: boolean, answers: "app" | "terminal" = "app") {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo")
  const created = await createTask(mem.ctx, repo.data, "say hello in python")
  await patchReadme(mem.ctx, created, { stage: "verify", answers, base: "base" })
  const task: Task = { ...created, stage: "verify", answers }
  // The pass stands: Verify is the person's (mode `yours`), where the final gate opens.
  await appendEvent(mem.ctx, task, { event: "verify_result", passed: true, iteration: 1 })
  const env = {
    HOME: "/home/test",
    CODEX_THREAD_ID: SESSION,
    QUALITYLAYER_AGENT: "codex",
  } as Record<string, string>
  const ctx: Ctx = { ...mem.ctx, env: { get: (name) => env[name], cwd: mem.ctx.env.cwd } }
  await bindSession(ctx, task)
  const gate: GateFile = {
    id: "g1",
    target: FINAL,
    opened: mem.clock.now(),
    decision: "pending",
    session: SESSION,
  }
  await mem.fs.mkdir(task.runtimeDir)
  await mem.fs.writeFile(join(task.runtimeDir, "gate.json"), `${JSON.stringify(gate)}\n`)
  if (running)
    await mem.fs.writeFile(
      join(ctx.home, "cockpit.lock"),
      JSON.stringify({
        pid: process.pid,
        port: 1,
        version: "x",
        build: "x",
        exe: process.execPath,
      }),
    )
  return { mem, ctx, task, gate }
}

test("a typed approval counts immediately from when the final gate opened (dual-surface)", async () => {
  const { mem, ctx, task, gate } = await finalGate(true)
  expect(await approvalFloor(ctx, task, gate)).toBe(gate.opened)
  await markGateShown(ctx, task)
  const shown = (await readGate(ctx, task)) as GateFile
  expect(shown.shown).toBe(mem.clock.now())
  expect(await approvalFloor(ctx, task, shown)).toBe(gate.opened)
  // Shown once: a later page does not move it.
  mem.clock.set(mem.clock.now() + 60_000)
  await markGateShown(ctx, task)
  expect(((await readGate(ctx, task)) as GateFile).shown).toBe(shown.shown)
})

test("without the App running, or in the agent's own terminal, there is no page to wait for", async () => {
  const idle = await finalGate(false)
  expect(await approvalFloor(idle.ctx, idle.task, idle.gate)).toBe(idle.gate.opened)
  const terminal = await finalGate(true, "terminal")
  expect(await approvalFloor(terminal.ctx, terminal.task, terminal.gate)).toBe(terminal.gate.opened)
  // A Plan gate was never the Review's page.
  const plan = await finalGate(true)
  expect(await approvalFloor(plan.ctx, plan.task, { ...plan.gate, target: "01-plan.md" })).toBe(
    plan.gate.opened,
  )
})

test("approve without recorded chat words is still refused, while gate stays pending", async () => {
  const { ctx, task } = await finalGate(true)
  const refused = await gateCmd(ctx, ["decide", "approved", "--asked", "approve"])
  expect(refused.ok).toBe(false)
  expect(await recordChatApproval(ctx, { session: SESSION, prompt: "approve" })).toBeNull()
  expect(((await readGate(ctx, task)) as GateFile).decision).toBe("pending")
})

test("the Review sent back for a recheck is the one a typed approval finds while nothing is open", async () => {
  const { mem, ctx, task, gate } = await finalGate(false)
  expect(await recheckedReview(ctx, task)).toBeNull()
  // The agent's recheck closed the gate and reopened the person's review: Verify rechecks.
  await appendEvent(ctx, task, { event: "verify_reopened", from: "verify", to: "verify" })
  await mem.fs.writeFile(
    join(task.runtimeDir, "gate.json"),
    `${JSON.stringify({ ...gate, settled: true })}\n`,
  )
  expect((await recheckedReview(ctx, task))?.id).toBe(gate.id)
  // An approval already applied, or a pass that stands again, has no such Review.
  await appendEvent(ctx, task, { event: "verify_result", passed: true, iteration: 2 })
  expect(await recheckedReview(ctx, task)).toBeNull()
})

test("the App's page read marks the open final gate shown; other reads do not", async () => {
  const { taskDetail } = await import("../../src/server/api.ts")
  const { mem, ctx, task } = await finalGate(true)
  await mem.fs.writeFile(
    join(ctx.home, "projects", task.repoId, "project.json"),
    JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
  )
  const id = `${task.repoId}~${task.slug}`
  await ensureFinalReview(ctx, task)
  await taskDetail(ctx, id)
  expect(((await readGate(ctx, task)) as GateFile).shown).toBeUndefined()
  const shown = await taskDetail(ctx, id, { shown: true })
  expect(shown.ok, JSON.stringify(shown)).toBe(true)
  expect(((await readGate(ctx, task)) as GateFile).shown).toBe(mem.clock.now())
})

test("the final approval waits until the Review is written, also from the App", async () => {
  const { ctx, task, gate } = await finalGate(true)
  const refused = await record(ctx, task, "approved", { by: "cockpit", gateId: gate.id })
  expect(!refused.ok && refused.error.message).toBe("The Review is still being written.")
  expect(((await readGate(ctx, task)) as GateFile).decision).toBe("pending")
})
