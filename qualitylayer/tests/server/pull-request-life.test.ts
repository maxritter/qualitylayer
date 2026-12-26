// A shipped task's pull request through the App's server: local and legacy shared tasks expose
// no share address. Polling retains gh's state, fixes push only after the click, and a merge closes
// the task. The gh executable is a fixture script; origin is a local bare repository.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { delimiter, join } from "node:path"
import { readRecord } from "../../src/core/ship/landing-record.ts"
import type { PrFix } from "../../src/core/ship/pr-words.ts"
import { pullRequestOf } from "../../src/core/ship/pull-request.ts"
import { patchReadme, readEvents } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { locate } from "../../src/server/api.ts"
import { clearLock, writeLock } from "../../src/server/lock.ts"
import { pollPullRequests } from "../../src/server/pull-request-poll.ts"
import { admitted } from "../helpers/admission.ts"
import { type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { displayedGate } from "../helpers/gateSnapshot.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41997
const BASE = `http://127.0.0.1:${PORT}`
const PROBLEM = "add a --version flag to the cli"
const KEY = "A".repeat(43)

type Summary = {
  id: string
  stage: string
  closing?: { how?: string } | null
  pullRequest?: {
    state: string
    followed: boolean
    checks: { name: string; result: string }[]
    threads: { id: string }[]
    waiting: {
      threads: number
      failing: number
      changes: boolean
      fixReady: boolean
      left: boolean
    }
    fix?: PrFix
  }
}

type World = {
  repo: TmpRepo
  ctx: Ctx
  gh: FakeGh
  id: string
  approvedSourceHead: string
  call: (path: string, init?: RequestInit) => Promise<Response>
  /** What the agent's waits said after the click, before its `next`: `qualitylayer wait`, then `gate wait`. */
  heard: { wait: Record<string, unknown>; gate: Record<string, unknown> }
}

/** A task shipped with the pull request chosen at the approval, as the person would. */
async function world(options: { shared?: boolean } = {}): Promise<World> {
  const repo = await tmpRepo()
  await repo.git(["switch", "--quiet", "-c", "feature/version"])
  await repo.git(["init", "--bare", "--quiet", join(repo.root, "remote.git")])
  await repo.git(["remote", "add", "origin", join(repo.root, "remote.git")])
  const gh = installFakeGh(repo.root)
  const env = { ...repo.env, PATH: `${gh.bin}${delimiter}${repo.env.PATH}` }
  await runAgent(repo, PROBLEM, { build: true, gate: (t) => (t === "final" ? "leave" : "approve") })
  const ctx = realCtx({ env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const call = (route: string, init: RequestInit = {}) =>
    handle(
      new Request(`${BASE}${route}`, {
        ...init,
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
  const listed = (await (await call("/api/tasks")).json()) as { tasks: { id: string }[] }
  const id = encodeURIComponent(listed.tasks[0]?.id ?? "")
  if (options.shared === true) {
    const found = await locate(ctx, decodeURIComponent(id))
    if (!found.ok) throw new Error(found.error.message)
    await patchReadme(ctx, found.data.task, { shared: true })
    await ctx.fs.writeFile(
      join(found.data.task.runtimeDir, "team-link.json"),
      `${JSON.stringify({ id: "share1", key: KEY, created: 1, expires: "2099-01-01", after: 0 })}\n`,
    )
  }
  // A running App has a lock, and the address of its page used to be what the pull request linked.
  await writeLock(ctx, {
    pid: process.pid,
    port: PORT,
    token: TOKEN,
    started: Date.now(),
    version: "12.0.0",
    build: "fixture-build",
    exe: process.execPath,
  })
  const approvedSourceHead = (await repo.git(["rev-parse", "HEAD"])).trim()
  const approved = await call(`/api/tasks/${id}/gate`, {
    method: "POST",
    body: JSON.stringify({
      decision: "approved",
      ship: "pull-request",
      ...displayedGate(
        ((await (await call(`/api/tasks/${id}`)).json()) as { task: TaskDetail }).task,
      ),
    }),
  })
  expect(approved.status).toBe(200)
  await clearLock(ctx, process.pid)
  // The agent was not waiting when the person clicked: it waits now, and hears the approval.
  const heard = {
    wait: (await repo.run(["wait", "--seconds", "2"], { env: { PATH: env.PATH } })).json,
    gate: (await repo.run(["wait", "--for", "approval"], { env: { PATH: env.PATH } })).json,
  }
  // The agent runs the ship step, and asks it again.
  await repo.run(["ship"], { env: { PATH: env.PATH } })
  await repo.run(["ship"], { env: { PATH: env.PATH } })
  return { repo, ctx, gh, id, approvedSourceHead, call, heard }
}

const summary = async (w: World): Promise<Summary> => {
  const listed = (await (await w.call("/api/tasks")).json()) as { tasks: Summary[] }
  return listed.tasks[0] as Summary
}

/**
 * Both worlds are shipped up front, side by side: each is a scripted build and a few agent commands
 * in a repository and home of its own, so the second does not wait for the first.
 */
let shipped: Promise<[World, World]>

beforeAll(async () => {
  await ensureBuilt()
  const both = Promise.all([world(), world({ shared: true })])
  shipped = both
  // A failed world is raised by the describe that needs it; the other is not left behind.
  both.catch(() => {})
}, 240_000)

describe("a solo task shipped with its pull request", () => {
  let w: World
  beforeAll(async () => {
    w = (await shipped)[0]
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("the pull request's body carries no address of this machine: a solo task has no share to link", async () => {
    const body = await Bun.file(join(w.gh.state, "body.md")).text()
    expect(body).not.toContain("/#/task/")
    expect(body).not.toContain("Reviewed in QualityLayer")
  })

  test("the pull request opens at the approved source HEAD without an automatic closing commit", async () => {
    const remote = await Bun.file(join(w.gh.state, "created-remote")).text()
    const head = remote.match(/^([0-9a-f]{40,64})\trefs\/heads\/feature\/version$/m)?.[1]
    expect(head).toBeDefined()
    expect(head).toBe(w.approvedSourceHead)
    expect((await w.repo.git(["rev-parse", "HEAD"])).trim()).toBe(w.approvedSourceHead)
    const found = await locate(w.ctx, decodeURIComponent(w.id))
    if (!found.ok) throw new Error(found.error.message)
    expect((await readRecord(w.ctx, found.data.task))?.approvedHead).toBe(w.approvedSourceHead)
    const local = await w.repo.git(["log", "--format=%s", `${head}..feature/version`])
    expect(local.trim()).toBe("")
  })

  test("the task stays shipped and its list entry carries the pull request, nothing waiting yet", async () => {
    const row = await summary(w)
    expect(row.stage).toBe("shipped")
    expect(row.pullRequest).toMatchObject({
      state: "open",
      followed: true,
      waiting: { threads: 0, failing: 0, changes: false, fixReady: false, left: false },
    })
  })

  test("one round of the poll keeps threads and a failing check; the list says what waits", async () => {
    w.gh.pull({
      reviewDecision: "CHANGES_REQUESTED",
      checks: [
        { name: "CI · Linux", conclusion: "SUCCESS" },
        { name: "CI · macOS", conclusion: "FAILURE" },
      ],
    })
    w.gh.threads([
      {
        id: "T1",
        path: "src/main.ts",
        line: 4,
        comments: [{ id: "C1", by: "anna", body: "Why?" }],
      },
      {
        id: "T2",
        path: "src/main.ts",
        line: 9,
        comments: [{ id: "C2", by: "ben", body: "Twice." }],
      },
    ])

    expect(await pollPullRequests(w.ctx)).toBe(true)
    const row = await summary(w)

    expect(row.pullRequest?.waiting).toMatchObject({ threads: 2, failing: 1, left: false })
    expect(row.pullRequest?.checks.map((c) => [c.name, c.result])).toEqual([
      ["CI · Linux", "passed"],
      ["CI · macOS", "failed"],
    ])
    // The same read again changes nothing worth saying.
    expect(await pollPullRequests(w.ctx)).toBe(false)
  })

  test("Leave them for now quiets it, and a new thread asks again", async () => {
    const left = await w.call(`/api/tasks/${w.id}/pull-request/leave`, { method: "POST" })
    expect(left.status).toBe(200)
    expect((await summary(w)).pullRequest?.waiting).toMatchObject({
      threads: 0,
      failing: 0,
      left: true,
    })
    w.gh.threads([
      {
        id: "T1",
        path: "src/main.ts",
        line: 4,
        comments: [{ id: "C1", by: "anna", body: "Why?" }],
      },
      { id: "T3", path: "src/main.ts", line: 12, comments: [{ id: "C3", by: "cy", body: "New." }] },
    ])
    expect(await pollPullRequests(w.ctx)).toBe(true)
    expect((await summary(w)).pullRequest?.waiting).toMatchObject({
      threads: 2,
      failing: 1,
      left: false,
    })
  })

  test("a change the task page's read kept first is still told to the page by the poll", async () => {
    const found = await locate(w.ctx, decodeURIComponent(w.id))
    if (!found.ok) throw new Error(found.error.message)
    w.gh.threads([
      {
        id: "T1",
        path: "src/main.ts",
        line: 4,
        comments: [{ id: "C1", by: "anna", body: "Why?" }],
      },
      { id: "T3", path: "src/main.ts", line: 12, comments: [{ id: "C3", by: "cy", body: "New." }] },
      {
        id: "T4",
        path: "src/main.ts",
        line: 20,
        comments: [{ id: "C4", by: "di", body: "Again." }],
      },
    ])
    // The page of an open task read it before the poll did.
    await pullRequestOf(w.ctx, found.data.task, true)

    expect(await pollPullRequests(w.ctx)).toBe(true)
    expect((await summary(w)).pullRequest?.waiting.threads).toBe(3)
    expect(await pollPullRequests(w.ctx)).toBe(false)
  })

  test("the fix is pushed on the click and not before", async () => {
    const remoteHeads = () => w.repo.git(["ls-remote", "--heads", "origin"])
    const before = await remoteHeads()
    // The failing check is what the pull request waits on; a fix counts only when it was made
    // after that wait began (commit times have whole-second resolution, so a commit made first and
    // seen by the poll later could land in the previous second and be taken for older).
    w.gh.pull({
      head: before.split("\t")[0] ?? "",
      checks: [{ name: "CI", conclusion: "FAILURE" }],
    })
    await pollPullRequests(w.ctx)
    // The agent's fix round commits; nothing reaches the remote by itself.
    await Bun.write(join(w.repo.repo, "src", "fix.ts"), "export const fixed = 1\n")
    await w.repo.git(["add", "src/fix.ts"])
    await w.repo.git(["commit", "--quiet", "-m", "fix: read the version once"])
    const head = await w.repo.git(["rev-parse", "HEAD"])
    await pollPullRequests(w.ctx)

    expect((await summary(w)).pullRequest?.waiting.fixReady).toBe(true)
    expect(await remoteHeads()).toBe(before)

    const fix = (await summary(w)).pullRequest?.fix
    expect(fix).toMatchObject({
      head,
      commits: [{ sha: head, subject: "fix: read the version once" }],
    })
    // A page from before names nothing it would send: nothing goes out.
    const unnamed = await w.call(`/api/tasks/${w.id}/push`, { method: "POST" })
    expect(unnamed.status).toBeGreaterThanOrEqual(400)
    expect(await remoteHeads()).toBe(before)
    const pushed = await w.call(`/api/tasks/${w.id}/push`, {
      method: "POST",
      body: JSON.stringify(fix),
    })
    expect(pushed.status).toBe(200)
    expect(await remoteHeads()).toContain(head)
    expect(((await pushed.json()) as { branch: string }).branch).toBe("feature/version")
  })

  test("a push with nothing ahead of the remote is refused, and says so", async () => {
    const refused = await w.call(`/api/tasks/${w.id}/push`, { method: "POST" })
    const body = (await refused.json()) as { ok?: boolean; error?: { message: string } }
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(body.error?.message).toContain("Nothing to push")
  })

  test("a refused push says why: another branch is checked out", async () => {
    await w.repo.git(["switch", "--quiet", "-c", "elsewhere"])
    const refused = await w.call(`/api/tasks/${w.id}/push`, { method: "POST" })
    const body = (await refused.json()) as { ok?: boolean; error?: { message: string } }
    expect(body.error?.message).toContain("feature/version")
    await w.repo.git(["switch", "--quiet", "feature/version"])
  })

  test("a merge closes the task: one task_merged, and the list says merged", async () => {
    w.gh.pull({ state: "MERGED", checks: [{ name: "CI", conclusion: "SUCCESS" }] })
    expect(await pollPullRequests(w.ctx)).toBe(true)
    // Nothing is left to follow.
    w.gh.clear()
    expect(await pollPullRequests(w.ctx)).toBe(false)
    expect(w.gh.calls()).toEqual([])

    const row = await summary(w)
    expect(row.pullRequest?.state).toBe("merged")
    expect(row.closing?.how).toStartWith("merged")
    const found = await locate(w.ctx, decodeURIComponent(w.id))
    if (!found.ok) throw new Error(found.error.message)
    const merged = (await readEvents(w.ctx, found.data.task)).filter(
      (e) => e.event === "task_merged",
    )
    expect(merged).toHaveLength(1)
  })
})

describe("a task with legacy team-share metadata", () => {
  let w: World
  beforeAll(async () => {
    w = (await shipped)[1]
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("the pull request keeps its summary without publishing the retired share or its key", async () => {
    const body = await Bun.file(join(w.gh.state, "body.md")).text()
    expect(body).toContain("## Why")
    expect(body).not.toContain("Reviewed in QualityLayer")
    expect(body).not.toContain("/s/share1")
    expect(body).not.toContain(KEY)
    expect(body).not.toContain("/#/task/")
  })
})
