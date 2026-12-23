import { expect, test } from "bun:test"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import { launchSpec } from "../../src/core/run/launch-spec.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import { nativeProcess } from "../../src/core/run/processes.ts"
import {
  createRun,
  identityState,
  processIdentity,
  readHost,
  readLaunch,
  readRun,
  runDir,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { windowsProcessBirth } from "../../src/core/run/windows.ts"
import { realCtx } from "../../src/ctx.ts"
import { summarizeRun } from "../../src/server/runs.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import { preciseStart } from "../helpers/windowsLead.ts"

test("Move stops the real owned host, releases its lease and keeps the native session and checkout", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  expect(ctx.home).toBe(home)
  const project = join(home, "projects", "synthetic-project")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ paths: [repo.repo], name: "Synthetic" }),
  )
  repo.env.SHELL = "/bin/sh"
  repo.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(repo.root)
  const server = await startCockpit(repo)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  let run: RunSummary | undefined
  try {
    const response = await server.api("/api/agent-runs", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({
        agent: "codex",
        purpose: { kind: "new-task", request: "Synthetic Move" },
        cwd: repo.repo,
        idempotencyKey: "move",
        works: "checkout",
      }),
    })
    expect(response.status).toBe(200)
    run = (await response.json()) as RunSummary
    run = updateRun(home, run.id, run.generation, {
      nativeSession: "synthetic-native",
    }) as RunSummary
    const moved = await controlRun(ctx, run, { action: "move", generation: 1 })
    expect(moved.status).toBe("stopped")
    expect(moved.cleanup?.complete).toBe(true)
    expect(moved.nativeSession).toBe("synthetic-native")
    expect(moved.cwd).toBe(repo.repo)
    const leases = await Bun.file(join(home, "runs", "leases.json")).json()
    expect(leases).toEqual([])
    expect((await summarizeRun(ctx, moved, true, true)).resumeLine).toBe(
      "codex resume synthetic-native",
    )
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await server.api(`/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
    await server.stop()
    repo.cleanup()
  }
})

test("Resume refuses a missing native session before changing generation or settings", async () => {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  try {
    const made = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "new-task", request: "Missing session" },
      idempotencyKey: "missing",
    })
    const run = updateRun(ctx.home, made.id, 1, {
      status: "stopped",
      nativeSession: "missing-session",
    })
    await expect(
      controlRun(ctx, run, { action: "resume", generation: 1, settings: { model: "changed" } }),
    ).rejects.toThrow("native session is gone")
    expect(readRun(ctx.home, run.id)?.generation).toBe(1)
    expect(readRun(ctx.home, run.id)?.settings).toBeUndefined()
    expect((await summarizeRun(ctx, run, true, true)).canResume).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("Resume refuses a precisely live native terminal and rejects only matching platform/start witnesses", async () => {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  const witness = processIdentity(process.pid, "host")
  if (!witness) throw new Error("missing fixture process identity")
  try {
    const made = createRun(ctx.home, {
      agent: "claude-code",
      cwd: repo.repo,
      purpose: { kind: "new-task", request: "native identity" },
      nativeSession: "saved-native",
      idempotencyKey: "native-terminal",
    })
    const run = updateRun(ctx.home, made.id, 1, { status: "stopped" })
    const transcript = join(repo.home, ".claude", "projects", "synthetic", "saved-native.jsonl")
    mkdirSync(join(transcript, ".."), { recursive: true })
    writeFileSync(transcript, '{"sessionId":"saved-native"}\n')
    const unfinishedHost = updateRun(ctx.home, run.id, 1, { host: witness })
    expect((await summarizeRun(ctx, unfinishedHost, true, true)).canResume).toBe(false)
    updateRun(ctx.home, run.id, 1, { host: undefined })
    const sessions = join(repo.home, ".claude", "sessions")
    mkdirSync(sessions, { recursive: true })
    const file = join(sessions, "synthetic.json")
    writeFileSync(
      file,
      JSON.stringify({
        pid: witness.pid,
        procStart: witness.processStart,
        pidDomain: witness.pidDomain,
        sessionId: "saved-native",
      }),
    )
    await expect(controlRun(ctx, run, { action: "resume", generation: 1 })).rejects.toThrow(
      "alive in another terminal",
    )
    expect(readRun(ctx.home, run.id)?.generation).toBe(1)
    writeFileSync(
      file,
      JSON.stringify({
        pid: witness.pid,
        procStart: witness.processStart,
        pidDomain: "different-platform",
        sessionId: "saved-native",
      }),
    )
    await expect(controlRun(ctx, run, { action: "resume", generation: 1 })).rejects.toThrow(
      "launch preparation is unavailable",
    )
    writeFileSync(
      file,
      JSON.stringify({
        pid: witness.pid,
        procStart: "stale-process-start",
        pidDomain: witness.pidDomain,
        sessionId: "saved-native",
      }),
    )
    await expect(controlRun(ctx, run, { action: "resume", generation: 1 })).rejects.toThrow(
      "launch preparation is unavailable",
    )
    expect(readRun(ctx.home, run.id)?.generation).toBe(1)
  } finally {
    repo.cleanup()
  }
})

test("Resume preserves purpose/session, retires old leases and clears generation metadata before a real host starts", async () => {
  const repo = await tmpRepo()
  repo.env.SHELL = "/bin/sh"
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  const file = join(
    repo.home,
    ".codex",
    "sessions",
    "2026",
    "10",
    "13",
    "rollout-test-synthetic-native.jsonl",
  )
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, '{"type":"session_meta","payload":{"id":"synthetic-native"}}\n')
  const binary = fakePtyAgent(repo.root)
  const launch = {
    argv: [binary, "resume", "synthetic-native", "--no-daemon"],
    cwd: repo.repo,
    env: { ...repo.env, QUALITYLAYER_RUN: "placeholder" },
    cols: 80,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  }
  const made = createRun(ctx.home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "task", task: "project~task" },
    idempotencyKey: "resume-generation",
  })
  let run = updateRun(ctx.home, made.id, 1, {
    nativeSession: "synthetic-native",
    task: "project~task",
    firstPromptAt: "old",
    waitSince: "old",
    attention: "waiting",
    lastPrompt: { generation: 1, sequence: 1 },
    runEvents: [],
    permissionMode: "old",
    settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "fold" },
  })
  await acquireRunLeases(ctx, run, {
    checkout: run.cwd,
    task: run.task,
    session: run.nativeSession,
  })
  run = updateRun(ctx.home, run.id, 1, { status: "stopped" })
  launch.env.QUALITYLAYER_RUN = run.id
  writeLaunch(ctx.home, run.id, launch)
  try {
    const resumed = await controlRun(
      ctx,
      run,
      {
        action: "resume",
        generation: 1,
        mode: "continue",
        settings: { model: "test-model", effort: "high" },
      },
      {
        prepareResume: async (current, input) => {
          const spec = launchSpec({
            agent: current.agent,
            purpose: { kind: "task", task: "task" },
            stage: "plan",
            resume: true,
            session: current.nativeSession,
            managed: true,
            model: input.settings?.model,
            effort: input.settings?.effort,
          })
          return {
            binary: { path: binary, version: "synthetic" },
            launch: { ...launch, argv: [binary, ...spec.args] },
          }
        },
        hostCommand: (id) => [BINARY, "agent-host", "--run", id],
      },
    )
    expect(resumed.generation).toBe(2)
    expect(resumed.nativeSession).toBe("synthetic-native")
    expect(resumed.purpose).toEqual(run.purpose)
    expect(resumed.firstPromptAt).toBeUndefined()
    expect(resumed.waitSince).toBeUndefined()
    expect(resumed.permissionMode).toBeUndefined()
    expect(resumed.lastPrompt).toBeUndefined()
    expect(resumed.runEvents).toEqual([])
    expect(readLaunch(ctx.home, run.id).argv.at(-1)).toBe(
      "Using QualityLayer, continue planning task task",
    )
    expect((await Bun.file(join(ctx.home, "runs", "leases.json")).json())[0]).toMatchObject({
      run: run.id,
      generation: 2,
      task: run.task,
      session: run.nativeSession,
    })
    await expect(controlRun(ctx, run, { action: "resume", generation: 1 })).rejects.toThrow("stale")
  } finally {
    const current = readRun(ctx.home, run.id)
    if (current && !["stopped", "failed"].includes(current.status))
      await controlRun(ctx, current, { action: "stop", generation: current.generation })
    repo.cleanup()
  }
})

test("Restart refuses silence, interrupted/blocked Stop, helper activity and a turn that starts during preparation", async () => {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  try {
    const made = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "new-task", request: "boundary" },
      idempotencyKey: "boundary",
    })
    let run = updateRun(ctx.home, made.id, 1, {
      status: "running",
      nativeSession: "synthetic-native",
      lastPrompt: { generation: 1, sequence: 1 },
    })
    await expect(controlRun(ctx, run, { action: "restart", generation: 1 })).rejects.toThrow(
      "accepted turn boundary",
    )
    const caller = {
      pid: process.pid,
      processStart: "synthetic",
      pidDomain: process.platform,
      knownBy: "host" as const,
    }
    const stop = {
      generation: 1,
      sequence: 2,
      at: new Date().toISOString(),
      nativeSession: "synthetic-native",
      event: "Stop",
      caller,
      lead: true,
      accepted: false,
    }
    for (const row of [
      stop,
      { ...stop, accepted: false, interrupted: true },
      { ...stop, accepted: true, lead: false },
    ]) {
      run = updateRun(ctx.home, run.id, 1, { runEvents: [row] })
      await expect(controlRun(ctx, run, { action: "restart", generation: 1 })).rejects.toThrow(
        "accepted turn boundary",
      )
      expect(readRun(ctx.home, run.id)?.status).toBe("running")
    }
    run = updateRun(ctx.home, run.id, 1, {
      runEvents: [
        { ...stop, accepted: true },
        { ...stop, event: "PermissionRequest", sequence: 3, lead: false },
      ],
    })
    await expect(controlRun(ctx, run, { action: "restart", generation: 1 })).rejects.toThrow(
      "accepted turn boundary",
    )
    expect((await summarizeRun(ctx, run, true, true)).canRestart).toBe(false)
    run = updateRun(ctx.home, run.id, 1, { runEvents: [{ ...stop, accepted: true }] })
    expect((await summarizeRun(ctx, run, true, true)).canRestart).toBe(false)
    await expect(controlRun(ctx, run, { action: "restart", generation: 1 })).rejects.toThrow(
      "host cannot guard Restart",
    )
    writeHost(ctx.home, run.id, {
      protocol: 1,
      guardedRestart: true,
      run: run.id,
      generation: 1,
      pid: process.pid,
      processStart: "synthetic",
      pidDomain: process.platform,
      socket: "/synthetic",
      tokenHash: "synthetic",
      agent: "codex",
      cwd: repo.repo,
      startedAt: new Date().toISOString(),
      status: "running",
    })
    expect((await summarizeRun(ctx, run, true, true)).canRestart).toBe(true)
    expect((await summarizeRun(ctx, run, false, false)).canRestart).toBe(false)
    const file = join(
      repo.home,
      ".codex",
      "sessions",
      "2026",
      "10",
      "13",
      "rollout-test-synthetic-native.jsonl",
    )
    mkdirSync(join(file, ".."), { recursive: true })
    writeFileSync(file, '{"type":"session_meta","payload":{"id":"synthetic-native"}}\n')
    await expect(
      controlRun(
        ctx,
        run,
        { action: "restart", generation: 1 },
        {
          prepareResume: async () => {
            updateRun(ctx.home, run.id, 1, {
              runEvents: [
                { ...stop, accepted: true },
                { ...stop, event: "UserPromptSubmit", sequence: 3 },
              ],
            })
            return {
              binary: { path: "/synthetic", version: "synthetic" },
              launch: {
                argv: ["/synthetic"],
                cwd: repo.repo,
                env: repo.env,
                cols: 80,
                rows: 24,
                colors: { fg: 0, bg: 0, cursor: 0 },
              },
            }
          },
        },
      ),
    ).rejects.toThrow("turn changed before Restart")
    expect(readRun(ctx.home, run.id)?.status).toBe("running")
    expect(readRun(ctx.home, run.id)?.generation).toBe(1)
  } finally {
    repo.cleanup()
  }
})

test("real App API Move, open Resume, stage continuation and confirmed Restart keep the native session", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  expect(ctx.home).toBe(home)
  repo.env.SHELL = "/bin/sh"
  repo.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(repo.root)
  const project = join(home, "projects", "synthetic-project")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ name: "Synthetic", paths: [repo.repo] }),
  )
  const dir = join(repo.repo, "docs", "plans", "lifecycle")
  mkdirSync(dir, { recursive: true })
  const doc = join(dir, "01-plan.md")
  writeFileSync(
    doc,
    "---\nlayout: three\nstage: implement\ntype: feature\ntitle: Lifecycle\n---\n# Lifecycle\n\n## Summary\n\nA synthetic change.\n\n## Done means\n\n### 1. Synthetic native lifecycle.\n\n## Approach\n\nA synthetic change.\n",
  )
  const server = await startCockpit(repo)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const call = (path: string, data: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(data) })
  const assertLiveWitnesses = (current: RunSummary) => {
    if (!current.lead || !current.host) throw new Error("missing native stop witness")
    for (const witness of [current.lead, current.host]) {
      expect(preciseStart(witness)).toBeTruthy()
      // Windows has no native process table: the process's creation time is its witness.
      if (process.platform === "win32")
        expect(windowsProcessBirth(witness.pid)).toBe(witness.processStart)
      else
        expect(nativeProcess(witness.pid)).toMatchObject({
          pid: witness.pid,
          nativeStart: witness.nativeStart,
          uid: process.getuid?.(),
          zombie: false,
        })
    }
  }
  const assertRetired = async (previous: RunSummary) => {
    const current = readRun(home, previous.id)
    const host = readHost(home, previous.id)
    expect(current).toMatchObject({
      generation: previous.generation,
      status: "stopped",
      cleanup: { complete: true, remaining: [], unverified: [], errors: [] },
    })
    expect(host).toMatchObject({
      generation: previous.generation,
      status: "stopped",
      cleanup: { complete: true, remaining: [], unverified: [], errors: [] },
    })
    if (!previous.lead || !previous.host || !host) throw new Error("missing native stop witness")
    for (const witness of [previous.lead, previous.host]) {
      expect(preciseStart(witness)).toBeTruthy()
      expect(identityState(witness)).toBe("dead")
      if (process.platform === "win32")
        expect(windowsProcessBirth(witness.pid)).not.toBe(witness.processStart)
      else expect(nativeProcess(witness.pid)?.nativeStart).not.toBe(witness.nativeStart)
    }
    expect(existsSync(host.socket)).toBe(false)
    expect(existsSync(join(runDir(home, previous.id), "token"))).toBe(false)
    expect(await Bun.file(join(home, "runs", "leases.json")).json()).toEqual([])
  }
  let run: RunSummary | undefined
  try {
    const start = await call("/api/agent-runs", {
      agent: "codex",
      purpose: { kind: "task", task: "synthetic-project~lifecycle" },
      cwd: repo.repo,
      works: "checkout",
      idempotencyKey: "actual-api",
      settings: { perm: "own", model: "original-model", effort: "high" },
    })
    expect(start.status).toBe(200)
    run = (await start.json()) as RunSummary
    updateRun(home, run.id, run.generation, {
      nativeSession: "synthetic-native",
      ...(run.intent ? { intent: { ...run.intent, nativeSession: "synthetic-native" } } : {}),
    })
    const nativeFile = join(
      repo.home,
      ".codex",
      "sessions",
      ...run.startedAt.slice(0, 10).split("-"),
      "rollout-test-synthetic-native.jsonl",
    )
    mkdirSync(join(nativeFile, ".."), { recursive: true })
    writeFileSync(
      nativeFile,
      '{"type":"session_meta","payload":{"id":"synthetic-native"}}\n{"type":"turn_context","payload":{"model":"original-model","effort":"high"}}\n',
    )
    assertLiveWitnesses(run)
    const moved = await call(`/api/agent-runs/${run.id}/control`, {
      action: "move",
      generation: run.generation,
    })
    expect({ status: moved.status, error: moved.ok ? "" : await moved.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    await assertRetired(run)
    run = (await moved.json()) as RunSummary
    expect(run.canResume).toBe(true)
    expect(run.resumeLine).toBe("codex resume synthetic-native")
    const opened = await call(`/api/agent-runs/${run.id}/control`, {
      action: "resume",
      generation: run.generation,
      mode: "open",
      settings: { model: "open-model", perm: "fewer" },
    })
    expect({ status: opened.status, error: opened.ok ? "" : await opened.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    run = (await opened.json()) as RunSummary
    expect(run.generation).toBe(2)
    expect(run.intent).toMatchObject({ state: "paused", nativeSession: "synthetic-native" })
    const openLaunch = readLaunch(home, run.id)
    expect(openLaunch.argv).toContain("--approve-for-me")
    expect(openLaunch.argv).toContain("synthetic-native")
    expect(openLaunch.argv.some((arg) => arg.includes("$ql"))).toBe(false)
    assertLiveWitnesses(run)
    const stopped = await call(`/api/agent-runs/${run.id}/control`, {
      action: "stop",
      generation: run.generation,
    })
    if (!stopped.ok)
      console.error("Stop diagnostic", {
        error: await stopped.clone().text(),
        run: readRun(home, run.id),
        host: readHost(home, run.id),
      })
    expect(stopped.status).toBe(200)
    await assertRetired(run)
    writeFileSync(
      doc,
      "---\nlayout: three\nstage: plan\ntype: feature\ntitle: Lifecycle\n---\n# Lifecycle\n\n## Summary\n\nA synthetic change.\n\n## Done means\n\n### 1. Synthetic native lifecycle.\n\n## Approach\n\nA synthetic change.\n",
    )
    const continued = await call(`/api/agent-runs/${run.id}/control`, {
      action: "resume",
      generation: run.generation,
      mode: "continue",
      settings: { perm: "own" },
    })
    expect({
      status: continued.status,
      error: continued.ok ? "" : await continued.clone().text(),
    }).toEqual({ status: 200, error: "" })
    run = (await continued.json()) as RunSummary
    expect(run.intent).toMatchObject({
      state: "active",
      driver: "hook",
      nativeSession: "synthetic-native",
    })
    expect(readLaunch(home, run.id).argv.at(-1)).toBe(
      "Using QualityLayer, continue planning task lifecycle",
    )
    if (!run.lead) throw new Error("Actual fake lead missing")
    const stop = {
      generation: run.generation,
      sequence: 2,
      at: new Date().toISOString(),
      nativeSession: "synthetic-native",
      event: "Stop",
      caller: run.lead,
      lead: true,
      accepted: true,
    }
    updateRun(home, run.id, run.generation, {
      lastPrompt: { generation: run.generation, sequence: 1 },
      runEvents: [stop],
      eventSequence: 2,
    })
    const refused = await call(`/api/agent-runs/${run.id}/control`, {
      action: "restart",
      generation: run.generation,
      settings: { perm: "bypass" },
    })
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain("Confirm Bypass")
    for (const [settings, reason] of [
      [{ permMode: "full-access" }, "Confirm Bypass"],
      [{ permMode: "no-such-mode" }, "no permission mode"],
      [{ permMode: "ask", perm: "bypass" }, "belongs to the own level"],
    ] as const) {
      const refusedMode = await call(`/api/agent-runs/${run.id}/control`, {
        action: "restart",
        generation: run.generation,
        settings,
      })
      expect(refusedMode.status).toBe(409)
      expect(await refusedMode.text()).toContain(reason)
    }
    expect(readRun(home, run.id)?.status).toBe("running")
    const restarted = await call(`/api/agent-runs/${run.id}/control`, {
      action: "restart",
      generation: run.generation,
      confirmBypass: true,
      settings: { permMode: "full-access", model: "restarted-model" },
    })
    expect({
      status: restarted.status,
      error: restarted.ok ? "" : await restarted.clone().text(),
    }).toEqual({ status: 200, error: "" })
    run = (await restarted.json()) as RunSummary
    expect(run.generation).toBe(4)
    expect(run.nativeSession).toBe("synthetic-native")
    expect(run.settings?.model).toBe("restarted-model")
    expect(run.settings).toMatchObject({ perm: "bypass", permMode: "full-access" })
    expect(readLaunch(home, run.id).argv).toContain("--dangerously-bypass-approvals-and-sandbox")
    expect(readLaunch(home, run.id).argv.some((arg) => arg.includes("$ql"))).toBe(false)
    expect(run.runEvents).toEqual([])
    expect(run.firstPromptAt).toBeUndefined()
    assertLiveWitnesses(run)
    expect(
      (
        await call(`/api/agent-runs/${run.id}/control`, {
          action: "stop",
          generation: run.generation,
        })
      ).status,
    ).toBe(200)
    await assertRetired(run)
    const originalBranch = await repo.git(["branch", "--show-current"])
    updateRun(home, run.id, run.generation, { branch: originalBranch })
    await repo.git(["switch", "-c", "synthetic-changed-branch"])
    const beforeBranchRefusal = readRun(home, run.id)
    const beforeRefusedLaunch = readLaunch(home, run.id)
    const branchRefusal = await call(`/api/agent-runs/${run.id}/control`, {
      action: "resume",
      generation: run.generation,
      mode: "open",
    })
    expect(branchRefusal.status).toBe(409)
    expect(await branchRefusal.text()).toContain("no longer on the recorded branch")
    expect(readRun(home, run.id)).toEqual(beforeBranchRefusal)
    expect(readLaunch(home, run.id)).toEqual(beforeRefusedLaunch)
    expect(await repo.git(["branch", "--show-current"])).toBe("synthetic-changed-branch")
    await repo.git(["switch", originalBranch])
    rmSync(nativeFile)
    const beforeMissingRefusal = readRun(home, run.id)
    const missing = await call(`/api/agent-runs/${run.id}/control`, {
      action: "resume",
      generation: run.generation,
      mode: "open",
    })
    expect(missing.status).toBe(409)
    expect(await missing.text()).toContain("native session is gone")
    expect(readRun(home, run.id)).toEqual(beforeMissingRefusal)
    expect(readLaunch(home, run.id)).toEqual(beforeRefusedLaunch)
    const listed = await server.api("/api/agent-runs", { headers: { cookie } })
    const summary = ((await listed.json()) as { runs: RunSummary[] }).runs.find(
      (row) => row.id === run?.id,
    )
    expect(summary?.canResume).toBe(false)
    expect(summary?.nativeSession).toBe("synthetic-native")
    expect(summary?.generation).toBe(4)
  } finally {
    const current = run && readRun(home, run.id)
    if (current && !["stopped", "failed"].includes(current.status))
      await call(`/api/agent-runs/${current.id}/control`, {
        action: "stop",
        generation: current.generation,
      })
    await server.stop()
    repo.cleanup()
  }
})
