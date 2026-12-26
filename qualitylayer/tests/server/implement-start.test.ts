// The start the person copies on the Implement page is recorded on the task through the App's
// route: its subagents' model and effort stay with the task. The build session then builds the
// slices itself; QualityLayer hands out no slice helper.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { implementLogPath } from "../../src/core/docs/build-log.ts"
import { readGate, settle } from "../../src/core/gate/gate.ts"
import { saveDecision } from "../../src/core/gate/gate-record.ts"
import { readStart } from "../../src/core/handoff/start.ts"
import { listRuns } from "../../src/core/run/registry.ts"
import { readEvents, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { locate } from "../../src/server/api.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { reachBuild } from "../cli/build-session.ts"
import { admitted } from "../helpers/admission.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41996
const BASE = `http://127.0.0.1:${PORT}`

type World = {
  repo: TmpRepo
  slug: string
  id: string
  call: (path: string, init?: RequestInit) => Promise<Response>
}

/** A task whose Plan is approved and whose three-slice cards are written: it waits for its build. */
async function world(): Promise<World> {
  const repo = await tmpRepo()
  const trace = {
    taskSlug: (
      await reachBuild(repo, "add a --version flag to the cli", {
        cards: cardsOfSlices([{}, {}, {}]),
      })
    ).slug,
  }
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(`${BASE}${path}`, {
        ...init,
        headers: {
          host: `127.0.0.1:${PORT}`,
          origin: BASE,
          "x-qualitylayer-token": TOKEN,
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        },
      }),
    )
  const listed = (await (await call("/api/tasks")).json()) as { tasks: { id: string }[] }
  return {
    repo,
    slug: trace.taskSlug,
    call,
    id: encodeURIComponent(listed.tasks[0]?.id ?? ""),
  }
}

const post = (w: World, body: unknown) =>
  w.call(`/api/tasks/${w.id}/start`, { method: "POST", body: JSON.stringify(body) })

/** The helpers the build's first reply (`build start`) hands out. */
async function firstHelpers(w: World): Promise<{ role: string; effort: string; model?: string }[]> {
  // The build runs in Claude Code, whose helpers have a model table.
  const reply = (
    await w.repo.run(["build", "start", "--task", w.slug], { env: { CLAUDECODE: "1" } })
  ).json
  expect(reply.ok, JSON.stringify(reply).slice(0, 600)).toBe(true)
  return (reply.helpers ?? (reply.helper !== undefined ? [reply.helper] : [])) as {
    role: string
    effort: string
    model?: string
  }[]
}

beforeAll(async () => {
  await ensureBuilt()
}, 120_000)

describe("the start the person copied", () => {
  let w: World
  beforeAll(async () => {
    w = await world()
  }, 120_000)
  afterAll(() => w.repo.cleanup())

  test("the start counts the slices of the cards already written", async () => {
    const detail = (await (await w.call(`/api/tasks/${w.id}`)).json()) as {
      task: { implementStart: { slices?: number } | null }
    }
    expect(detail.task.implementStart?.slices).toBe(3)
  })

  test("the start says how the build runs and makes no time forecast", async () => {
    const start = (
      (await (await w.call(`/api/tasks/${w.id}`)).json()) as {
        task: { implementStart: { flowLine: string; forecast?: string } | null }
      }
    ).task.implementStart
    expect(start?.flowLine).toContain("built in this session")
    expect(start?.forecast).toBeUndefined()
  })

  test("a choice the route cannot take is refused and records nothing", async () => {
    const refused = await post(w, { agent: "claude-code", orchestrator: "opus", effort: "max" })
    expect(refused.ok).toBe(false)
    expect(((await refused.json()) as { ok: boolean }).ok).toBe(false)
  })

  test("recorded, the start keeps its subagents' model and effort, and the build session builds the slices itself", async () => {
    // Settings says Sonnet 5.6 for subagents; this build picked Opus 5.6 on Implement Start.
    const recorded = await post(w, {
      agent: "claude-code",
      orchestrator: "fable",
      workers: "opus",
      effort: "xhigh",
      goal: true,
      where: "here",
    })
    const body = (await recorded.json()) as {
      ok: boolean
      start: { effort: string; workers: string; where: string }
    }
    expect(body.ok).toBe(true)
    expect(body.start).toMatchObject({ effort: "xhigh", workers: "opus", where: "here" })
    const found = await locate(
      realCtx({ env: w.repo.env, cwd: w.repo.repo }),
      decodeURIComponent(w.id),
    )
    if (!found.ok) throw new Error(found.error.message)
    expect(
      await readStart(realCtx({ env: w.repo.env, cwd: w.repo.repo }), found.data.task),
    ).toMatchObject({ effort: "xhigh", workers: "opus" })
    // QualityLayer hands out no slice helper: the build session builds the cards itself.
    expect((await firstHelpers(w)).filter((helper) => helper.role === "slice")).toEqual([])
  })
})

describe("a build started without the App", () => {
  let w: World
  beforeAll(async () => {
    w = await world()
  }, 120_000)
  afterAll(() => w.repo.cleanup())

  test("hands out no slice helper either: the build session builds the cards itself", async () => {
    expect((await firstHelpers(w)).filter((helper) => helper.role === "slice")).toEqual([])
  })
})

describe("a copied start after approving the Plan in the App", () => {
  let repo: TmpRepo
  let ctx: Ctx
  let id: string
  let otherId: string
  let task: Task
  let baseline: string
  let handle: ReturnType<typeof signedIn>
  const choice = {
    agent: "claude-code",
    orchestrator: "opus",
    workers: "sonnet",
    effort: "high",
    where: "new",
  }
  const call = (path: string, body: unknown, authenticated = true) =>
    handle(
      new Request(`${BASE}${path}`, {
        method: "POST",
        headers: {
          host: `127.0.0.1:${PORT}`,
          origin: BASE,
          "content-type": "application/json",
          ...(authenticated ? { "x-qualitylayer-token": TOKEN } : {}),
        },
        body: JSON.stringify(body),
      }),
    )
  const post = (body: unknown = choice, authenticated = true, target = id) =>
    call(`/api/tasks/${encodeURIComponent(target)}/start`, body, authenticated)
  const currentTask = async (target = id) => {
    const found = await locate(ctx, target)
    if (!found.ok) throw new Error(found.error.message)
    return found.data.task
  }
  const approve = async (decision = "approved") => {
    const gate = await readGate(ctx, task)
    const response = await call(`/api/tasks/${encodeURIComponent(id)}/gate`, {
      decision,
      gateId: gate?.id,
    })
    expect(response.status, await response.clone().text()).toBe(200)
    expect((await currentTask()).stage).toBe(decision === "approved" ? "implement" : "plan")
  }
  const snapshot = (target: Task) => {
    const files: Record<string, string> = {}
    const walk = (root: string, path = "") => {
      for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
        const name = join(path, entry.name)
        if (entry.isDirectory()) walk(root, name)
        else if (entry.isFile())
          files[`${root === target.dir ? "documents" : "runtime"}/${name}`] = createHash("sha256")
            .update(readFileSync(join(root, name)))
            .digest("hex")
        else throw new Error("Unexpected link in owned task fixture")
      }
    }
    walk(target.dir)
    walk(target.runtimeDir)
    return files
  }
  const refused = async (body: unknown = choice, authenticated = true, target = id) => {
    const before = await currentTask(target)
    const files = snapshot(before)
    const runs = listRuns(ctx.home)
    const response = await post(body, authenticated, target)
    expect(response.status).toBe(authenticated ? 400 : 401)
    if (authenticated) expect(((await response.json()) as { ok: boolean }).ok).toBe(false)
    else expect(await response.text()).toBe("missing or wrong token")
    expect((await currentTask(target)).stage).toBe(before.stage)
    expect(snapshot(before)).toEqual(files)
    expect(await readStart(ctx, before)).toBeNull()
    expect(listRuns(ctx.home)).toEqual(runs)
  }
  const gateFixture = async (patch: Record<string, unknown> | null) => {
    const path = join(task.runtimeDir, "gate.json")
    if (patch === null) rmSync(path)
    else writeFileSync(path, JSON.stringify({ ...(await readGate(ctx, task)), ...patch }))
  }

  beforeAll(async () => {
    repo = await tmpRepo()
    const planned = await runAgent(repo, "copy an approved build request", { gate: leaveAtPlan })
    const other = await repo.run(["task", "start", "another task still at its Plan"])
    expect(other.json.ok).toBe(true)
    ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const { resolveRepo } = await import("../../src/core/paths.ts")
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error(project.error.message)
    id = `${project.data.id}~${planned.taskSlug}`
    otherId = `${project.data.id}~${String(other.json.task)}`
    expect((await currentTask()).stage).toBe("plan")
    expect((await currentTask(otherId)).stage).toBe("plan")
    baseline = join(repo.root, "start-baseline")
    mkdirSync(baseline)
    cpSync(repo.repo, join(baseline, "repo"), { recursive: true })
    cpSync(repo.home, join(baseline, "home"), { recursive: true })
  }, 120_000)
  beforeEach(async () => {
    for (const [target, name] of [
      [repo.repo, "repo"],
      [repo.home, "home"],
    ]) {
      if (!target || !name) throw new Error("Missing owned snapshot destination")
      rmSync(target, { recursive: true, force: true })
      cpSync(join(baseline, name), target, { recursive: true })
    }
    ctx = realCtx({ env: repo.env, cwd: repo.repo })
    handle = signedIn(createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()), TOKEN)
    task = await currentTask()
  })
  afterAll(() => repo?.cleanup())

  test("an approved Plan still offers its build start before any session takes the build", async () => {
    await approve()
    const gate = await readGate(ctx, task)
    if (!gate) throw new Error("Missing approved fixture gate")
    expect((await settle(ctx, task, gate)).ok).toBe(true)
    const current = await currentTask()
    expect(current.stage).toBe("implement")
    expect(await ctx.fs.exists(implementLogPath(current))).toBe(false)
    const response = await handle(
      new Request(`${BASE}/api/tasks/${encodeURIComponent(id)}`, {
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
    expect(response.status).toBe(200)
    const detail = (await response.json()) as { task: { action: string | null } }
    expect(detail.task.action).toBe("implement")
  })

  test("a current approved Plan settles once, records the external choice and creates no managed run", async () => {
    await approve()
    expect(await readGate(ctx, task)).toMatchObject({ decision: "approved" })
    const runs = listRuns(ctx.home)
    const response = await post()
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, start: choice })
    const next = await currentTask()
    expect(next.stage).toBe("implement")
    expect(await readStart(ctx, next)).toMatchObject(choice)
    expect(await readGate(ctx, next)).toMatchObject({ decision: "approved", settled: true })
    expect(listRuns(ctx.home)).toEqual(runs)
    const settled = (await readEvents(ctx, next)).filter((event) => event.event === "gate_settled")
    expect(settled).toHaveLength(1)
    const again = await post()
    expect(again.status).toBe(200)
    expect((await currentTask()).stage).toBe("implement")
    expect((await readEvents(ctx, next)).filter((event) => event.event === "gate_settled")).toEqual(
      settled,
    )
    expect(listRuns(ctx.home)).toEqual(runs)
  })
  test("pending and rejected Plan choices do not settle or write a start", async () => {
    await refused()
    await approve("changes")
    await refused()
  })
  test("invalid launch input cannot settle an otherwise approved Plan", async () => {
    await approve()
    await refused({ ...choice, effort: "ultra" })
    // Claude Code lists "max"; Codex does not, so the same level is refused for it.
    await refused({
      ...choice,
      agent: "codex",
      orchestrator: "gpt-6.1-sol",
      workers: "gpt-6.1-sol",
      effort: "max",
    })
    await refused(null)
  })
  test("unauthenticated requests cannot settle an approved Plan", async () => {
    await approve()
    await refused(choice, false)
  })
  test("changed Plan content invalidates an unsettled approved gate without writes", async () => {
    const gate = await readGate(ctx, task)
    expect(
      (await saveDecision(ctx, task, "approved", { gateId: gate?.id, by: "cockpit" })).ok,
    ).toBe(true)
    const path = join(task.dir, "01-plan.md")
    writeFileSync(
      path,
      `${readFileSync(path, "utf8")}\nThe proposed implementation changed after approval.\n`,
    )
    await refused()
  })
  test("wrong targets, missing approval basis and missing gates refuse without settlement", async () => {
    const initial = await readGate(ctx, task)
    expect(
      (await saveDecision(ctx, task, "approved", { gateId: initial?.id, by: "cockpit" })).ok,
    ).toBe(true)
    const gate = await readGate(ctx, task)
    await gateFixture({ target: "final" })
    await refused()
    await gateFixture({ ...gate, settled: true })
    await refused()
    await gateFixture({ ...gate, settled: false, revision: null })
    await refused()
    await gateFixture({ ...gate, revision: undefined })
    await refused()
    await gateFixture(null)
    await refused()
  })
  test("a task at its Plan cannot record a build choice", async () => {
    await refused(choice, true, otherId)
  })

  describe("Build in that session", () => {
    const buildHere = (body: unknown) =>
      call(`/api/tasks/${encodeURIComponent(id)}/build-here`, body)

    test("the route is on disk, bound to the gate and the planner's session, before the approval is", async () => {
      await gateFixture({ session: "planner-session-1" })
      const gate = await readGate(ctx, task)
      if (!gate?.id) throw new Error("Missing open fixture gate")
      const gatePath = join(task.runtimeDir, "gate.json")
      const startPath = join(task.runtimeDir, "start.json")
      let approvals = 0
      const watched: Ctx = {
        ...ctx,
        fs: {
          ...ctx.fs,
          atomicWrite: async (path, content) => {
            if (path === gatePath && JSON.parse(String(content)).decision === "approved") {
              approvals++
              // The waiter polling gate.json can settle the moment this lands: its route exists.
              const route = JSON.parse(readFileSync(startPath, "utf8"))
              expect(route).toMatchObject({ where: "here", gate: gate.id })
            }
            return ctx.fs.atomicWrite(path, content)
          },
        },
      }
      const { postBuildHere } = await import("../../src/server/api.ts")
      const result = await postBuildHere(watched, id, { gateId: gate.id, agent: "claude-code" })
      expect(result.ok, JSON.stringify(result)).toBe(true)
      expect(approvals).toBeGreaterThanOrEqual(1)
      const { keyOf } = await import("../../src/core/task/binding.ts")
      expect(await readStart(ctx, task)).toMatchObject({
        agent: "claude-code",
        where: "here",
        session: keyOf("planner-session-1"),
        gate: gate.id,
      })
      expect(await readGate(ctx, task)).toMatchObject({ decision: "approved" })
    })

    test("a route from an earlier gate starts nothing; Compact first ends the turn with its advice", async () => {
      await gateFixture({ session: "planner-session-1" })
      const gate = await readGate(ctx, task)
      expect(
        (await buildHere({ gateId: gate?.id, agent: "claude-code", compact: true })).status,
      ).toBe(200)
      const approved = await readGate(ctx, task)
      if (!approved) throw new Error("Missing approved gate")
      const settled = await settle(ctx, task, approved)
      if (!settled.ok) throw new Error(settled.error.message)
      // The planning session hears the approval through its wait (`wait --for approval`).
      const { afterDecision } = await import("../../src/core/next.ts")
      const mine: Ctx = {
        ...ctx,
        env: {
          ...ctx.env,
          get: (name: string) =>
            name === "CLAUDE_CODE_SESSION_ID" ? "planner-session-1" : ctx.env.get(name),
        },
      }
      const compact = await afterDecision(mine, await currentTask(), settled.data)
      expect(compact.stop).toBeUndefined()
      expect(compact.next).toBe(`qualitylayer build start --task ${task.slug}`)
      expect(String(compact.message)).toContain("Starting implementation now.")
      // Approved, not started yet: the page reads the route, so it says who builds next (26a).
      const { taskDetail } = await import("../../src/server/api.ts")
      const detail = await taskDetail(ctx, id, {})
      if (!detail.ok) throw new Error(detail.error.message)
      expect(detail.data.action).toBe("implement")
      expect(detail.data.start).toMatchObject({
        where: "here",
        agent: "claude-code",
        compact: true,
        route: true,
      })
      // The task list's row says the same as the header.
      const { taskSummary } = await import("../../src/server/api.ts")
      const { shellStatus } = await import("../../src/core/interaction-shell/status.ts")
      const listed = await taskSummary(ctx, id)
      if (!listed.ok) throw new Error(listed.error.message)
      expect(listed.data.start).toMatchObject({ where: "here", compact: true, route: true })
      expect(shellStatus(listed.data).doing).toContain("· building in Claude Code")
      const path = join(task.runtimeDir, "start.json")
      writeFileSync(
        path,
        JSON.stringify({
          ...JSON.parse(readFileSync(path, "utf8")),
          compact: false,
          gate: "earlier-gate",
        }),
      )
      const stale = await afterDecision(mine, await currentTask(), settled.data)
      expect(stale.stop).toBe("implement")
      expect(String(stale.message)).toContain("Build here now:")
    })

    test("Compact first records compact: true", async () => {
      await gateFixture({ session: "planner-session-1" })
      const gate = await readGate(ctx, task)
      const response = await buildHere({ gateId: gate?.id, agent: "claude-code", compact: true })
      expect(response.status, await response.clone().text()).toBe(200)
      expect(await readStart(ctx, task)).toMatchObject({ compact: true })
    })

    test("a planner with no session, another gate or a decided gate is refused and nothing is written", async () => {
      const gate = await readGate(ctx, task)
      await gateFixture({ session: null })
      expect((await buildHere({ gateId: gate?.id })).status).toBe(400)
      await gateFixture({ session: "planner-session-1" })
      expect((await buildHere({ gateId: "another-gate" })).status).toBe(400)
      await approve()
      expect((await buildHere({ gateId: gate?.id })).status).toBe(400)
      expect(await readStart(ctx, task)).toBeNull()
    })

    test("without the gate id the click is refused and nothing is written", async () => {
      await gateFixture({ session: "planner-session-1" })
      expect((await buildHere({ agent: "claude-code" })).status).toBe(400)
      expect(await readStart(ctx, task)).toBeNull()
    })

    test("an approval that does not land takes its route away again", async () => {
      await gateFixture({ session: "planner-session-1" })
      const gate = await readGate(ctx, task)
      if (!gate?.id) throw new Error("Missing open fixture gate")
      const gatePath = join(task.runtimeDir, "gate.json")
      // The approval write fails after the route is on disk (a refused or interrupted approval).
      const refusing: Ctx = {
        ...ctx,
        fs: {
          ...ctx.fs,
          atomicWrite: async (path, content) => {
            if (path === gatePath && JSON.parse(String(content)).decision === "approved")
              throw new Error("approval refused")
            return ctx.fs.atomicWrite(path, content)
          },
        },
      }
      const { postBuildHere } = await import("../../src/server/api.ts")
      const result = await postBuildHere(refusing, id, {
        gateId: gate.id,
        agent: "claude-code",
      }).catch((cause: unknown) => ({ ok: false, cause }))
      expect(result.ok).toBe(false)
      expect(await readGate(ctx, task)).toMatchObject({ decision: "pending" })
      expect(await readStart(ctx, task)).toBeNull()
    })

    test("a second click whose approval is refused because the first landed keeps the first click's route", async () => {
      await gateFixture({ session: "planner-session-1" })
      const gate = await readGate(ctx, task)
      if (!gate?.id) throw new Error("Missing open fixture gate")
      const { postBuildHere } = await import("../../src/server/api.ts")
      const startPath = join(task.runtimeDir, "start.json")
      // The second click passed the open-gate check; while it writes its route, the first click
      // lands whole, so the second click's own approval is refused.
      let first: Promise<unknown> | null = null
      const second: Ctx = {
        ...ctx,
        fs: {
          ...ctx.fs,
          atomicWrite: async (path, content) => {
            if (path === startPath && first === null) {
              first = postBuildHere(ctx, id, { gateId: gate.id, agent: "claude-code" })
              await first
            }
            return ctx.fs.atomicWrite(path, content)
          },
        },
      }
      await postBuildHere(second, id, {
        gateId: gate.id,
        agent: "claude-code",
      }).catch((cause: unknown) => ({ ok: false, cause }))
      expect(first).not.toBeNull()
      expect(await readGate(ctx, task)).toMatchObject({ decision: "approved" })
      // The person did choose that session: the waiting planner must still find its route.
      expect(await readStart(ctx, task)).toMatchObject({ where: "here", gate: gate.id })
    })

    test("the plain start call cannot name a planner's session", async () => {
      await approve()
      const response = await call(`/api/tasks/${encodeURIComponent(id)}/start`, {
        ...choice,
        where: "here",
        session: "planner-session-1",
        gate: "some-gate",
      })
      expect(response.status).toBe(400)
      expect(await readStart(ctx, task)).toBeNull()
    })
  })
})
