// Settings' "Start a fresh build session" also holds when Verify only or Autonomous approves the
// Plan on its own: an App planner hands over at its turn's end like an App approval, and a session
// outside the App gets the approved Plan's handover reply.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { open } from "../../src/core/gate/gate.ts"
import type { StartRequest } from "../../src/core/run/contracts.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import { loadTask, patchReadme, readmePath, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { processRunTurnBoundary } from "../../src/server/plan-handover-drain.ts"
import { type Repo, world } from "../helpers/lastingWorld.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

async function draftedTask(repo: Repo): Promise<Task> {
  const initial = await repo.task("Add a version flag")
  await repo.ctx.fs.writeFile(
    readmePath(initial),
    replaceBody(await repo.ctx.fs.readFile(readmePath(initial)), TASK_PLAN),
  )
  await patchReadme(repo.ctx, initial, { stage: "plan", ui: false })
  const agents = join(initial.dir, "agents/01-plan.md")
  await repo.ctx.fs.writeFile(
    agents,
    keepRequest(await repo.ctx.fs.readFile(agents), TASK_PLAN_AGENTS),
  )
  const task = await loadTask(repo.ctx, repo.ref, initial.slug)
  if (!task) throw new Error("Missing fixture task")
  return task
}

function inRun(ctx: Ctx, runId: string): Ctx {
  return {
    ...ctx,
    env: {
      cwd: ctx.env.cwd,
      get: (name) => (name === "QUALITYLAYER_RUN" ? runId : ctx.env.get(name)),
    },
  }
}

test("an auto-approved Plan hands an App planner over to a fresh build at its turn's end", async () => {
  const w = await world()
  try {
    const repo = await w.repo("auto-fresh-app")
    await writeConfig(repo.ctx, {
      gateMode: "verify-only",
      planHandover: "fresh",
      agents: { codex: { command: process.execPath } },
      factoryRoles: { "ql/builder": { agent: "codex" } },
    })
    const task = await draftedTask(repo)
    const id = `${task.repoId}~${task.slug}`
    const created = createRun(w.home, {
      agent: "codex",
      cwd: repo.dir,
      purpose: { kind: "task", task: id, phase: "planning" },
      idempotencyKey: "planner-auto-fresh",
    })
    const planner = updateRun(w.home, created.id, created.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-plan",
      status: "running",
    })

    const opened = await open(inRun(repo.ctx, planner.id), task, "01-plan.md")
    if (!opened.ok) throw new Error(opened.error.message)
    expect(opened.data.autoApproved).toBe(true)
    expect(opened.data.then_do).toContain("end your turn now")
    expect(opened.data.then_do).not.toBe("qualitylayer build start")
    expect(readRun(w.home, planner.id)?.pendingHandover).toMatchObject({
      mode: "fresh",
      task: id,
      gateId: opened.data.gateId,
    })

    // The planner's turn ends (here it exits): the server starts the build with Build defaults.
    const launched: StartRequest[] = []
    const startFresh = async (req: StartRequest) => {
      launched.push(req)
      return createRun(w.home, {
        agent: req.agent,
        cwd: req.cwd ?? repo.dir,
        purpose: req.purpose,
        idempotencyKey: req.idempotencyKey,
      })
    }
    const stopped = updateRun(w.home, planner.id, planner.generation, { status: "stopped" })
    await processRunTurnBoundary(repo.ctx, stopped.id, startFresh)
    expect(launched).toHaveLength(1)
    expect(launched[0]).toMatchObject({ agent: "codex", purpose: { kind: "task", task: id } })
  } finally {
    await w.cleanup()
  }
})

test("an auto-approved Plan tells a session outside the App to hand the build to a fresh session", async () => {
  const w = await world()
  try {
    const repo = await w.repo("auto-fresh-outside")
    await writeConfig(repo.ctx, { gateMode: "autonomous", planHandover: "fresh" })
    const task = await draftedTask(repo)
    const opened = await open(repo.ctx, task, "01-plan.md")
    if (!opened.ok) throw new Error(opened.error.message)
    expect(opened.data.autoApproved).toBe(true)
    expect(opened.data.then_do).toContain("fresh build session")
    expect(opened.data.then_do).toContain("qualitylayer build start")
    expect((opened.data as Record<string, unknown>).prompt).toEqual(expect.any(String))
  } finally {
    await w.cleanup()
  }
})

test("an auto-approved Plan gives a session no running App planner names the fresh handover reply", async () => {
  const w = await world()
  try {
    const repo = await w.repo("auto-fresh-stale-run")
    await writeConfig(repo.ctx, { gateMode: "verify-only", planHandover: "fresh" })
    const task = await draftedTask(repo)
    // A run marker whose run record is gone: the stop guard lets this session stop under fresh,
    // so the reply hands the build over too instead of `build start`.
    const opened = await open(inRun(repo.ctx, "run-that-is-gone"), task, "01-plan.md")
    if (!opened.ok) throw new Error(opened.error.message)
    expect(opened.data.autoApproved).toBe(true)
    expect(opened.data.then_do).toContain("fresh build session")
    expect((opened.data as Record<string, unknown>).prompt).toEqual(expect.any(String))
  } finally {
    await w.cleanup()
  }
})

test("an auto-approved Plan builds in this session when Settings continue in it", async () => {
  const w = await world()
  try {
    const repo = await w.repo("auto-continue")
    await writeConfig(repo.ctx, { gateMode: "verify-only", planHandover: "continue" })
    const task = await draftedTask(repo)
    const opened = await open(repo.ctx, task, "01-plan.md")
    if (!opened.ok) throw new Error(opened.error.message)
    expect(opened.data.autoApproved).toBe(true)
    expect(opened.data.then_do).toBe("qualitylayer build start")
  } finally {
    await w.cleanup()
  }
})
