import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { folderDoc } from "../../src/core/docs/names.ts"
import { approvalFields } from "../../src/core/gate/revision.ts"
import type { RunSummary, StartRequest } from "../../src/core/run/contracts.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import {
  createRun,
  listRuns,
  nextGeneration,
  readHost,
  readLaunch,
  readRun,
  runDir,
  updateRun,
  writeHost,
} from "../../src/core/run/registry.ts"
import { copyApprovedTaskToWorktree, nativeWorktree } from "../../src/core/run/worktree.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { admitted } from "../helpers/admission.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { replaceBody } from "../helpers/taskDocs.ts"

let w: World
beforeAll(async () => {
  w = await world()
})
afterAll(async () => {
  await w.cleanup()
})
const token = "workspace-retry-private-fixture",
  port = 41977
async function fixture(name: string, approved = true) {
  const repo = await w.repo(name)
  await repo.write({ ".gitignore": "docs/plans/\n" })
  await repo.commit("Ignore local task documents")
  const original = await repo.task(`Workspace ${name}`)
  // An approved Plan moved the task on to its build; an unapproved one is still at its Plan.
  const stage = approved ? ("implement" as const) : ("plan" as const)
  await patchReadme(repo.ctx, original, { stage, ui: false })
  const task = { ...original, stage }
  // The Plan's body; its frontmatter (the task's identity) stays.
  const plan = join(task.dir, folderDoc("plan"))
  await repo.ctx.fs.writeFile(
    plan,
    replaceBody(await repo.ctx.fs.readFile(plan), "# Plan\n\nKeep the exact selected workspace.\n"),
  )
  if (approved)
    await repo.ctx.fs.writeFile(
      plan,
      patchFrontmatter(await repo.ctx.fs.readFile(plan), {
        approved: true,
        ...(await approvalFields(repo.ctx, task, folderDoc("plan"))),
      }),
    )
  const binary = fakePtyAgent(w.root, `fixture-${name}`)
  const env = repo.ctx.env
  repo.ctx.env = {
    ...env,
    get: (key) =>
      key === "QUALITYLAYER_CODEX_BIN" ? binary : key === "SHELL" ? "/bin/sh" : env.get(key),
  }
  const sessions = new Sessions(repo.ctx)
  const session = await sessions.start(true)
  const api = new RunAttachments(admitted(repo.ctx), { token, port, sessions })
  const request: StartRequest = {
    agent: "codex",
    purpose: { kind: "task", task: `${repo.ref.id}~${task.slug}` },
    cwd: repo.dir,
    works: "worktree",
    branch: `feature/${name}`,
    worktreePath: join(w.root, `${name}-workspace`),
    idempotencyKey: name,
    cols: 80,
    rows: 24,
  }
  const call = (body: StartRequest) =>
    api.route(
      new Request(`http://127.0.0.1:${port}/api/agent-runs`, {
        method: "POST",
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          cookie: `${sessionCookieName(token)}=${session}`,
        },
        body: JSON.stringify(body),
      }),
    )
  const stop = (run: RunSummary) =>
    api.route(
      new Request(`http://127.0.0.1:${port}/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          cookie: `${sessionCookieName(token)}=${session}`,
        },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      }),
    )
  return {
    repo,
    task,
    request,
    call,
    stop,
    api,
    branch: `feature/${name}`,
    worktreePath: join(w.root, `${name}-workspace`),
  }
}

/** The start API answers once the launch is under way; the run and its host turn running a moment later. */
async function untilRunning(id: string) {
  const deadline = Date.now() + 20_000
  // The host marks the run running a moment before the server marks its start ready.
  while (
    readRun(w.home, id)?.status !== "running" ||
    readRun(w.home, id)?.startPhase !== "ready" ||
    readHost(w.home, id)?.status !== "running"
  ) {
    if (Date.now() > deadline) throw new Error(`Run ${id} did not finish starting`)
    await Bun.sleep(20)
  }
}

test("a new task starts through the API after a shipped task left incomplete dead-host cleanup", async () => {
  const f = await fixture("shipped-lease-recovery")
  const entry = process.argv[1]
  if (entry === undefined) throw new Error("The source test entry is unavailable")
  process.argv[1] = join(import.meta.dir, "../../src/main.ts")
  let started: RunSummary | undefined
  try {
    const previous = await f.call({
      ...f.request,
      works: "checkout",
      branch: undefined,
      worktreePath: undefined,
    })
    expect({
      status: previous.status,
      error: previous.ok ? "" : await previous.clone().text(),
    }).toEqual({ status: 200, error: "" })
    const old = (await previous.json()) as RunSummary
    const hostDeadline = Date.now() + 20_000
    while (
      readRun(w.home, old.id)?.status !== "running" ||
      readHost(w.home, old.id)?.status !== "running"
    ) {
      if (Date.now() > hostDeadline) throw new Error("The fixture host did not finish starting")
      await Bun.sleep(20)
    }
    // A launch timeout can mark the run failed while its authenticated host is still alive.
    updateRun(w.home, old.id, old.generation, {
      status: "failed",
      error: "synthetic launch timeout",
    })
    const stopped = await f.stop(old)
    expect({
      status: stopped.status,
      error: stopped.ok ? "" : await stopped.clone().text(),
    }).toEqual({
      status: 200,
      error: "",
    })
    const host = readHost(w.home, old.id)
    if (!host) throw new Error("The actual host did not persist its ownership")
    const cleanup = {
      complete: false,
      remaining: [],
      unverified: [],
      errors: ["interrupted cleanup record"],
      at: new Date().toISOString(),
    }
    writeHost(w.home, old.id, { ...host, cleanup })
    updateRun(w.home, old.id, old.generation, { cleanup })
    await patchReadme(f.repo.ctx, f.task, { stage: "shipped" })
    const leasePath = join(w.home, "runs", "leases.json")
    const rows = JSON.parse(await f.repo.ctx.fs.readFile(leasePath))
    await f.repo.ctx.fs.atomicWrite(
      leasePath,
      JSON.stringify([
        ...rows,
        {
          run: old.id,
          generation: old.generation,
          checkout: f.repo.dir,
          branch: false,
          task: `${f.repo.ref.id}~${f.task.slug}`,
        },
      ]),
    )
    const response = await f.call({
      agent: "codex",
      purpose: { kind: "new-task", request: "Start after shipped task" },
      cwd: f.repo.dir,
      works: "branch",
      branch: "feature/after-shipped",
      idempotencyKey: "after-shipped",
    })
    expect({
      status: response.status,
      error: response.ok ? "" : await response.clone().text(),
    }).toEqual({ status: 200, error: "" })
    started = (await response.json()) as RunSummary
    await untilRunning(started.id)
    expect(readRun(w.home, started.id)).toMatchObject({
      status: "running",
      startPhase: "ready",
      branch: "feature/after-shipped",
    })
    expect(readRun(w.home, old.id)).toMatchObject({
      generation: old.generation,
      status: "stopped",
      cleanup: { complete: true },
    })
    expect(
      JSON.parse(await f.repo.ctx.fs.readFile(leasePath)).some(
        (row: { run: string }) => row.run === old.id,
      ),
    ).toBe(false)
  } finally {
    if (started) await f.stop(started)
    process.argv[1] = entry
    f.api.dispose()
  }
}, 20000)

test("an existing task at its Plan starts its planner before the Plan is approved and hands off only after approval", async () => {
  const f = await fixture("plan-planning", false)
  await patchReadme(f.repo.ctx, f.task, { stage: "plan", answers: "terminal" })
  const plan = join(f.task.dir, folderDoc("plan"))
  const unwritten = await f.repo.ctx.fs.readFile(plan)
  const taskId = `${f.repo.ref.id}~${f.task.slug}`
  const request: StartRequest = {
    agent: "codex",
    purpose: { kind: "task", phase: "planning", task: taskId },
    cwd: f.repo.dir,
    works: "checkout",
    settings: { perm: "own" },
    idempotencyKey: "plan-planner",
  }
  const running: RunSummary[] = []
  const script = process.argv[1]
  if (script === undefined) throw new Error("The source test entry is unavailable")
  // The source API's detached host must run the real CLI entry, not this test file.
  process.argv[1] = join(import.meta.dir, "../../src/main.ts")
  try {
    const response = await f.call(request)
    expect({
      status: response.status,
      error: response.ok ? "" : await response.clone().text(),
    }).toEqual({ status: 200, error: "" })
    const planner = (await response.json()) as RunSummary
    running.push(planner)
    expect(planner.purpose).toEqual(request.purpose)
    await untilRunning(planner.id)
    expect(readRun(w.home, planner.id)).toMatchObject({
      status: "running",
      task: taskId,
      startPhase: "ready",
    })
    expect(readHost(w.home, planner.id)?.lead?.pid).toBeGreaterThan(0)
    expect(readLaunch(w.home, planner.id).argv.at(-1)).toBe(
      `Using QualityLayer in the terminal, continue planning task ${f.task.slug}`,
    )
    // Starting the planner writes nothing in the Plan.
    expect(await f.repo.ctx.fs.readFile(plan)).toBe(unwritten)
    expect(await f.repo.ctx.fs.exists(join(f.task.runtimeDir, "start.json"))).toBe(false)
    const before = readRun(w.home, planner.id)
    await f.repo.ctx.fs.writeFile(
      plan,
      replaceBody(await f.repo.ctx.fs.readFile(plan), "# Plan\n\nBuild only after approval.\n"),
    )
    const builderRequest: StartRequest = {
      ...request,
      purpose: { kind: "task", task: taskId },
      idempotencyKey: "approved-plan-builder",
    }
    const refused = await f.call(builderRequest)
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain("Plan must be approved")
    expect(
      listRuns(w.home).some((run) => run.idempotencyKey === builderRequest.idempotencyKey),
    ).toBe(false)
    // The approval: the Plan is approved and the task moves on to its build.
    await patchReadme(f.repo.ctx, f.task, { stage: "implement" })
    await f.repo.ctx.fs.writeFile(
      plan,
      patchFrontmatter(await f.repo.ctx.fs.readFile(plan), {
        approved: true,
        ...(await approvalFields(f.repo.ctx, f.task, folderDoc("plan"))),
      }),
    )
    const started = await f.call(builderRequest)
    expect({
      status: started.status,
      error: started.ok ? "" : await started.clone().text(),
    }).toEqual({ status: 200, error: "" })
    const builder = (await started.json()) as RunSummary
    running.push(builder)
    expect(builder.id).not.toBe(planner.id)
    // The host records its agent after the API answers, as the planner's did above.
    await untilRunning(builder.id)
    expect(readHost(w.home, builder.id)?.lead?.pid).toBeGreaterThan(0)
    expect(readLaunch(w.home, builder.id).argv.at(-1)).toBe(
      `Using QualityLayer in the terminal, implement the approved plan for task ${f.task.slug}`,
    )
    const keptPlanner = readRun(w.home, planner.id)
    expect(keptPlanner).toMatchObject({ status: "running", generation: planner.generation })
    expect(keptPlanner?.nativeSession).toBe(before?.nativeSession)
    expect(keptPlanner?.lead).toEqual(before?.lead)
    expect(keptPlanner?.host).toEqual(before?.host)
    const leases = JSON.parse(await f.repo.ctx.fs.readFile(join(w.home, "runs", "leases.json")))
    expect(
      leases.find((row: { run: string }) => row.run === builder.id).planningHandoff,
    ).toMatchObject({ run: planner.id, generation: planner.generation })
  } finally {
    try {
      for (const run of running.reverse()) {
        const stopped = await f.stop(run)
        expect({
          status: stopped.status,
          error: stopped.ok ? "" : await stopped.clone().text(),
        }).toEqual({ status: 200, error: "" })
        expect(readHost(w.home, run.id)?.cleanup?.complete).toBe(true)
      }
    } finally {
      process.argv[1] = script
      f.api.dispose()
    }
  }
})
function startedRun(key: string) {
  const run = listRuns(w.home).find((item) => item.idempotencyKey === key)
  if (!run) throw new Error("The API did not record the requested run")
  return run
}
function failAfterRecord(repo: Repo) {
  const write = repo.ctx.fs.atomicWrite
  repo.ctx.fs.atomicWrite = async (path, text) => {
    await write(path, text)
    if (path.endsWith("start.json")) throw new Error("Controlled failure after actual start record")
  }
  return () => {
    repo.ctx.fs.atomicWrite = write
  }
}

test("a recorded worktree start retries after authoritative checkout/README changes without re-copy or a second run", async () => {
  const f = await fixture("retry-recorded")
  const restore = failAfterRecord(f.repo)
  try {
    const first = await f.call(f.request)
    expect(first.status).toBe(409)
    expect(await first.text()).toContain("Controlled failure after actual start record")
    const run = listRuns(w.home).find((run) => run.idempotencyKey === f.request.idempotencyKey)
    if (!run?.worktreePath) throw new Error("The actual API did not carry its workspace")
    expect(run.sourceCheckout).toBe(f.repo.dir)
    expect(run.startPhase).toBe("branch-made")
    expect(await f.repo.ctx.fs.exists(join(f.task.runtimeDir, "start.json"))).toBe(true)
    const rebound = {
      ...f.task,
      dir: join(run.cwd, "docs", "plans", f.task.slug),
      repoRoot: run.cwd,
    }
    await patchReadme(f.repo.ctx, rebound, { stage: "implement" })
    const keptReadme = await f.repo.ctx.fs.readFile(join(rebound.dir, folderDoc("plan")))
    // The project now reads the carried checkout, as normal task binding does after Start.
    const projectFile = join(w.home, "projects", f.repo.ref.id, "project.json")
    const project = JSON.parse(await f.repo.ctx.fs.readFile(projectFile))
    await f.repo.ctx.fs.atomicWrite(
      projectFile,
      JSON.stringify({ ...project, paths: [run.cwd, f.repo.dir] }),
    )
    const second = await f.call(f.request)
    expect(second.status).toBe(409)
    expect(await second.text()).toContain("Controlled failure after actual start record")
    const refreshed = await f.call({ ...f.request, cwd: run.cwd })
    expect(refreshed.status).toBe(409)
    expect(await refreshed.text()).toContain("Controlled failure after actual start record")
    expect(
      listRuns(w.home).filter((item) => item.idempotencyKey === f.request.idempotencyKey),
    ).toHaveLength(1)
    expect(readRun(w.home, run.id)?.generation).toBe(run.generation)
    expect(await f.repo.ctx.fs.readFile(join(rebound.dir, folderDoc("plan")))).toBe(keptReadme)
    expect(await f.repo.ctx.fs.exists(join(runDir(w.home, run.id), "launch.json"))).toBe(false)
    expect((await f.repo.git("branch", "--show-current")).trim()).toBe("main")
  } finally {
    restore()
    f.api.dispose()
  }
})

test("already running exact retries return before stage context changes, while modified choices still refuse", async () => {
  const f = await fixture("running-retry")
  try {
    const run = createRun(w.home, {
      agent: "codex",
      cwd: f.repo.dir,
      sourceCheckout: f.repo.dir,
      purpose: f.request.purpose,
      idempotencyKey: f.request.idempotencyKey,
    })
    const workspace = await nativeWorktree(f.repo.ctx, f.repo.dir, run.id, f.task.title, {
      branch: f.request.branch,
      worktreePath: f.request.worktreePath,
    })
    await copyApprovedTaskToWorktree(f.repo.ctx, f.task, workspace.cwd)
    const saved = Object.fromEntries(
      Object.entries(f.request).sort(([a], [b]) => a.localeCompare(b)),
    )
    await f.repo.ctx.fs.atomicWrite(
      join(runDir(w.home, run.id), "start-request.json"),
      JSON.stringify(saved),
    )
    updateRun(w.home, run.id, run.generation, {
      cwd: workspace.cwd,
      worktreePath: workspace.cwd,
      branch: workspace.branch,
      status: "running",
      startPhase: "ready",
    })
    await patchReadme(f.repo.ctx, f.task, { stage: "verify" })
    const response = await f.call(f.request)
    expect(response.status).toBe(200)
    expect((await response.json()).id).toBe(run.id)
    expect(await f.repo.ctx.fs.exists(join(runDir(w.home, run.id), "launch.json"))).toBe(false)
    expect((await f.call({ ...f.request, branch: "feature/different" })).status).toBe(409)
  } finally {
    f.api.dispose()
  }
})

test("an unapproved Plan refuses before registry, branch or worktree changes", async () => {
  const f = await fixture("unapproved", false)
  try {
    const before = await f.repo.git("for-each-ref", "--format=%(refname)", "refs/heads")
    const response = await f.call(f.request)
    expect(response.status).toBe(409)
    expect(await response.text()).toContain("Plan must be approved")
    expect(listRuns(w.home).some((run) => run.idempotencyKey === f.request.idempotencyKey)).toBe(
      false,
    )
    expect(await f.repo.git("for-each-ref", "--format=%(refname)", "refs/heads")).toBe(before)
    expect(await f.repo.ctx.fs.exists(f.worktreePath)).toBe(false)
  } finally {
    f.api.dispose()
  }
})

test("a kept workspace with a missing receipt or changed approved Plan refuses without rewriting documents", async () => {
  const f = await fixture("kept-refusals")
  const restore = failAfterRecord(f.repo)
  try {
    expect((await f.call(f.request)).status).toBe(409)
    const run = startedRun(f.request.idempotencyKey)
    const receipt = join(runDir(w.home, run.id), "workspace.json")
    const receiptText = await f.repo.ctx.fs.readFile(receipt)
    await f.repo.ctx.fs.remove(receipt)
    const missing = await f.call(f.request)
    expect(missing.status).toBe(409)
    expect(await missing.text()).toContain("receipt")
    await f.repo.ctx.fs.atomicWrite(receipt, receiptText)
    const plan = join(run.cwd, "docs", "plans", f.task.slug, folderDoc("plan"))
    const edited = `${await f.repo.ctx.fs.readFile(plan)}\nUnapproved edit.\n`
    await f.repo.ctx.fs.writeFile(plan, edited)
    const stale = await f.call(f.request)
    expect(stale.status).toBe(409)
    expect(await stale.text()).toContain("current approved task")
    expect(await f.repo.ctx.fs.readFile(plan)).toBe(edited)
    expect(await f.repo.ctx.fs.exists(join(runDir(w.home, run.id), "launch.json"))).toBe(false)
    expect(readRun(w.home, run.id)?.generation).toBe(run.generation)
  } finally {
    restore()
    f.api.dispose()
  }
})

test("client checkout authority, collisions and missing legacy requests cannot be adopted", async () => {
  const f = await fixture("admission-refusals")
  try {
    const forged = await f.call({ ...f.request, sourceCheckout: f.repo.dir } as StartRequest)
    expect(forged.status).toBe(409)
    expect(await forged.text()).toContain("Unknown")
    await f.repo.git("branch", f.branch)
    const collision = await f.call(f.request)
    expect(collision.status).toBe(409)
    expect(await collision.text()).toContain("already exists")
    expect(await f.repo.ctx.fs.exists(f.worktreePath)).toBe(false)
    expect((await f.repo.git("branch", "--show-current")).trim()).toBe("main")
    const legacy = createRun(w.home, {
      agent: "codex",
      cwd: f.repo.dir,
      purpose: f.request.purpose,
      idempotencyKey: "legacy-unverified",
    })
    updateRun(w.home, legacy.id, legacy.generation, { status: "failed" })
    const response = await f.call({ ...f.request, idempotencyKey: "legacy-unverified" })
    expect(response.status).toBe(409)
    expect(await response.text()).toContain("verified original checkout")
    expect(readRun(w.home, legacy.id)?.sourceCheckout).toBeUndefined()
  } finally {
    f.api.dispose()
  }
})

test("a generation replaced during actual start recording cannot publish a launch or fail its successor", async () => {
  const f = await fixture("generation-race")
  const write = f.repo.ctx.fs.atomicWrite
  const successors: ReturnType<typeof nextGeneration>[] = []
  f.repo.ctx.fs.atomicWrite = async (path, text) => {
    await write(path, text)
    if (!path.endsWith("start.json")) return
    const run = startedRun(f.request.idempotencyKey)
    updateRun(w.home, run.id, run.generation, { status: "failed" })
    successors.push(
      nextGeneration(w.home, run.id, run.generation, {
        status: "validated",
        error: "successor witness",
      }),
    )
  }
  try {
    const response = await f.call(f.request)
    expect(response.status).toBe(409)
    expect(await response.text()).toContain("generation")
    const successor = successors[0]
    if (!successor) throw new Error("Controlled generation transition did not happen")
    expect(await f.repo.ctx.fs.exists(join(f.task.runtimeDir, "start.json"))).toBe(true)
    expect(await f.repo.ctx.fs.exists(join(runDir(w.home, successor.id), "launch.json"))).toBe(
      false,
    )
    expect(readRun(w.home, successor.id)).toEqual(successor)
  } finally {
    f.repo.ctx.fs.atomicWrite = write
    f.api.dispose()
  }
})

test("an approved exact planner can hand its lease to the server-verified worktree without being stopped", async () => {
  const f = await fixture("planning-handoff")
  const planner = createRun(w.home, {
    agent: "codex",
    cwd: f.repo.dir,
    purpose: { kind: "task", phase: "planning", task: `${f.repo.ref.id}~${f.task.slug}` },
    idempotencyKey: "original-planner",
  })
  await acquireRunLeases(f.repo.ctx, planner, {
    checkout: f.repo.dir,
    task: `${f.repo.ref.id}~${f.task.slug}`,
  })
  const before = readRun(w.home, planner.id)
  const restore = failAfterRecord(f.repo)
  try {
    const response = await f.call(f.request)
    expect(response.status).toBe(409)
    expect(await response.text()).toContain("Controlled failure after actual start record")
    const builder = startedRun(f.request.idempotencyKey)
    expect(builder.cwd).toBe(f.worktreePath)
    expect(builder.sourceCheckout).toBe(planner.cwd)
    expect(readRun(w.home, planner.id)).toEqual(before)
    const rows = JSON.parse(await f.repo.ctx.fs.readFile(join(w.home, "runs", "leases.json")))
    expect(rows.find((row: { run: string }) => row.run === builder.id).planningHandoff).toEqual({
      run: planner.id,
      generation: planner.generation,
      branchAcknowledged: false,
    })
  } finally {
    restore()
    f.api.dispose()
  }
})

test("a legacy exact saved request recovers source authority but a contradictory saved checkout refuses", async () => {
  const f = await fixture("legacy-saved")
  const run = createRun(w.home, {
    agent: "codex",
    cwd: f.repo.dir,
    purpose: f.request.purpose,
    idempotencyKey: f.request.idempotencyKey,
  })
  const requestFile = join(runDir(w.home, run.id), "start-request.json")
  await f.repo.ctx.fs.atomicWrite(requestFile, JSON.stringify(f.request))
  updateRun(w.home, run.id, run.generation, { status: "running", startPhase: "ready" })
  try {
    const response = await f.call(f.request)
    expect(response.status).toBe(200)
    expect(readRun(w.home, run.id)?.sourceCheckout).toBe(f.repo.dir)
    await f.repo.ctx.fs.atomicWrite(requestFile, JSON.stringify({ ...f.request, cwd: w.root }))
    const conflicting = await f.call(f.request)
    expect(conflicting.status).toBe(409)
    expect(await conflicting.text()).toContain("another original checkout")
    expect(await f.repo.ctx.fs.exists(join(runDir(w.home, run.id), "launch.json"))).toBe(false)
  } finally {
    f.api.dispose()
  }
})
