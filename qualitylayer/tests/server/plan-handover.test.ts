// Server-owned Plan → Implement handover (v15.0.1):
// - Never kills or pastes into an active planning turn
// - Promotes live planning runs in-place on continue (via postGate, turn boundary, or `build start`)
// - Retires idle/finished planner gracefully and launches fresh build when `planHandover === "fresh"`
// - Passes configured `subagentModel` on initial planning/new-task launches

import { expect, test } from "bun:test"
import { join } from "node:path"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { open, readGate } from "../../src/core/gate/gate.ts"
import type { StartRequest } from "../../src/core/run/contracts.ts"
import { deliverPendingHookWakes, readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { canPromotePlanningRun, promotePlanningRun } from "../../src/core/run/promote-build.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import { evaluateStopGuard, recordTurnPrompt } from "../../src/core/run/stop-guard.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { loadTask, patchReadme, readmePath } from "../../src/core/task/store.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { summarise } from "../../src/server/api-summary.ts"
import { processRunTurnBoundary } from "../../src/server/plan-handover-drain.ts"
import { settingsOf } from "../../src/server/run-launch-settings.ts"
import { wakeTaskSession } from "../../src/server/task-wake.ts"
import { retryPendingWakes } from "../../src/server/task-wake-manual.ts"
import { admitted } from "../helpers/admission.ts"
import { world } from "../helpers/lastingWorld.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

async function setupPlannedTask(w: Awaited<ReturnType<typeof world>>, name: string) {
  const repo = await w.repo(name)
  await writeConfig(repo.ctx, {
    agents: { "claude-code": { command: process.execPath } },
    factoryRoles: { "ql/builder": { agent: "claude-code" } },
  })
  const initial = await repo.task("Add a version flag")
  await repo.ctx.fs.writeFile(
    readmePath(initial),
    replaceBody(await repo.ctx.fs.readFile(readmePath(initial)), TASK_PLAN),
  )
  await patchReadme(repo.ctx, initial, { stage: "plan", ui: false })
  await repo.write({ "src/main.ts": "console.log('app')\n", "scripts/build.ts": "// build\n" })
  const agents = join(initial.dir, "agents/01-plan.md")
  await repo.ctx.fs.writeFile(
    agents,
    keepRequest(await repo.ctx.fs.readFile(agents), TASK_PLAN_AGENTS),
  )
  const task = await loadTask(repo.ctx, repo.ref, initial.slug)
  if (!task) throw new Error("Missing fixture task")
  const opened = await open(repo.ctx, task, "01-plan.md")
  if (!opened.ok) throw new Error(opened.error.message)
  return { repo, task, id: `${task.repoId}~${task.slug}`, gateId: opened.data.gateId }
}

const wakeStatus = (data: object): string | undefined =>
  "wake" in data && typeof data.wake === "object" && data.wake !== null && "status" in data.wake
    ? String(data.wake.status)
    : undefined

const stopEvent = (generation: number, sequence: number, nativeSession: string) => ({
  generation,
  sequence,
  at: new Date().toISOString(),
  nativeSession,
  event: "Stop",
  caller: {
    pid: process.pid,
    nativeStart: "0",
    processStart: "0",
    pidDomain: "test",
    knownBy: "lead" as const,
  },
  lead: true,
  accepted: true,
})

function openTaskShell(home: string, cwd: string, task: string, startedAt: string) {
  const shell = createRun(home, {
    agent: "other",
    cwd,
    purpose: { kind: "terminal", shell: true, context: { kind: "task", task } },
    idempotencyKey: "task-shell",
  })
  return updateRun(home, shell.id, shell.generation, {
    status: "running",
    startedAt: new Date(Date.parse(startedAt) + 1).toISOString(),
  })
}

test("mid-turn Plan approval (continue) never kills planner; queues durable wake & pendingHandover until turn ends", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-mid-turn")
    const planner = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Add a version flag" },
      idempotencyKey: "planner-mid-turn",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-mid-turn",
      status: "running",
      // No accepted Stop event yet → planner is mid-turn!
    })

    const shell = openTaskShell(w.home, repo.dir, id, planner.startedAt)
    const res = await postGate(repo.ctx, id, { decision: "approved", gateId, handover: "continue" })
    expect(res.ok, JSON.stringify(res)).toBe(true)
    if (!res.ok) return
    expect(readRun(w.home, shell.id)).toEqual(shell)
    expect(wakeStatus(res.data)).toBe("queued-for-turn-end")

    // Planner stays running (never killed!), promotes in-place immediately, and keeps durable pendingHandover + pending-wake.json until turn ends.
    const live = readRun(w.home, planner.id)
    expect(live?.status).toBe("running")
    expect(live?.purpose).toEqual({ kind: "task", task: id })
    expect(live?.plannedInApp).toBe(true)
    expect(live?.pendingHandover).toMatchObject({ mode: "continue", task: id })
    if (!live) throw new Error("Missing planner run")
    const wakes = await readPendingWakes(repo.ctx, task)
    expect(wakes).toHaveLength(1)
    expect(wakes[0]?.prompt).toContain(`qualitylayer build start --task ${task.slug}`)

    // Gate was settled immediately so task is in implement stage.
    const updatedTask = await loadTask(repo.ctx, repo.ref, task.slug)
    expect(updatedTask?.stage).toBe("implement")
    expect((await readGate(repo.ctx, task))?.settled).toBe(true)
    // The pick is kept on the gate, where a session outside the App reads it too.
    expect((await readGate(repo.ctx, task))?.handover).toBe("continue")

    // An unpromoted planning run (e.g. chat-approved or auto-mode) also promotes cleanly on `build start`.
    const chatPlanner = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "task", task: id, phase: "planning" },
      idempotencyKey: "chat-planner",
    })
    const promotable = await canPromotePlanningRun(repo.ctx, chatPlanner, id)
    expect(promotable).toBe(id)
    const promoted = promotePlanningRun(repo.ctx, chatPlanner, id)
    expect(promoted.purpose).toEqual({ kind: "task", task: id })
    expect(promoted.plannedInApp).toBe(true)
    expect(promoted.pendingHandover).toBeUndefined()
  } finally {
    await w.cleanup()
  }
})

test("mid-turn Plan approval (fresh) waits for turn boundary, retires planner gracefully, and starts fresh build", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-fresh")
    await writeConfig(repo.ctx, { planHandover: "fresh" })
    expect((await readConfig(repo.ctx)).planHandover).toBe("fresh")

    const planner = createRun(w.home, {
      agent: "codex",
      cwd: repo.dir,
      purpose: { kind: "task", task: id, phase: "planning" },
      idempotencyKey: "planner-fresh",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-fresh-plan",
      status: "running",
    })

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

    // Clicked mid-turn: does NOT kill planner and does NOT start fresh build yet.
    const shell = openTaskShell(w.home, repo.dir, id, planner.startedAt)
    const res = await postGate(repo.ctx, id, { decision: "approved", gateId }, { startFresh })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(readRun(w.home, shell.id)).toEqual(shell)
    expect(wakeStatus(res.data)).toBe("queued-for-turn-end")
    expect(launched).toHaveLength(0)
    const pendingPlanner = readRun(w.home, planner.id)
    expect(pendingPlanner?.pendingHandover?.mode).toBe("fresh")
    if (!pendingPlanner) throw new Error("Missing planner run")
    // In fresh mode, planner cannot promote in-place.
    expect(await canPromotePlanningRun(repo.ctx, pendingPlanner, id)).toBeNull()

    // Planner finishes its turn (accepted Stop hook event arrives after its prompt).
    updateRun(w.home, planner.id, planner.generation, {
      eventSequence: 2,
      lastPrompt: { generation: planner.generation, sequence: 1 },
      runEvents: [stopEvent(planner.generation, 2, "session-fresh-plan")],
    })
    await processRunTurnBoundary(repo.ctx, planner.id, startFresh)

    expect(launched).toHaveLength(1)
    expect(launched[0]).toMatchObject({
      agent: "claude-code",
      purpose: { kind: "task", task: id },
    })
    expect(launched[0]?.startAnyway).toBeUndefined()
    expect(launched[0]?.resumeNative).toBeUndefined()
    const retired = readRun(w.home, planner.id)
    expect(retired?.pendingHandover).toBeUndefined()
    expect(retired?.handedOff).toMatchObject({
      agent: "claude-code",
      session: "fresh-build",
      told: true,
    })
  } finally {
    await w.cleanup()
  }
})

test("failed fresh-build handover does not poison the planner or lock it out of in-place build start (#293)", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-fresh-fail")
    await writeConfig(repo.ctx, { planHandover: "fresh" })

    const planner = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "task", task: id, phase: "planning" },
      idempotencyKey: "planner-pi-fresh-fail",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-pi-fresh-fail",
      status: "running",
    })

    // Mid-turn approval queues pendingHandover: fresh.
    const res = await postGate(
      repo.ctx,
      id,
      { decision: "approved", gateId, handover: "fresh" },
      {
        startFresh: async () => {
          throw new Error("Fresh launch failed")
        },
      },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(wakeStatus(res.data)).toBe("queued-for-turn-end")

    // Turn ends, fresh build launch throws: planner must NOT be marked handedOff, and
    // once pendingHandover.error is recorded, in-place build promotion is unblocked.
    updateRun(w.home, planner.id, planner.generation, {
      eventSequence: 2,
      lastPrompt: { generation: planner.generation, sequence: 1 },
      runEvents: [stopEvent(planner.generation, 2, "session-pi-fresh-fail")],
    })
    await processRunTurnBoundary(repo.ctx, planner.id, async () => {
      throw new Error("Fresh launch failed")
    })

    const afterFail = readRun(w.home, planner.id)
    expect(afterFail?.handedOff).toBeUndefined()
    expect(afterFail?.pendingHandover).toMatchObject({
      mode: "fresh",
      task: id,
      error: "Fresh launch failed",
    })
    if (!afterFail) throw new Error("Missing planner run")
    expect(await canPromotePlanningRun(repo.ctx, afterFail, id)).toBe(id)
  } finally {
    await w.cleanup()
  }
})

test("idle Plan approval (fresh) launches fresh build immediately and marks idle planner handed off", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-fresh-idle")
    const planner = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Add a version flag" },
      idempotencyKey: "planner-fresh-idle",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-idle-fresh",
      status: "running",
      eventSequence: 3,
      lastPrompt: { generation: planner.generation, sequence: 1 },
      runEvents: [stopEvent(planner.generation, 3, "session-idle-fresh")],
    })

    const launched: StartRequest[] = []
    const shell = openTaskShell(w.home, repo.dir, id, planner.startedAt)
    const res = await postGate(
      repo.ctx,
      id,
      { decision: "approved", gateId, handover: "fresh" },
      {
        startFresh: async (req) => {
          launched.push(req)
          return createRun(w.home, {
            agent: req.agent,
            cwd: req.cwd ?? repo.dir,
            purpose: req.purpose,
            idempotencyKey: req.idempotencyKey,
          })
        },
      },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(readRun(w.home, shell.id)).toEqual(shell)
    expect(wakeStatus(res.data)).toBe("delivered")
    expect(launched).toHaveLength(1)
    expect(launched[0]).toMatchObject({
      agent: "claude-code",
      purpose: { kind: "task", task: id },
    })
    expect(launched[0]?.startAnyway).toBeUndefined()
    expect(launched[0]?.resumeNative).toBeUndefined()
    expect(readRun(w.home, planner.id)?.handedOff?.session).toBe("fresh-build")
  } finally {
    await w.cleanup()
  }
})

test("idle Plan approval (fresh) keeps planner un-poisoned when startFresh throws", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-fresh-idle-fail")
    const planner = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Add a version flag" },
      idempotencyKey: "planner-pi-idle-fail",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-pi-idle-fail",
      status: "running",
      eventSequence: 3,
      lastPrompt: { generation: planner.generation, sequence: 1 },
      runEvents: [stopEvent(planner.generation, 3, "session-pi-idle-fail")],
    })

    const res = await postGate(
      repo.ctx,
      id,
      { decision: "approved", gateId, handover: "fresh" },
      {
        startFresh: async () => {
          throw new Error("Pi launch failed")
        },
      },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(wakeStatus(res.data)).toBe("queued-for-external")
    const after = readRun(w.home, planner.id)
    expect(after?.handedOff).toBeUndefined()
    if (!after) throw new Error("Missing planner run")
    expect(await canPromotePlanningRun(repo.ctx, after, id)).toBe(id)
  } finally {
    await w.cleanup()
  }
})

test("new-task and planning launches carry configured subagentModel for Claude Code and Codex", async () => {
  const w = await world()
  try {
    const repo = await w.repo("subagent-defaults")
    const config = await readConfig(repo.ctx)
    const claudePlan = settingsOf(config, {
      agent: "claude-code",
      purpose: { kind: "new-task", request: "Build feature" },
      idempotencyKey: "k1",
    })
    expect(claudePlan.subagentModel).toBe("sonnet")
    const codexPlan = settingsOf(config, {
      agent: "codex",
      purpose: { kind: "task", task: "r~slug", phase: "planning" },
      idempotencyKey: "k2",
    })
    expect(codexPlan.subagentModel).toBe("gpt-6.2-sol")
    // Plain terminals never inherit subagentModel.
    const plain = settingsOf(config, {
      agent: "claude-code",
      purpose: { kind: "terminal" },
      idempotencyKey: "k3",
    })
    expect(plain.subagentModel).toBeUndefined()
  } finally {
    await w.cleanup()
  }
})

test("an unreachable idle host keeps the approved handover until a hook picks it up", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-offline")
    const planner = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Add a version flag" },
      idempotencyKey: "planner-offline",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-offline",
      status: "running",
      eventSequence: 3,
      lastPrompt: { generation: planner.generation, sequence: 1 },
      runEvents: [stopEvent(planner.generation, 3, "session-offline")],
    })
    const result = await postGate(repo.ctx, id, {
      decision: "approved",
      gateId,
      handover: "continue",
    })
    expect(result.ok).toBe(true)
    const drain = () =>
      processRunTurnBoundary(repo.ctx, planner.id, async () => {
        throw new Error("Continue must not launch another builder")
      })
    await drain()
    const pending = readRun(w.home, planner.id)?.pendingHandover
    expect(pending).toMatchObject({ mode: "continue", task: id, error: expect.any(String) })
    expect(await readPendingWakes(repo.ctx, task)).toHaveLength(1)
    await drain()
    expect(readRun(w.home, planner.id)?.pendingHandover).toEqual(pending)
    expect(await deliverPendingHookWakes(repo.ctx, task, "hook-prompt:session-offline")).toContain(
      "qualitylayer build start",
    )
    await drain()
    expect(readRun(w.home, planner.id)?.pendingHandover).toBeUndefined()
    expect(await readPendingWakes(repo.ctx, task)).toHaveLength(0)
  } finally {
    await w.cleanup()
  }
})

test("Stop guard allows Stop on a planning run with queued fresh handover even when planHandover defaults to continue", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "stop-guard-fresh")
    // Default planHandover is "continue"; user explicitly picks "Start a fresh build session".
    expect((await readConfig(repo.ctx)).planHandover).toBe("continue")
    const planner = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Add a version flag" },
      idempotencyKey: "planner-pi-stop-guard",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-pi-stop-guard",
      status: "running",
    })
    const res = await postGate(repo.ctx, id, { decision: "approved", gateId, handover: "fresh" })
    expect(res.ok).toBe(true)
    const reloaded = await loadTask(repo.ctx, repo.ref, task.slug)
    if (!reloaded) throw new Error("Missing task")
    const inRun = (id: string) => ({
      ...repo.ctx,
      env: {
        get: (name: string) => (name === "QUALITYLAYER_RUN" ? id : repo.ctx.env.get(name)),
        cwd: () => repo.ctx.env.cwd(),
      },
    })
    const decision = await evaluateStopGuard(
      admitted(inRun(planner.id)),
      reloaded,
      "session-pi-stop-guard",
      {},
    )
    expect(decision.action).toBe("allow")

    // The fresh build run is where the build was sent: it goes on, also while the planner still
    // owns the step because `build start` has not run.
    const builder = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "task", task: id },
      idempotencyKey: "builder-pi-stop-guard",
    })
    updateRun(w.home, builder.id, builder.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-pi-builder",
      status: "running",
    })
    await repo.ctx.fs.mkdir(join(task.runtimeDir, "live"))
    await repo.ctx.fs.atomicWrite(
      join(task.runtimeDir, "live", "owner.json"),
      JSON.stringify({ key: keyOf("session-pi-stop-guard"), at: 1 }),
    )
    const building = await evaluateStopGuard(
      admitted(inRun(builder.id)),
      reloaded,
      "session-pi-builder",
      {},
    )
    expect(building.action).toBe("continue")

    // While fresh handover is queued (no error), task summary hides competing Start build action.
    const proj = { id: repo.ref.id, name: "P", paths: [repo.dir], lastSeen: Date.now() }
    const pendingSummary = await summarise(repo.ctx, proj, reloaded)
    expect(pendingSummary.action).toBeNull()
  } finally {
    await w.cleanup()
  }
})

test("Stop guard follows the App run's own handover, not the global planHandover", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "stop-guard-per-task")
    await writeConfig(repo.ctx, { planHandover: "fresh" })
    const planner = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "new-task", request: "Add a version flag" },
      idempotencyKey: "planner-per-task",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-per-task",
      status: "running",
    })
    // The person picks "Continue in this session" although Settings prefer a fresh session.
    const res = await postGate(repo.ctx, id, { decision: "approved", gateId, handover: "continue" })
    expect(res.ok).toBe(true)
    const reloaded = await loadTask(repo.ctx, repo.ref, task.slug)
    if (!reloaded) throw new Error("Missing task")
    expect(reloaded.stage).toBe("implement")
    const runCtx = (runId: string) => ({
      ...repo.ctx,
      env: {
        get: (name: string) => (name === "QUALITYLAYER_RUN" ? runId : repo.ctx.env.get(name)),
        cwd: () => repo.ctx.env.cwd(),
      },
    })
    const kept = await evaluateStopGuard(
      admitted(runCtx(planner.id)),
      reloaded,
      "session-per-task",
      {},
    )
    expect(kept.action).toBe("continue")
    if (kept.action === "continue") expect(kept.reason).toContain("build start")

    // An App-launched fresh builder is kept moving before its first `build start` too.
    const builder = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "task", task: id },
      idempotencyKey: "fresh-builder-per-task",
    })
    updateRun(w.home, builder.id, builder.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-fresh-builder",
      status: "running",
    })
    const fresh = await evaluateStopGuard(
      admitted(runCtx(builder.id)),
      reloaded,
      "session-fresh-builder",
      {},
    )
    expect(fresh.action).toBe("continue")
  } finally {
    await w.cleanup()
  }
})

test("failed continuation and failed fresh launch with a persisted failed builder keep recovery actions visible", async () => {
  const w = await world()
  try {
    const { repo, task, id, gateId } = await setupPlannedTask(w, "handover-recovery")
    const proj = { id: repo.ref.id, name: "P", paths: [repo.dir], lastSeen: Date.now() }

    // 1. Approved unsettled manual Plan gate still reports action: "implement" even while stage is "plan".
    const manual = await postGate(repo.ctx, id, {
      decision: "approved",
      gateId,
      handover: "manual",
    })
    expect(manual.ok).toBe(true)
    expect(await readGate(repo.ctx, task)).toMatchObject({
      decision: "approved",
      handover: "manual",
    })
    const afterManual = await loadTask(repo.ctx, repo.ref, task.slug)
    if (!afterManual) throw new Error("Missing task")
    expect((await summarise(repo.ctx, proj, afterManual)).action).toBe("implement")
    expect((await summarise(repo.ctx, proj, { ...afterManual, stage: "plan" })).action).toBe(
      "implement",
    )

    // 2. Failed fresh launch that persists a newer failed builder still surfaces planner error.
    await patchReadme(repo.ctx, afterManual, { stage: "implement" })
    const implTask = await loadTask(repo.ctx, repo.ref, task.slug)
    if (!implTask) throw new Error("Missing task")
    const planner = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "task", task: id, phase: "planning" },
      idempotencyKey: "planner-recovery",
    })
    updateRun(w.home, planner.id, planner.generation, {
      task: id,
      taskRuntimeDir: implTask.runtimeDir,
      nativeSession: "session-pi-recovery",
      status: "running",
      pendingHandover: {
        mode: "fresh",
        task: id,
        requestedAt: new Date().toISOString(),
        error: "Branch failed",
      },
    })
    const failedBuilder = createRun(w.home, {
      agent: "pi",
      cwd: repo.dir,
      purpose: { kind: "task", task: id },
      idempotencyKey: "failed-builder-recovery",
    })
    updateRun(w.home, failedBuilder.id, failedBuilder.generation, {
      task: id,
      status: "failed",
      startedAt: new Date(Date.now() + 5000).toISOString(),
      error: "Branch failed",
    })
    const summaryAfterFail = await summarise(repo.ctx, proj, implTask)
    expect(summaryAfterFail.action).toBe("implement")
    expect(summaryAfterFail.pendingWake?.error).toBe("Branch failed")
    const retry = await retryPendingWakes(repo.ctx, implTask)
    expect(retry.status).not.toBe("no-wake-needed")
  } finally {
    await w.cleanup()
  }
})

test("a session outside the App that wakes on the saved approval hears its Approve ▾ pick", async () => {
  const w = await world()
  try {
    const { repo, task, gateId } = await setupPlannedTask(w, "handover-outside-wake")
    const { saveDecision } = await import("../../src/core/gate/gate-record.ts")
    const { waitGateCmd } = await import("../../src/cli/commands/gate-wait.ts")
    // The App saved the decision with its pick; its settle has not run yet when the wait wakes.
    const saved = await saveDecision(repo.ctx, task, "approved", {
      by: "cockpit",
      gateId,
      handover: "fresh",
    })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    expect((await readGate(repo.ctx, task))?.handover).toBe("fresh")
    const reply = await waitGateCmd(repo.ctx, task, ["--wait-seconds", "1"])
    if (!reply.ok) throw new Error(reply.error.message)
    const data = reply.data as Record<string, unknown>
    expect(data.stop).toBe("implement")
    expect(String(data.then_do)).toContain("This approval asks for a fresh build session")
    expect((await loadTask(repo.ctx, repo.ref, task.slug))?.stage).toBe("implement")
  } finally {
    await w.cleanup()
  }
})

test("a session the person stopped is not woken by news from the App, and is by their own answer", async () => {
  const w = await world()
  try {
    const { repo, task, id } = await setupPlannedTask(w, "held-by-person")
    const run = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "task", task: id },
      idempotencyKey: "held-run",
    })
    updateRun(w.home, run.id, run.generation, {
      task: id,
      taskRuntimeDir: task.runtimeDir,
      nativeSession: "session-held",
      status: "running",
      eventSequence: 3,
      lastPrompt: { generation: run.generation, sequence: 1 },
      runEvents: [stopEvent(run.generation, 3, "session-held")],
    })
    const attempts = async () =>
      (await repo.ctx.fs.readFile(join(w.home, "runs", run.id, "host.log")).catch(() => ""))
        .split("\n")
        .filter((line) => line.includes("wake:attempt")).length
    const drain = () =>
      processRunTurnBoundary(repo.ctx, run.id, async () => {
        throw new Error("nothing to launch")
      })
    await recordTurnPrompt(repo.ctx, task, "session-held", "stop here")
    await wakeTaskSession(repo.ctx, task, { kind: "need-resolved", needFor: "T1" })
    await drain()
    expect(await attempts()).toBe(0)
    expect(await readPendingWakes(repo.ctx, task)).toHaveLength(1)
    // No host answers in this test: that delivery is tried is what the person's answer changes.
    await wakeTaskSession(repo.ctx, task, { kind: "answers-ready", questionIds: ["q1"] })
    expect(await attempts()).toBe(1)
    await drain()
    expect(await attempts()).toBe(2)
  } finally {
    await w.cleanup()
  }
})
