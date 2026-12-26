// What the App is told of a shipped task after its approval: the summary carries `landing` (landing
// or landed, with the changes made since the approval), and two actions of the person, Mark as merged
// and Approve change, each owner-only and safe to repeat.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { landingPath, recordApproval } from "../../src/core/ship/landing.ts"
import {
  getLandingDiff,
  postApproveChange as rawApproveChange,
  postMarkMerged as rawMarkMerged,
  taskSummary,
} from "../../src/server/api.ts"
import { admitted } from "../helpers/admission.ts"
import { approvedTask, type LandingWorld, landingWorld } from "../helpers/landingTask.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let world: LandingWorld

beforeEach(async () => {
  repo = await tmpRepo()
  world = await landingWorld(repo)
})
afterEach(() => repo.cleanup())

async function landing(id: string) {
  const summary = await taskSummary(world.ctx, id)
  if (!summary.ok) throw new Error(summary.error.message)
  return summary.data.landing
}

async function postMarkMerged(ctx: LandingWorld["ctx"], id: string) {
  const shown = await taskSummary(ctx, id)
  return rawMarkMerged(ctx, id, { scope: shown.ok ? shown.data.landing?.scope : undefined })
}
async function postApproveChange(ctx: LandingWorld["ctx"], id: string, body: { sha?: unknown }) {
  const shown = await taskSummary(ctx, id)
  return rawApproveChange(ctx, id, {
    ...body,
    scope: shown.ok ? shown.data.landing?.scope : undefined,
  })
}

test("HTTP actions require a viewed scope and reject an old same-head approval cycle", async () => {
  const { id, task, branch } = await approvedTask(world, "stale-http")
  expect((await rawMarkMerged(world.ctx, id)).ok).toBe(false)
  const head = await tweak(branch, "old-http-tip")
  expect((await rawApproveChange(world.ctx, id, { sha: head })).ok).toBe(false)
  await repo.git(["switch", "--quiet", branch])
  await recordApproval(world.ctx, task, branch)
  const old = await landing(id)
  await recordApproval(world.ctx, task, branch)
  await repo.git(["switch", "--quiet", "main"])
  await repo.git(["merge", "--quiet", "--ff-only", branch])
  expect((await rawMarkMerged(world.ctx, id, { scope: old?.scope })).ok).toBe(false)
  expect((await rawApproveChange(world.ctx, id, { sha: head, scope: old?.scope })).ok).toBe(false)
  expect((await landing(id))?.state).toBe("landing")
  expect(JSON.parse(await Bun.file(landingPath(task)).text()).landed).toBeNull()
})

/** A commit on the task's branch after the approval, as `commit fix` leaves it. */
async function tweak(branch: string, name: string): Promise<string> {
  await repo.git(["switch", "--quiet", branch])
  await Bun.write(join(repo.repo, `${name}.txt`), `${name}\n`)
  await repo.git(["add", `${name}.txt`])
  await repo.git(["commit", "--quiet", "-m", `fix: ${name}`])
  const head = await repo.git(["rev-parse", "HEAD"])
  await repo.git(["switch", "--quiet", "main"])
  return head
}

describe("the summary of a shipped task", () => {
  test("carries landing, with the changes since the approval", async () => {
    const { id, branch, approved } = await approvedTask(world, "summary")
    expect(await landing(id)).toMatchObject({
      state: "landing",
      base: "main",
      branch,
      approvedHead: approved,
      since: [],
    })
    const head = await tweak(branch, "tweak")
    const after = await landing(id)
    expect(after?.since.map((c) => [c.sha, c.subject])).toEqual([[head, "fix: tweak"]])
  })

  test("carries nothing before the task ships", async () => {
    const { id, task } = await approvedTask(world, "unshipped")
    const { patchReadme } = await import("../../src/core/task/store.ts")
    await patchReadme(world.ctx, task, { stage: "verify" })
    const summary = await taskSummary(world.ctx, id)
    expect(summary.ok && "landing" in summary.data).toBe(false)
  })
})

describe("Mark as merged", () => {
  test("lands the task by the person's word, and doing it again changes nothing", async () => {
    const { id } = await approvedTask(world, "marked")
    const first = await postMarkMerged(world.ctx, id)
    expect(first).toMatchObject({ ok: true, data: { landing: { state: "landed", how: "person" } } })
    const at = first.ok ? first.data.landing.at : null
    const again = await postMarkMerged(world.ctx, id)
    expect(again).toMatchObject({
      ok: true,
      data: { landing: { state: "landed", how: "person", at } },
    })
    expect((await landing(id))?.state).toBe("landed")
  })

  test("refuses a task this machine does not own, and an archived one", async () => {
    const { id, task } = await approvedTask(world, "foreign")
    // A teammate's task is read through the team workspace; its id is not a local project's.
    const foreign = await postMarkMerged(world.ctx, `someone-else~${task.slug}`)
    expect(foreign).toMatchObject({ ok: false, error: { code: "no_task" } })
    await Bun.write(join(task.runtimeDir, "archived.json"), "{}\n")
    expect(await postMarkMerged(world.ctx, id)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("archived") },
    })
    expect((await landing(id))?.state).toBe("landing")
  })
})

describe("Approve change", () => {
  test("records the approval of the branch head, and approving it again changes nothing", async () => {
    const { id, task, branch, approved } = await approvedTask(world, "approved")
    const head = await tweak(branch, "later")
    const first = await postApproveChange(world.ctx, id, { sha: head })
    expect(first).toMatchObject({
      ok: true,
      data: { landing: { state: "landing", approvedHead: head, since: [] } },
    })
    expect(head).not.toBe(approved)
    const again = await postApproveChange(world.ctx, id, { sha: head })
    expect(again).toMatchObject({ ok: true, data: { landing: { approvedHead: head } } })
    // Approved once: the record holds one approval, not two.
    const record = JSON.parse(await Bun.file(landingPath(task)).text()) as { approvals: unknown[] }
    expect(record.approvals).toHaveLength(1)
  })

  test("refuses a missing sha, a sha that is no commit and one that is not the branch head", async () => {
    const { id, branch, approved } = await approvedTask(world, "refused")
    const head = await tweak(branch, "newest")
    expect(await postApproveChange(world.ctx, id, {})).toMatchObject({
      ok: false,
      error: { code: "bad_args" },
    })
    expect(await postApproveChange(world.ctx, id, { sha: "not-a-sha" })).toMatchObject({
      ok: false,
      error: { code: "bad_args" },
    })
    expect(await postApproveChange(world.ctx, id, { sha: "0".repeat(40) })).toMatchObject({
      ok: false,
      error: { code: "bad_args" },
    })
    // The first commit of main is a commit but not the head of the branch.
    const root = await repo.git(["rev-list", "--max-parents=0", "HEAD"])
    expect(await postApproveChange(world.ctx, id, { sha: root })).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("not the current head") },
    })
    expect((await landing(id))?.approvedHead).toBe(approved)
    expect(head).not.toBe(approved)
  })

  test("refuses a task this machine does not own", async () => {
    const { task } = await approvedTask(world, "foreign-approve")
    const foreign = await postApproveChange(world.ctx, `someone-else~${task.slug}`, {
      sha: "a".repeat(40),
    })
    expect(foreign).toMatchObject({ ok: false, error: { code: "no_task" } })
  })

  test("refuses once the task has landed: further changes go in a follow-up", async () => {
    const { id, branch } = await approvedTask(world, "landed")
    const head = await tweak(branch, "after-landing")
    await postMarkMerged(world.ctx, id)
    expect(await postApproveChange(world.ctx, id, { sha: head })).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("follow-up") },
    })
  })
})

describe("the diff since the approval", () => {
  test("holds the commits after the approval, one made outside QualityLayer too", async () => {
    const { id, branch, approved } = await approvedTask(world, "diffed")
    await tweak(branch, "first")
    const head = await tweak(branch, "terminal")
    const diff = await getLandingDiff(world.ctx, id)
    expect(diff).toMatchObject({
      ok: true,
      data: {
        from: approved,
        to: head,
        truncated: false,
        files: [
          { path: "first.txt", added: 1, removed: 0 },
          { path: "terminal.txt", added: 1, removed: 0 },
        ],
      },
    })
    expect(diff.ok && diff.data.patch).toContain("+terminal")
  })

  test("is empty when nothing is pending, and for a task that has landed", async () => {
    const { id, approved } = await approvedTask(world, "quiet")
    expect(await getLandingDiff(world.ctx, id)).toEqual({
      ok: true,
      data: { from: approved, to: approved, files: [], patch: "", truncated: false },
    })
    await postMarkMerged(world.ctx, id)
    expect(await getLandingDiff(world.ctx, id)).toMatchObject({
      ok: true,
      data: { files: [], patch: "" },
    })
  })

  test("follows a branch rewritten after the approval to its head", async () => {
    const { id, branch, approved } = await approvedTask(world, "rewritten")
    await repo.git(["switch", "--quiet", branch])
    await repo.git(["reset", "--quiet", "--hard", "main"])
    await Bun.write(join(repo.repo, "other.txt"), "other\n")
    await repo.git(["add", "other.txt"])
    await repo.git(["commit", "--quiet", "-m", "different"])
    const tip = await repo.git(["rev-parse", "HEAD"])
    await repo.git(["switch", "--quiet", "main"])
    const diff = await getLandingDiff(world.ctx, id)
    expect(diff).toMatchObject({ ok: true, data: { from: approved, to: tip } })
    expect(diff.ok && diff.data.patch).toContain("+other")
  })

  test("is no task for an unknown task or one that is not shipped", async () => {
    expect(await getLandingDiff(world.ctx, "someone-else~nothing")).toMatchObject({
      ok: false,
      error: { code: "no_task" },
    })
    const { id, task } = await approvedTask(world, "unshipped-diff")
    const { patchReadme } = await import("../../src/core/task/store.ts")
    await patchReadme(world.ctx, task, { stage: "verify" })
    expect(await getLandingDiff(world.ctx, id)).toMatchObject({
      ok: false,
      error: { code: "no_task" },
    })
  })
})

describe("the routes", () => {
  const TOKEN = "test-token-test-token-test-token"
  const PORT = 41998
  const BASE = `http://127.0.0.1:${PORT}`

  async function call(path: string, init: RequestInit & { token?: boolean } = {}) {
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const handle = signedIn(
      createHandler(admitted(world.ctx), { port: PORT, token: TOKEN }, new Hub()),
      TOKEN,
    )
    const { token = true, ...rest } = init
    return handle(
      new Request(`${BASE}${path}`, {
        ...rest,
        headers: {
          host: `127.0.0.1:${PORT}`,
          origin: BASE,
          ...(token ? { "x-qualitylayer-token": TOKEN } : {}),
          "content-type": "application/json",
        },
      }),
    )
  }

  test("answer with the landing view, and need the App's own session", async () => {
    const { id, branch } = await approvedTask(world, "routed")
    const head = await tweak(branch, "routed-fix")
    const route = (action: string) => `/api/tasks/${encodeURIComponent(id)}/landing/${action}`
    const stranger = await call(route("merged"), { method: "POST", token: false })
    expect(stranger.status).toBeGreaterThanOrEqual(400)
    expect((await landing(id))?.state).toBe("landing")
    const approved = await call(route("approve-change"), {
      method: "POST",
      body: JSON.stringify({ sha: head, scope: (await landing(id))?.scope }),
    })
    expect(await approved.json()).toMatchObject({ ok: true, landing: { approvedHead: head } })
    const merged = await call(route("merged"), {
      method: "POST",
      body: JSON.stringify({ scope: (await landing(id))?.scope }),
    })
    expect(await merged.json()).toMatchObject({
      ok: true,
      landing: { state: "landed", how: "person" },
    })
    const unknown = await call("/api/tasks/someone-else~nothing/landing/merged", { method: "POST" })
    expect(unknown.status).toBe(404)
  })

  test("serve the diff as a GET, and need the App's own session", async () => {
    const { id, branch, approved } = await approvedTask(world, "routed-diff")
    const head = await tweak(branch, "routed-diff-fix")
    const path = `/api/tasks/${encodeURIComponent(id)}/landing/diff`
    expect((await call(path, { token: false })).status).toBeGreaterThanOrEqual(400)
    const body = await (await call(path)).json()
    expect(body).toMatchObject({ ok: true, from: approved, to: head, truncated: false })
    expect(body.files).toEqual([{ path: "routed-diff-fix.txt", added: 1, removed: 0 }])
    expect(body.patch).toContain("+routed-diff-fix")
    expect((await call("/api/tasks/someone-else~nothing/landing/diff")).status).toBe(404)
  })
})
