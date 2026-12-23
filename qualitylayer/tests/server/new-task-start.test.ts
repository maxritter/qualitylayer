import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { type ExtraPlanner, readPlanners } from "../../src/core/review/planners.ts"
import { readReviewStart } from "../../src/core/review/review-only-store.ts"
import { withManagedRunNext } from "../../src/core/run/bind.ts"
import type { RunPurpose } from "../../src/core/run/contracts.ts"
import { validateControl } from "../../src/core/run/control.ts"
import { cleanLaunchDiagnostic } from "../../src/core/run/launch-diagnostics.ts"
import {
  createRun,
  listRuns,
  processIdentity,
  readRun,
  runDir,
  updateRun,
} from "../../src/core/run/registry.ts"
import { allocatePlanningTask } from "../../src/core/run/start-task.ts"
import { listTasks, readmeFrontmatter, registerProject } from "../../src/core/task/store.ts"
import { parseRunStart, RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { admitted } from "../helpers/admission.ts"
import { world } from "../helpers/lastingWorld.ts"

function logNegativeLaunch(home: string, id: string | undefined) {
  if (id === undefined) return
  const run = readRun(home, id)
  console.info(
    "NEGATIVE_NATIVE_LAUNCH",
    JSON.stringify({
      id,
      generation: run?.generation ?? null,
      agent: run?.agent ?? null,
      status: run?.status ?? null,
      startPhase: run?.startPhase ?? null,
      nativeSession: run?.nativeSession ?? null,
      leadPid: run?.lead?.pid ?? null,
      hostPid: run?.host?.pid ?? null,
      launchFilePresent: existsSync(join(runDir(home, id), "launch.json")),
      launchDiagnostic: cleanLaunchDiagnostic(run?.launchDiagnostic),
    }),
  )
}

async function untilFailed(home: string, id: string) {
  const deadline = Date.now() + 20_000
  while (readRun(home, id)?.status !== "failed") {
    if (Date.now() >= deadline) throw new Error("Native launch failure was not recorded")
    await Bun.sleep(10)
  }
  return readRun(home, id)
}

test("native start and resume validate the same explicit answer choices", () => {
  for (const answers of ["app", "terminal"] as const) {
    expect(
      parseRunStart({
        agent: "codex",
        purpose: { kind: "new-task", request: "Plan it" },
        idempotencyKey: "mode",
        settings: { answers },
      }).settings?.answers,
    ).toBe(answers)
    expect(
      validateControl({ action: "resume", generation: 1, settings: { answers } }).settings?.answers,
    ).toBe(answers)
  }
  expect(() =>
    validateControl({ action: "resume", generation: 1, settings: { answers: "somewhere" } }),
  ).toThrow("Invalid run setting answers")
})

test("a Chat request allocates its Chat before native startup and keeps permission settings", async () => {
  const input = parseRunStart({
    agent: "codex",
    purpose: { kind: "new-task", request: "Explore export", type: "chat" },
    idempotencyKey: "chat-start",
    settings: { perm: "own", answers: "app" },
  })
  expect(input.purpose).toEqual({ kind: "new-task", request: "Explore export", type: "chat" })
  expect(input.settings).toMatchObject({ perm: "own", answers: "app" })
  const w = await world()
  try {
    const repo = await w.repo("chat-project")
    const run = createRun(w.home, {
      ...input,
      cwd: repo.dir,
      settings: {
        answers: "app",
        perm: "own",
        typeFrom: "keyPaired",
        onQuit: "keep",
        windowMode: "fold",
        ...input.settings,
      },
    })
    const task = await allocatePlanningTask(repo.ctx, run, repo.dir)
    expect(task).toMatchObject({ type: "chat", stage: "chat" })
    expect(readRun(w.home, run.id)?.task).toBe(`${task.repoId}~${task.slug}`)
    expect((await readmeFrontmatter(repo.ctx, task)).request ?? task.title).toBe("Explore export")
  } finally {
    await w.cleanup()
  }
})

test("a new-task start takes an optional task type and refuses any other value", () => {
  const start = (type: unknown) =>
    parseRunStart({
      agent: "codex",
      purpose: { kind: "new-task", request: "Plan it", ...(type === undefined ? {} : { type }) },
      idempotencyKey: "type",
    })
  expect(start(undefined).purpose).toEqual({ kind: "new-task", request: "Plan it" })
  expect(start("feature").purpose).toEqual({
    kind: "new-task",
    request: "Plan it",
    type: "feature",
  })
  expect(start("bugfix").purpose).toEqual({ kind: "new-task", request: "Plan it", type: "bugfix" })
  for (const bad of ["bug", "Feature", "", 3, null, true])
    expect(() => start(bad)).toThrow("The task type must be feature, bugfix, chat or review")
  // A review with nothing typed reviews the current branch.
  expect(
    parseRunStart({
      agent: "codex",
      purpose: { kind: "new-task", request: "", type: "review" },
      idempotencyKey: "review",
    }).purpose,
  ).toEqual({ kind: "new-task", request: "", type: "review" })
  expect(() =>
    parseRunStart({
      agent: "codex",
      purpose: { kind: "new-task", request: "", type: "feature" },
      idempotencyKey: "empty",
    }),
  ).toThrow()
  expect(() =>
    parseRunStart({
      agent: "codex",
      purpose: { kind: "task", task: "x", type: "bugfix" },
      idempotencyKey: "type",
    }),
  ).toThrow("Unknown run purpose field")
})

test("an App bugfix start records type bugfix in its task; no type records a feature", async () => {
  const w = await world()
  try {
    const repo = await w.repo("typed-project")
    const allocate = async (purpose: RunPurpose, key: string) => {
      const run = createRun(w.home, {
        agent: "codex",
        purpose,
        settings: {
          answers: "app",
          perm: "own",
          typeFrom: "keyPaired",
          onQuit: "keep",
          windowMode: "fold",
        },
        cwd: repo.dir,
        idempotencyKey: key,
      })
      return allocatePlanningTask(repo.ctx, run, repo.dir)
    }
    const bug = await allocate(
      { kind: "new-task", request: "Invoices show last month", type: "bugfix" },
      "typed-bug",
    )
    const plain = await allocate({ kind: "new-task", request: "Add CSV export" }, "typed-plain")
    expect((await readmeFrontmatter(repo.ctx, bug)).type).toBe("bugfix")
    expect((await readmeFrontmatter(repo.ctx, plain)).type).toBe("feature")
  } finally {
    await w.cleanup()
  }
})

test("an App review start reads the change first: its start is recorded and the task takes the branch's name", async () => {
  const w = await world()
  try {
    const repo = await w.repo("reviewed")
    await repo.git("switch", "-q", "-c", "feat/average")
    await repo.write({ "src/stats.js": "export const average = (v) => v.length\n" })
    await repo.commit("Add average()")
    const run = createRun(w.home, {
      agent: "claude-code",
      purpose: { kind: "new-task", request: "", type: "review" },
      settings: {
        answers: "app",
        perm: "own",
        typeFrom: "keyPaired",
        onQuit: "keep",
        windowMode: "fold",
      },
      cwd: repo.dir,
      idempotencyKey: "review-branch",
    })
    const task = await allocatePlanningTask(repo.ctx, run, repo.dir)
    // The agent's review verbs read this start; without it they refuse and the review cannot be saved.
    const start = await readReviewStart(repo.ctx, task)
    expect(start?.source).toEqual({ kind: "branch", branch: "feat/average", base: "main" })
    expect(start?.mine).toBe(true)
    const front = await readmeFrontmatter(repo.ctx, task)
    expect(front.type).toBe("review")
    expect(front.title).toBe("feat/average")
  } finally {
    await w.cleanup()
  }
})

test("App allocation uses the selected project, bounded title and one startup journal across retries", async () => {
  const w = await world()
  try {
    const selected = await w.repo("actual-project")
    const elsewhere = await w.repo("other-project")
    const request =
      "Make the user-facing task appear immediately in its actual project.\nPreserve this complete second line as the request."
    const run = createRun(w.home, {
      agent: "codex",
      purpose: { kind: "new-task", request },
      settings: {
        answers: "terminal",
        perm: "own",
        typeFrom: "keyPaired",
        onQuit: "keep",
        windowMode: "fold",
      },
      cwd: selected.dir,
      idempotencyKey: "allocation",
    })
    const first = await allocatePlanningTask(elsewhere.ctx, run, selected.dir)
    const retry = await allocatePlanningTask(elsewhere.ctx, run, selected.dir)
    expect(retry.slug).toBe(first.slug)
    expect(first.repoId).toBe(selected.ref.id)
    expect(first.title.length).toBeLessThanOrEqual(60)
    expect(first.title).not.toContain("\n")
    expect((await readmeFrontmatter(selected.ctx, first)).request).toBe(request)
    expect((await readmeFrontmatter(selected.ctx, first)).answers).toBe("terminal")
    expect(await listTasks(selected.ctx, selected.ref)).toHaveLength(1)
    expect(await listTasks(elsewhere.ctx, elsewhere.ref)).toHaveLength(0)
    expect(readRun(w.home, run.id)).toMatchObject({
      task: `${selected.ref.id}~${first.slug}`,
      taskRuntimeDir: first.runtimeDir,
    })
  } finally {
    await w.cleanup()
  }
})

test("an App start returns its real task before native discovery and retains it after failure and retry", async () => {
  const w = await world()
  let attemptedId: string | undefined
  try {
    const repo = await w.repo("app-start")
    await registerProject(repo.ctx, repo.ref)
    const env = repo.ctx.env
    repo.ctx.env = {
      ...env,
      get: (name) =>
        name === "QUALITYLAYER_CODEX_BIN"
          ? join(w.root, "missing-codex")
          : name === "SHELL"
            ? "/bin/sh"
            : env.get(name),
    }
    await writeConfig(repo.ctx, {
      agents: {
        codex: { command: join(w.root, "missing-codex") },
      },
    })
    const sessions = new Sessions(repo.ctx)
    const session = await sessions.start(true)
    const token = "app-start-fixture",
      port = 41973
    const api = new RunAttachments(admitted(repo.ctx), { token, port, sessions })
    const start = () =>
      api.route(
        new Request(`http://127.0.0.1:${port}/api/agent-runs`, {
          method: "POST",
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            cookie: `${sessionCookieName(token)}=${session}`,
          },
          body: JSON.stringify({
            agent: "codex",
            purpose: { kind: "new-task", request: "Short task.\nFull detail stays in Discuss." },
            allocateTask: true,
            settings: { answers: "terminal" },
            cwd: repo.dir,
            idempotencyKey: "early-allocation",
            works: "checkout",
          }),
        }),
      )
    const response = await start()
    expect(response.status).toBe(200)
    const first = await response.json()
    attemptedId = first.id
    expect(first).toMatchObject({
      status: "starting",
      startPhase: "task-created",
      allocatedTask: true,
      title: "Short task.",
      task: expect.stringContaining(`${repo.ref.id}~`),
    })
    const failed = await untilFailed(w.home, first.id)
    expect((await readConfig(repo.ctx)).planning.lastStart).toBeNull()
    expect(failed).toMatchObject({ task: first.task, startPhase: "task-created", status: "failed" })
    expect(failed?.launchDiagnostic?.phase).toBe("task-created")
    expect((await listTasks(repo.ctx, repo.ref))[0]?.answers).toBe("terminal")
    const retried = await start()
    expect(retried.status).toBe(200)
    expect(await retried.json()).toMatchObject({ id: first.id, task: first.task })
    await untilFailed(w.home, first.id)
    expect(await listTasks(repo.ctx, repo.ref)).toHaveLength(1)
    expect(listRuns(w.home)).toHaveLength(1)
    expect(await repo.ctx.fs.exists(join(runDir(w.home, first.id), "launch.json"))).toBe(false)
  } finally {
    logNegativeLaunch(w.home, attemptedId)
    await w.cleanup()
  }
})

test("a start's extra planners are checked as --planners checks them, for a feature's planning only", () => {
  const start = (extra: Record<string, unknown>, purpose: Record<string, unknown> = {}) =>
    parseRunStart({
      agent: "codex",
      purpose: { kind: "new-task", request: "Plan it", ...purpose },
      idempotencyKey: "planners",
      allocateTask: true,
      ...extra,
    })
  expect(
    start({ planners: [{ agent: "grok", model: "grok-4.7", effort: "medium" }] }).planners,
  ).toEqual([{ agent: "grok", model: "grok-4.7", effort: "medium" }])
  expect(start({ planners: [] }).planners).toBeUndefined()
  const grok: ExtraPlanner[] = [{ agent: "grok", model: "grok-4.7" }]
  expect(() => start({ planners: grok }, { type: "bugfix" })).toThrow(
    "Extra planners are for feature tasks, not a bug fix",
  )
  expect(() => start({ planners: grok }, { type: "chat" })).toThrow(
    "Extra planners are for feature tasks, not a Chat",
  )
  expect(() => start({ planners: [{ agent: "grok", model: "grok-4.7", effort: "max" }] })).toThrow(
    "Grok plans at low, medium, high or xhigh effort, not max",
  )
  expect(() => start({ planners: [{ agent: "codex", model: "gpt-6.1-sol" }] })).toThrow(
    "Codex is this task's own planner",
  )
  expect(() => start({ planners: grok, allocateTask: undefined })).toThrow(
    "Extra planners start with a native planning run",
  )
  expect(
    parseRunStart({
      agent: "codex",
      purpose: { kind: "task", task: "r~t", phase: "planning" },
      idempotencyKey: "planners-task",
      planners: grok,
    }).planners,
  ).toEqual(grok)
})

test.skipIf(process.platform === "win32")(
  "an App start keeps the extra planners with the task it allocates, and refuses one that cannot run here",
  async () => {
    const w = await world()
    let attemptedId: string | undefined
    try {
      const repo = await w.repo("planners-start")
      await registerProject(repo.ctx, repo.ref)
      const grokBin = join(w.root, "bin", "grok")
      await mkdir(dirname(grokBin), { recursive: true })
      await writeFile(grokBin, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
      await mkdir(join(w.root, "home", ".grok"), { recursive: true })
      const env = repo.ctx.env
      repo.ctx.env = {
        ...env,
        get: (name) =>
          name === "QUALITYLAYER_CODEX_BIN"
            ? join(w.root, "missing-codex")
            : name === "QUALITYLAYER_GROK_BIN"
              ? grokBin
              : name === "SHELL"
                ? "/bin/sh"
                : env.get(name),
      }
      await writeConfig(repo.ctx, {
        agents: {
          codex: { command: join(w.root, "missing-codex") },
          pi: { command: join(w.root, "missing-pi") },
        },
      })
      const sessions = new Sessions(repo.ctx)
      const session = await sessions.start(true)
      const token = "planners-fixture",
        port = 41974
      const api = new RunAttachments(admitted(repo.ctx), { token, port, sessions })
      const start = (key: string, planners: unknown) =>
        api.route(
          new Request(`http://127.0.0.1:${port}/api/agent-runs`, {
            method: "POST",
            headers: {
              host: `127.0.0.1:${port}`,
              origin: `http://127.0.0.1:${port}`,
              cookie: `${sessionCookieName(token)}=${session}`,
            },
            body: JSON.stringify({
              agent: "codex",
              purpose: { kind: "new-task", request: "Add CSV export" },
              allocateTask: true,
              planners,
              cwd: repo.dir,
              idempotencyKey: key,
              works: "checkout",
            }),
          }),
        )
      const refused = await start("planners-missing", [{ agent: "pi", model: "pi-2" }])
      expect(refused.status).toBe(409)
      expect(JSON.stringify(await refused.json())).toContain("Pi is not set up on this computer")
      expect(await listTasks(repo.ctx, repo.ref)).toHaveLength(0)

      const response = await start("planners-kept", [
        { agent: "grok", model: "grok-4.7", effort: "low" },
      ])
      expect(response.status).toBe(200)
      const first = await response.json()
      attemptedId = first.id
      expect(first).toMatchObject({ startPhase: "task-created", allocatedTask: true })
      await untilFailed(w.home, first.id)
      const [task] = await listTasks(repo.ctx, repo.ref)
      if (task === undefined) throw new Error("No task was allocated")
      expect(await readPlanners(repo.ctx, task)).toEqual([
        { agent: "grok", model: "grok-4.7", effort: "low" },
      ])
    } finally {
      logNegativeLaunch(w.home, attemptedId)
      await w.cleanup()
    }
  },
)

test("allocation is a native new-task start choice", () => {
  expect(() =>
    parseRunStart({
      agent: "other",
      purpose: { kind: "new-task", request: "x" },
      idempotencyKey: "invalid",
      allocateTask: true,
    }),
  ).toThrow("Task allocation")
  expect(() =>
    parseRunStart({
      agent: "codex",
      purpose: { kind: "task", task: "selected" },
      idempotencyKey: "invalid",
      allocateTask: true,
    }),
  ).toThrow("Task allocation")
})

test("an allocated native planner continues its task and cannot turn into the approved build", async () => {
  const w = await world()
  try {
    const repo = await w.repo("allocated-planner")
    const run = createRun(w.home, {
      agent: "codex",
      purpose: { kind: "new-task", request: "Plan safely" },
      cwd: repo.dir,
      idempotencyKey: "planning-guard",
      nativeSession: "allocated-session",
    })
    const task = await allocatePlanningTask(repo.ctx, run, repo.dir)
    const lead = processIdentity(process.pid, "descendant")
    if (!lead) throw new Error("Missing owned process identity")
    updateRun(w.home, run.id, run.generation, { allocatedTask: true, status: "running", lead })
    const env = repo.ctx.env
    const ctx = {
      ...repo.ctx,
      env: {
        ...env,
        get: (name: string) =>
          name === "QUALITYLAYER_RUN"
            ? run.id
            : name === "CODEX_THREAD_ID"
              ? "allocated-session"
              : env.get(name),
      },
    }
    let phase: string | undefined, build: boolean | undefined
    const continued = await withManagedRunNext(ctx, ["--task", task.slug], async (bound) => {
      phase = bound.managedRunPhase
      build = bound.managedBuildEntry
      expect(bound.env.get("QUALITYLAYER_TASK")).toBe(task.slug)
      return { ok: true as const, data: {} }
    })
    expect(continued.ok).toBe(true)
    expect(phase).toBe("planning")
    expect(build).toBe(false)
    const refused = await withManagedRunNext(
      ctx,
      ["--task", task.slug, "--implement"],
      async () => {
        throw new Error("Build must not enter planning run")
      },
    )
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain("for planning")
    const duplicate = await withManagedRunNext(ctx, ["start feature: Another task"], async () => {
      throw new Error("Must not create a second task")
    })
    expect(duplicate.ok).toBe(false)
    expect(await listTasks(repo.ctx, repo.ref)).toHaveLength(1)
  } finally {
    await w.cleanup()
  }
})

test("a start from a ticket link names one QualityLayer knows, and needs no words beside it", () => {
  const from = "https://acme.atlassian.net/browse/OPS-7"
  const purpose = { kind: "new-task", request: "", type: "bugfix", from } as const
  const parse = (value: object) =>
    parseRunStart({ agent: "codex", purpose: value, idempotencyKey: "linked" })
  expect(parse(purpose).purpose).toEqual(purpose)
  expect(() => parse({ ...purpose, from: "https://example.com/7" })).toThrow("ticket link")
  expect(() => parse({ ...purpose, type: "review" })).toThrow("ticket link")
})
