import { beforeAll, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ProcessIdentity, RunPurpose } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import {
  connectHost,
  createRun,
  identityState,
  listRuns,
  processIdentity,
  readHost,
  readRun,
  signalOwned,
  startHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

for (const association of ["task", "allocated-planner", "task-terminal"] as const) {
  test.concurrent(`HTTP deletion stops the ${association} process tree and releases a new branch`, async () => {
    const fixture = await tmpRepo()
    const home = fixture.env.QUALITYLAYER_HOME as string
    const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
    const binary = fakePtyAgent(fixture.root)
    fixture.env.QUALITYLAYER_CODEX_BIN = binary
    const server = await startCockpit(fixture)
    const hosts: ProcessIdentity[] = []
    const outside = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
      cwd: fixture.repo,
      env: { HOME: fixture.home, PATH: fixture.env.PATH },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    let child: ProcessIdentity | null = null
    try {
      const created = await fixture.run(["task", "start", "deletion lifecycle"])
      expect(created.code).toBe(0)
      const task = ((await server.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
        (row) => row.slug === created.json.task,
      )
      if (!task) throw new Error("Task fixture was not registered")
      const path = `/api/tasks/${encodeURIComponent(task.id)}`
      const purpose: RunPurpose =
        association === "task-terminal"
          ? { kind: "terminal", context: { kind: "task", task: task.id } }
          : association === "allocated-planner"
            ? { kind: "new-task", request: "Keep this planning session open" }
            : { kind: "task", task: task.id }
      const owned = createRun(home, {
        agent: "codex",
        cwd: fixture.repo,
        purpose,
        idempotencyKey: `delete-${association}`,
        ...(association === "allocated-planner" ? { task: task.id, allocatedTask: true } : {}),
      })
      await acquireRunLeases(ctx, owned, { checkout: fixture.repo, task: task.id, branch: true })
      const events = join(fixture.root, "delete-events.jsonl")
      const launch = (run: string, cwd: string, record?: string) =>
        writeLaunch(home, run, {
          argv: [binary, "--trusted"],
          cwd,
          env: {
            ...fixture.env,
            QUALITYLAYER_RUN: run,
            ...(record ? { QL_FAKE_EVENTS: record } : {}),
          },
          cols: 80,
          rows: 24,
          colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
        })
      launch(owned.id, fixture.repo, events)
      hosts.push(await startHost(home, owned.id, [BINARY, "agent-host", "--run", owned.id]))
      const ready = Date.now() + 45_000
      while (
        (!existsSync(events) || !readFileSync(events, "utf8").includes("synthetic-ready")) &&
        Date.now() < ready
      )
        await Bun.sleep(25)
      let connection: Awaited<ReturnType<typeof connectHost>> | undefined
      let startupError: unknown
      while (Date.now() < ready) {
        try {
          connection = await connectHost(home, owned.id, Math.min(250, ready - Date.now()))
          break
        } catch (cause) {
          startupError = cause
          const current = readRun(home, owned.id)
          if (current?.status === "failed") throw new Error(current.error || String(cause))
          await Bun.sleep(Math.min(25, Math.max(1, ready - Date.now())))
        }
      }
      if (!connection)
        throw new Error(`Task deletion fixture host did not become ready: ${String(startupError)}`)
      connection.send({ type: "input", data: new TextEncoder().encode("\r!children\r") })
      // The descendant creates its file and then writes its pid into it (a read between the two
      // sees an empty file, which failed once on Windows), and the host records the lead's
      // identity a moment after the agent is up: both are waited for.
      const childPid = () =>
        existsSync(`${events}.child`)
          ? Number.parseInt(readFileSync(`${events}.child`, "utf8"), 10)
          : Number.NaN
      const identitiesBy = Date.now() + 45_000
      while (!(childPid() > 0) && Date.now() < identitiesBy) await Bun.sleep(25)
      if (!(childPid() > 0))
        throw new Error(
          `The fixture agent never started its descendant; its events: ${
            existsSync(events) ? readFileSync(events, "utf8").slice(-600) : "none"
          }`,
        )
      child = processIdentity(childPid(), "descendant")
      connection.close()
      let lead = readRun(home, owned.id)?.lead
      while (!lead && Date.now() < identitiesBy) {
        await Bun.sleep(25)
        lead = readRun(home, owned.id)?.lead
      }
      if (!lead || !child)
        throw new Error(
          `Owned PTY process identities were not recorded (lead ${lead ? "known" : "missing"}, descendant ${child ? "known" : "missing"})`,
        )
      const otherDir = join(fixture.root, "unrelated-checkout")
      mkdirSync(otherDir)
      const unrelated = createRun(home, {
        agent: "codex",
        cwd: otherDir,
        purpose: { kind: "terminal" },
        idempotencyKey: "unrelated-session",
      })
      launch(unrelated.id, otherDir)
      hosts.push(await startHost(home, unrelated.id, [BINARY, "agent-host", "--run", unrelated.id]))
      const unarchived = await server.api(path, { method: "DELETE" })
      expect(unarchived.ok).toBe(false)
      expect(identityState(lead)).toBe("live")
      expect(
        (
          await server.api(`${path}/archive`, {
            method: "PUT",
            body: JSON.stringify({ archived: true }),
          })
        ).ok,
      ).toBe(true)
      // Archiving stops the task's managed process tree and releases its checkout lease (#277).
      expect(identityState(lead)).toBe("dead")
      expect(identityState(child)).toBe("dead")
      expect(identityState(hosts[0] as ProcessIdentity)).toBe("dead")
      expect(identityState(hosts[1] as ProcessIdentity)).toBe("live")
      const deleted = await server.api(path, { method: "DELETE" })
      expect({ status: deleted.status, body: await deleted.text() }).toMatchObject({
        status: 200,
      })
      expect(identityState(lead)).toBe("dead")
      expect(identityState(child)).toBe("dead")
      expect(identityState(hosts[0] as ProcessIdentity)).toBe("dead")
      expect(identityState(hosts[1] as ProcessIdentity)).toBe("live")
      expect(outside.exitCode).toBeNull()
      const cookie = (await server.api("/api/session", { method: "POST" })).headers
        .get("set-cookie")
        ?.split(";")[0]
      if (!cookie) throw new Error("Paired test session unavailable")
      const branch = `qa-after-delete-${association}`
      const started = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          agent: "codex",
          purpose: { kind: "new-task", request: "Plan after deleting an old session" },
          allocateTask: true,
          cwd: fixture.repo,
          works: "branch",
          branch,
          mode: "plain",
          settings: { windowMode: "open" },
          idempotencyKey: `new-branch-${association}`,
        }),
      })
      expect({ status: started.status, body: await started.text() }).toMatchObject({
        status: 200,
      })
      const currentBranch = Bun.spawnSync(["git", "branch", "--show-current"], {
        cwd: fixture.repo,
        env: fixture.env,
        stdout: "pipe",
      })
      expect(currentBranch.stdout.toString().trim()).toBe(branch)
    } finally {
      for (const run of listRuns(home)) {
        if (!readHost(home, run.id)) continue
        try {
          await controlRun(ctx, run, { action: "stop", generation: run.generation })
        } catch {
          /* The exact owned hosts below remain the cleanup fallback. */
        }
      }
      for (const host of hosts) if (identityState(host) === "live") signalOwned(host, "SIGTERM")
      if (child && identityState(child) === "live") signalOwned(child, "SIGKILL")
      outside.kill()
      await outside.exited
      await server.kill()
      fixture.cleanup()
    }
  })
}
