// Putting a task away from the Cockpit: archive, restore, and delete from the
// archive, which removes the plan and its state for good.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession, boundSlug, keyOf } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import { createTask } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { admitted } from "../helpers/admission.ts"
import { leaveAtPlan, runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`

let repo: TmpRepo
let ctx: Ctx
let handle: (request: Request) => Promise<Response>
let taskId = ""
let slug = ""

async function data(path: string, init: RequestInit = {}) {
  const headers = { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN }
  const response = await handle(new Request(`${BASE}${path}`, { ...init, headers }))
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const listed = async () =>
  (await data("/api/tasks")).body.tasks as {
    id: string
    slug: string
    archived: boolean
    archivedAt?: number
  }[]

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  repo.env.QUALITYLAYER_SESSION = "archive-owner"
  const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
  slug = left.taskSlug
  ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub())
  taskId = encodeURIComponent((await listed())[0]?.id ?? "")
}, 120_000)

afterAll(() => repo.cleanup())

describe("archive and delete", () => {
  test("a live task cannot be deleted; archiving hides it from `next`, restoring brings it back", async () => {
    const refused = await data(`/api/tasks/${taskId}`, { method: "DELETE" })
    expect(refused.body.ok).toBe(false)
    expect(String((refused.body.error as { message: string }).message)).toContain(
      "archive it first",
    )

    expect(
      (
        await data(`/api/tasks/${taskId}/archive`, {
          method: "PUT",
          body: JSON.stringify({ archived: true }),
        })
      ).body.ok,
    ).toBe(true)
    expect((await listed())[0]?.archived).toBe(true)
    expect((await listed())[0]?.archivedAt).toBeGreaterThan(0)
    const project = await resolveRepo(ctx)
    expect(project.ok).toBe(true)
    if (!project.ok) throw new Error(project.error.message)
    expect(boundSlug(ctx, project.data.id, keyOf("archive-owner"))).toBeNull()
    expect((await repo.run(["status", "--session", "archive-owner"])).json.task).toBeNull()
    // `next` no longer picks the archived task up: it asks what to work on.
    const next = await repo.run(["next"])
    expect(next.json.task).not.toBe(slug)

    await data(`/api/tasks/${taskId}/archive`, {
      method: "PUT",
      body: JSON.stringify({ archived: false }),
    })
    expect((await listed())[0]?.archived).toBe(false)
    expect((await repo.run(["status", "--session", "archive-owner"])).json.task).toBeNull()
    expect((await repo.run(["status", "--session", "fresh-session"])).json.task).toBeNull()
    // `next` only reads: it finds the restored task and binds no session.
    expect((await repo.run(["next"])).json.task).toBe(slug)
  })

  test("deleting an archived task removes its plan and state for good, and nothing else", async () => {
    await data(`/api/tasks/${taskId}/archive`, {
      method: "PUT",
      body: JSON.stringify({ archived: true }),
    })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error(project.error.message)
    // Even a binding written after archive must leave with the deletion.
    const task = await createTask(ctx, project.data, "Neighbour task")
    await bindSession(ctx, task)
    const sessions = join(ctx.home, "projects", project.data.id, "sessions")
    await ctx.fs.writeFile(
      join(sessions, `${keyOf("late-session")}.json`),
      JSON.stringify({ slug, at: Date.now() }),
    )
    // A neighbour in docs/plans and the rest of QualityLayer's state must survive.
    const neighbour = join(repo.repo, "docs", "plans", "keep-me")
    mkdirSync(neighbour, { recursive: true })
    writeFileSync(join(neighbour, "notes.md"), "mine\n")
    const deleted = await data(`/api/tasks/${taskId}`, { method: "DELETE" })
    expect(deleted.body.ok).toBe(true)
    expect(String(deleted.body.plan)).toEndWith(slug)
    expect(deleted.body.trash).toBeUndefined()
    expect(existsSync(taskFolder(repo.repo, slug))).toBe(false)
    // No copy is kept anywhere: Max asked for the files to be really gone.
    expect(existsSync(join(repo.home, ".qualitylayer", "trash"))).toBe(false)
    expect(readFileSync(join(neighbour, "notes.md"), "utf8")).toBe("mine\n")
    expect(existsSync(join(repo.home, ".qualitylayer"))).toBe(true)
    expect((await listed()).map((task) => task.slug)).toEqual([task.slug])
    expect(boundSlug(ctx, project.data.id, keyOf("late-session"))).toBeNull()
    expect(boundSlug(ctx, project.data.id, keyOf("archive-owner"))).toBe(task.slug)
  })

  test.each(["shipped", "abandoned"] as const)(
    "%s clears every binding for that task",
    async (terminal) => {
      const project = await resolveRepo(ctx)
      if (!project.ok) throw new Error(project.error.message)
      let task = await createTask(ctx, project.data, `Task to be ${terminal}`)
      await bindSession(ctx, task)
      const peer = realCtx({
        env: { ...repo.env, QUALITYLAYER_SESSION: "terminal-peer" },
        cwd: repo.repo,
      })
      await bindSession(peer, task)
      if (terminal === "shipped") {
        // Keep the pinned factory attempt in sync with the task document.
        for (const event of ["gate_approved", "tasks_complete"] as const) {
          const advanced = await advance(ctx, task, event)
          if (!advanced.ok) throw new Error(advanced.error.message)
          task = advanced.data
        }
        expect(task.stage).toBe("verify")
      }
      expect(
        (await advance(ctx, task, terminal === "shipped" ? "gate_approved" : "user_abandoned")).ok,
      ).toBe(true)
      for (const session of ["archive-owner", "terminal-peer"]) {
        expect(boundSlug(ctx, project.data.id, keyOf(session))).toBeNull()
      }
    },
  )
})
