// `qualitylayer task takeover` and `qualitylayer task set type=bug` coverage.

import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { readNotes } from "../../src/core/cost/task-cost-notes.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { HostRecord, ProcessIdentity, RunRecord } from "../../src/core/run/contracts.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import {
  activeRun,
  createRun,
  identityState,
  processIdentity,
  readHost,
  readRun,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { writePrivate } from "../../src/core/run/registry-io.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { boundSlug, keyOf, sessionKey } from "../../src/core/task/binding.ts"
import {
  readBindingJson,
  workflowBindingOf,
  workflowBindingPath,
} from "../../src/core/task/binding-index.ts"
import { advance } from "../../src/core/task/machine.ts"
import { startTask } from "../../src/core/task/startup.ts"
import {
  createTask,
  loadTask,
  readEvents,
  readmeFrontmatter,
  readSession,
  registerProject,
  touchSession,
} from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { run as runCli } from "../../src/main.ts"
import { admitted } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const ROOT = resolve(import.meta.dir, "../..")
const MAIN_TS = join(ROOT, "src/main.ts")

const cleanupRepos: TmpRepo[] = []

afterEach(() => {
  for (const repo of cleanupRepos.splice(0)) repo.cleanup()
})

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for fixture condition")
    await Bun.sleep(25)
  }
}

function deadIdentity(knownBy: "host" | "lead"): ProcessIdentity {
  const self = processIdentity(process.pid, "host")
  if (!self) throw new Error("Owned process identity domain unavailable")
  return { ...self, knownBy, pid: 2_147_483_647, processStart: "gone", nativeStart: "gone" }
}

describe("qualitylayer task takeover", () => {
  test("Plan-stage takeover transfers binding, session.json, cost session, startup_owner, and logs task_taken_over", async () => {
    const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "planner-old" } })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)

    const started = await startTask(mem.ctx, repo.data, "Plan takeover test", {
      answers: "app",
    })
    if (!started.ok) throw new Error(started.error.message)
    const { task } = started.data

    const oldKey = sessionKey(mem.ctx.env)
    expect(oldKey).not.toBeNull()
    const readBound = async (ctx: typeof mem.ctx, key: string) =>
      workflowBindingOf(
        await readBindingJson(ctx, workflowBindingPath(ctx, { repoId: repo.data.id }, key)),
      )?.slug ?? null
    expect(await readBound(mem.ctx, oldKey as string)).toBe(task.slug)
    expect((await readmeFrontmatter(mem.ctx, task)).startup_owner).toBe(oldKey)

    const newCtx = {
      ...mem.ctx,
      env: {
        cwd: mem.ctx.env.cwd,
        get: (name: string) =>
          name === "CODEX_THREAD_ID"
            ? "codex-new-session"
            : name === "CLAUDE_CODE_SESSION_ID"
              ? undefined
              : mem.ctx.env.get(name),
      },
    }
    const newKey = sessionKey(newCtx.env)
    expect(newKey).not.toBeNull()
    expect(newKey).not.toBe(oldKey)

    const taken = await taskCmd(newCtx, ["takeover", task.slug])
    expect(taken.ok, JSON.stringify(taken)).toBe(true)
    if (!taken.ok) throw new Error(taken.error.message)

    expect(taken.data).toMatchObject({
      task: task.slug,
      stage: "plan",
      agent: "codex",
      previous_agent: "claude-code",
      then_do: `qualitylayer next --json --task ${task.slug}`,
    })
    expect(typeof (taken.data as { message: unknown }).message).toBe("string")

    // Old binding cleared; new session bound.
    expect(await readBound(newCtx, oldKey as string)).toBeNull()
    expect(await readBound(newCtx, newKey as string)).toBe(task.slug)

    // session.json reflects the new owner and busy state.
    const session = await readSession(newCtx, task)
    expect(session).toMatchObject({
      agent: "codex",
      phase: "plan",
      state: "busy",
    })

    // startup_owner in 01-plan.md updated to the new session key.
    expect((await readmeFrontmatter(newCtx, task)).startup_owner).toBe(newKey)

    // Cost session recorded for the new session.
    const costNotes = await readNotes(newCtx, task)
    expect(costNotes.some((n) => n.agent === "codex" && n.id === "codex-new-session")).toBe(true)

    // Event logged to events.ndjson.
    const events = await readEvents(newCtx, task)
    expect(events.at(-1)).toMatchObject({
      event: "task_taken_over",
      stage: "plan",
      agent: "codex",
      previous_agent: "claude-code",
    })
  })

  test("reaps a lingering stopped host automatically without needing --force", async () => {
    const fixture = await tmpRepo()
    cleanupRepos.push(fixture)
    const ownerCtx = realCtx({
      cwd: fixture.repo,
      env: { ...fixture.env, CLAUDE_CODE_SESSION_ID: "sess-old" },
    })
    const repo = await resolveRepo(ownerCtx)
    if (!repo.ok) throw new Error(repo.error.message)
    await registerProject(ownerCtx, repo.data)
    const started = await startTask(ownerCtx, repo.data, "Reap lingering host", { answers: "app" })
    if (!started.ok) throw new Error(started.error.message)
    const { task } = started.data
    const taskKey = `${task.repoId}~${task.slug}`

    const sleeper = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    try {
      const hostId = processIdentity(sleeper.pid, "host")
      expect(hostId).not.toBeNull()
      const runId = "run-lingering-takeover"
      const dir = join(ownerCtx.home, "runs", runId)
      mkdirSync(dir, { recursive: true })
      const deadLead = deadIdentity("lead")
      const run: RunRecord = {
        id: runId,
        generation: 1,
        agent: "claude-code",
        cwd: fixture.repo,
        purpose: { kind: "task", task: taskKey, phase: "planning" },
        task: taskKey,
        taskRuntimeDir: task.runtimeDir,
        nativeSession: "sess-old",
        idempotencyKey: "linger-takeover",
        status: "stopped",
        startPhase: "ready",
        startedAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:10.000Z",
        stoppedAt: "2026-12-10T00:00:10.000Z",
        host: hostId as ProcessIdentity,
        lead: deadLead,
        cleanup: {
          complete: true,
          remaining: [],
          unverified: [],
          errors: [],
          at: "2026-12-10T00:00:10.000Z",
        },
      }
      const host: HostRecord = {
        protocol: 1,
        run: runId,
        generation: 1,
        pid: sleeper.pid,
        processStart: (hostId as ProcessIdentity).processStart,
        pidDomain: (hostId as ProcessIdentity).pidDomain,
        socket: join(ownerCtx.home, "missing-takeover.sock"),
        tokenHash: "abc",
        ownerHash: "def",
        agent: "claude-code",
        cwd: fixture.repo,
        startedAt: "2026-12-10T00:00:00.000Z",
        stoppedAt: "2026-12-10T00:00:10.000Z",
        status: "stopped",
        exitCode: 0,
        lead: deadLead,
        descendants: [deadLead],
        cleanup: {
          complete: true,
          remaining: [],
          unverified: [],
          errors: [],
          at: "2026-12-10T00:00:10.000Z",
        },
      }
      writePrivate(join(dir, "run.json"), run)
      writeHost(ownerCtx.home, runId, host)

      const takerCtx = realCtx({
        cwd: fixture.repo,
        env: { ...fixture.env, CODEX_THREAD_ID: "sess-new" },
      })
      const taken = await taskCmd(takerCtx, ["takeover", "--task", task.slug])
      expect(taken.ok, JSON.stringify(taken)).toBe(true)
      if (!taken.ok) throw new Error(taken.error.message)

      expect(taken.data).toMatchObject({
        task: task.slug,
        stage: "plan",
        agent: "codex",
        previous_agent: "claude-code",
        stopped_runs: [runId],
        then_do: `qualitylayer next --json --task ${task.slug}`,
      })
      await sleeper.exited
      expect(identityState(hostId as ProcessIdentity)).toBe("dead")
      expect((await readmeFrontmatter(takerCtx, task)).startup_owner).toBe(keyOf("sess-new"))
    } finally {
      try {
        sleeper.kill()
      } catch {
        /* already reaped */
      }
    }
  })

  test("refuses a genuinely live other-session managed run without --force, and stops it with --force", async () => {
    const fixture = await tmpRepo()
    cleanupRepos.push(fixture)
    const ownerCtx = realCtx({
      cwd: fixture.repo,
      env: { ...fixture.env, CLAUDE_CODE_SESSION_ID: "live-old" },
    })
    const repo = await resolveRepo(ownerCtx)
    if (!repo.ok) throw new Error(repo.error.message)
    await registerProject(ownerCtx, repo.data)
    const started = await startTask(ownerCtx, repo.data, "Live managed run takeover", {
      answers: "app",
    })
    if (!started.ok) throw new Error(started.error.message)
    const { task } = started.data
    const taskKey = `${task.repoId}~${task.slug}`

    const managed = createRun(ownerCtx.home, {
      agent: "claude-code",
      cwd: fixture.repo,
      purpose: { kind: "task", task: taskKey, phase: "planning" },
      nativeSession: "live-old",
      idempotencyKey: "live-takeover-run",
    })
    updateRun(ownerCtx.home, managed.id, managed.generation, {
      task: taskKey,
      taskRuntimeDir: task.runtimeDir,
    })
    await acquireRunLeases(ownerCtx, managed, { checkout: fixture.repo, task: taskKey })
    writeLaunch(ownerCtx.home, managed.id, {
      argv: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
      cwd: fixture.repo,
      env: {
        HOME: fixture.home,
        PATH: process.env.PATH ?? "",
        QUALITYLAYER_RUN: managed.id,
      },
      cols: 80,
      rows: 24,
      colors: { fg: 0, bg: 0xffffff, cursor: 0 },
    })

    const hostProc = Bun.spawn(
      [process.execPath, "run", MAIN_TS, "agent-host", "--run", managed.id],
      {
        cwd: fixture.repo,
        env: { ...fixture.env, QUALITYLAYER_HOME: ownerCtx.home },
        stdout: "ignore",
        stderr: "pipe",
      },
    )
    try {
      await until(
        () =>
          readRun(ownerCtx.home, managed.id)?.status === "running" &&
          Boolean(readHost(ownerCtx.home, managed.id)?.lead),
      )

      const takerCtx = realCtx({
        cwd: fixture.repo,
        env: { ...fixture.env, CODEX_THREAD_ID: "live-new" },
      })

      // Without --force: refuses clearly naming the live run and --force move.
      const refused = await taskCmd(takerCtx, ["takeover", task.slug])
      expect(refused.ok).toBe(false)
      if (refused.ok) throw new Error("expected refusal without --force")
      expect(refused.error.code).toBe("held")
      expect(refused.error.message).toContain(managed.id)
      expect(refused.error.message).toContain("--force")
      // Ownership was NOT changed on refusal.
      expect((await readmeFrontmatter(takerCtx, task)).startup_owner).toBe(keyOf("live-old"))
      expect(boundSlug(takerCtx, repo.data.id, keyOf("live-old"))).toBe(task.slug)
      expect(boundSlug(takerCtx, repo.data.id, keyOf("live-new"))).toBeNull()

      // With --force: stops the live managed run via stopTaskRuns and takes over cleanly.
      const forced = await taskCmd(takerCtx, ["takeover", task.slug, "--force"])
      expect(forced.ok, JSON.stringify(forced)).toBe(true)
      if (!forced.ok) throw new Error(forced.error.message)
      expect(forced.data).toMatchObject({
        task: task.slug,
        stage: "plan",
        agent: "codex",
        previous_agent: "claude-code",
        stopped_runs: [managed.id],
        then_do: `qualitylayer next --json --task ${task.slug}`,
      })
      await hostProc.exited
      const latestRun = readRun(ownerCtx.home, managed.id)
      expect(latestRun?.status).toBe("stopped")
      expect(latestRun ? activeRun(ownerCtx.home, latestRun) : false).toBe(false)
      expect((await readmeFrontmatter(takerCtx, task)).startup_owner).toBe(keyOf("live-new"))
      expect(boundSlug(takerCtx, repo.data.id, keyOf("live-new"))).toBe(task.slug)
    } finally {
      if (hostProc.exitCode === null) hostProc.kill("SIGKILL")
      await hostProc.exited
    }
  })

  test("refuses archived and terminal (shipped/abandoned) tasks cleanly", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "taker-refuse" } })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)

    const archivedTask = await createTask(mem.ctx, repo.data, "Archived task")
    await setArchived(mem.ctx, archivedTask, true)
    const archivedRes = await taskCmd(mem.ctx, ["takeover", archivedTask.slug])
    expect(archivedRes.ok).toBe(false)
    if (!archivedRes.ok) {
      expect(archivedRes.error.code).toBe("bad_args")
      expect(archivedRes.error.message).toContain("archived")
      expect(archivedRes.error.message).toContain(`qualitylayer task restore ${archivedTask.slug}`)
    }

    const abandonedTask = await createTask(mem.ctx, repo.data, "Abandoned task")
    const ab = await advance(mem.ctx, abandonedTask, "user_abandoned")
    expect(ab.ok).toBe(true)
    const abandonedRes = await taskCmd(mem.ctx, ["takeover", abandonedTask.slug])
    expect(abandonedRes.ok).toBe(false)
    if (!abandonedRes.ok) {
      expect(abandonedRes.error.code).toBe("bad_args")
      expect(abandonedRes.error.message).toContain("abandoned")
    }
  })

  test("resolves a single open task automatically and refuses when multiple open tasks exist without a name", async () => {
    const mem = memCtx({ env: { CODEX_THREAD_ID: "auto-resolve" } })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)

    const first = await createTask(mem.ctx, repo.data, "First open task")
    await touchSession(mem.ctx, first, "claude-code", "waiting", { bind: false })

    const single = await taskCmd(mem.ctx, ["takeover"])
    expect(single.ok, JSON.stringify(single)).toBe(true)
    if (single.ok) expect(single.data).toMatchObject({ task: first.slug, agent: "codex" })

    const second = await createTask(mem.ctx, repo.data, "Second open task")
    const ambiguous = await taskCmd(mem.ctx, ["takeover"])
    expect(ambiguous.ok).toBe(false)
    if (!ambiguous.ok) {
      expect(ambiguous.error.code).toBe("bad_args")
      expect(ambiguous.error.message).toContain(first.slug)
      expect(ambiguous.error.message).toContain(second.slug)
    }

    // Disagreements between positional and --task are refused.
    const conflict = await taskCmd(mem.ctx, ["takeover", first.slug, "--task", second.slug])
    expect(conflict.ok).toBe(false)
  })

  test("task --help advertises task takeover and task set type=feature|bug|bugfix", async () => {
    const printed: string[] = []
    const orig = console.log
    console.log = (...parts: unknown[]) => printed.push(parts.join(" "))
    try {
      const code = await runCli(["task", "--help"], admitted(memCtx().ctx))
      expect(code).toBe(0)
      const output = printed.join("\n")
      expect(output).toContain("qualitylayer task takeover [<task>] [--force]")
      expect(output).toContain("type=feature|bug|bugfix")
    } finally {
      console.log = orig
    }
  })
})

describe("qualitylayer task set type=bug", () => {
  test("accepts type=bug and normalizes it to bugfix alongside type=bugfix and type=feature", async () => {
    const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "set-type-bug" } })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(mem.ctx, repo.data, "Normalize bug alias")

    const asBug = await taskCmd(mem.ctx, ["set", "type=bug", "--task", task.slug])
    expect(asBug.ok, JSON.stringify(asBug)).toBe(true)
    if (asBug.ok) expect(asBug.data).toMatchObject({ task: task.slug, type: "bugfix" })
    expect((await loadTask(mem.ctx, repo.data, task.slug))?.type).toBe("bugfix")

    const asFeature = await taskCmd(mem.ctx, ["set", "type=feature", "--task", task.slug])
    expect(asFeature.ok, JSON.stringify(asFeature)).toBe(true)
    expect((await loadTask(mem.ctx, repo.data, task.slug))?.type).toBe("feature")

    const asBugfix = await taskCmd(mem.ctx, ["set", "type=bugfix", "--task", task.slug])
    expect(asBugfix.ok, JSON.stringify(asBugfix)).toBe(true)
    expect((await loadTask(mem.ctx, repo.data, task.slug))?.type).toBe("bugfix")

    const badType = await taskCmd(mem.ctx, ["set", "type=chore", "--task", task.slug])
    expect(badType.ok).toBe(false)
    if (!badType.ok) {
      expect(badType.error.code).toBe("bad_args")
      expect(badType.error.message).toContain("type=feature|bug|bugfix")
    }
  })
})
