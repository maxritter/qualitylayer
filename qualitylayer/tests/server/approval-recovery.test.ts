// A final approval whose process stopped before the task closed, in a real repository: it is applied as
// it was given, covers what was there at that moment and nothing later, and only where it still holds.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { join } from "node:path"
import { ensureFinalReview, readGate, saveDecision } from "../../src/core/gate/gate.ts"
import type { GateFile } from "../../src/core/gate/gate-types.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readShipRecord, writeShipRecord } from "../../src/core/ship/choice.ts"
import { approveChange, landingPath, landingView } from "../../src/core/ship/landing.ts"
import { advance } from "../../src/core/task/machine.ts"
import {
  appendEvent,
  createTask,
  loadTask,
  patchReadme,
  registerProject,
  type Task,
} from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let ctx: Ctx
let project = ""
let slug = ""
let start = ""

const load = async (): Promise<Task> => {
  const task = await loadTask(ctx, { root: repo.repo, id: project }, slug)
  if (!task) throw new Error("no task")
  return task
}
const write = (text: string) => Bun.write(join(repo.repo, "calc.py"), text)
const head = async () => (await repo.git(["rev-parse", "HEAD"])).trim()
const commit = async (message: string) => {
  await repo.git(["add", "calc.py"])
  await repo.git(["commit", "--quiet", "-m", message])
  return head()
}
const landing = async () => JSON.parse(await Bun.file(landingPath(await load())).text())
/** The App opens the task's page. */
const open = async () => {
  const detail = await taskDetail(ctx, `${project}~${slug}`, { proofFiles: false })
  if (!detail.ok) throw new Error(detail.error.message)
  return detail.data.stage
}

/** A task on its own branch with one changed file no commit holds, its final review open. */
beforeEach(async () => {
  repo = await tmpRepo()
  ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  project = ref.data.id
  await registerProject(ctx, ref.data)
  await write("minus\n")
  start = await commit("calc")
  await repo.git(["switch", "--quiet", "-c", "ql/plus"])
  const task = await createTask(ctx, ref.data, "Plus", { type: "feature", answers: "app" })
  slug = task.slug
  await patchReadme(ctx, task, { base: start, base_ref: "main", branch: "ql/plus" })
  for (const event of ["gate_approved", "tasks_complete"] as const) {
    const moved = await advance(ctx, await load(), event)
    if (!moved.ok) throw new Error(moved.error.message)
  }
  await write("plus\n")
  await appendEvent(ctx, await load(), { event: "verify_result", passed: true, iteration: 1 })
  expect((await ensureFinalReview(ctx, await load()))?.decision).toBe("pending")
})
afterEach(() => repo.cleanup())

/** The approval is saved as `gate`, and the process stops before it is applied. */
async function approved(gate: Partial<GateFile> = {}, options: object = { by: "cockpit" }) {
  const saved = await saveDecision(ctx, await load(), "approved", options)
  if (!saved.ok) throw new Error(saved.error.message)
  const cut = { ...((await readGate(ctx, await load())) as GateFile), settled: true, ...gate }
  await writeGate(ctx, await load(), cut)
  return cut
}

test("an edit made after the approval is no part of it", async () => {
  await approved()
  await write("never seen by the person\n")
  expect(await open()).toBe("shipped")
  const blob = (await landing()).change.open["calc.py"].split(" ")[1]
  expect(await repo.git(["cat-file", "blob", blob])).toBe("plus")
  const made = await commit("something else")
  const state = await landingView(ctx, await load())
  expect(state?.approvedHead).toBe(start)
  expect(state?.since.map((each) => each.sha)).toEqual([made])
})

test("an approval an earlier version saved without what it covered covers no uncommitted file", async () => {
  await approved({ approvedChange: undefined })
  expect(await open()).toBe("shipped")
  const { approvedHead, change } = await landing()
  expect(approvedHead).toBe(start)
  expect(change.open).toEqual({})
})

const onGitHub = (revision: string) => ({
  via: "github" as const,
  url: "https://github.com/a/b/pull/1#pullrequestreview-1",
  login: "ada",
  revision,
})

test("an approval on GitHub covers the commit its review names, never another one or an open file", async () => {
  const sent = await commit("plus")
  // The branch held this commit when the build began, as one that carries on earlier work does.
  await patchReadme(ctx, await load(), { base: sent })
  await write("unseen\n")
  await approved({}, { by: "outside", outside: onGitHub(sent) })
  // Beta 2 saved the checkout's later commit beside the review.
  const later = await commit("later")
  await writeGate(ctx, await load(), {
    ...((await readGate(ctx, await load())) as GateFile),
    approvedHead: later,
  })
  await write("unseen too\n")
  expect(await open()).toBe("shipped")
  const { approvedHead, change } = await landing()
  expect(approvedHead).toBe(sent)
  expect(change).toEqual({ committed: true, open: {} })
})

test.each([true, undefined])(
  "an approval on GitHub without its review on record is asked again (settled: %p)",
  async (settled) => {
    await approved({ by: "outside", settled })
    expect(await open()).toBe("verify")
    expect((await readGate(ctx, await load()))?.decision).toBe("pending")
  },
)

test("a change an earlier version closed on GitHub's approval stands at the commit reviewed there", async () => {
  const sent = await commit("plus")
  await approved({}, { by: "outside", outside: onGitHub(sent) })
  expect(await open()).toBe("shipped")
  // Beta 2 took the checkout's open file along, and then the commit of it.
  const { change: _kept, ...closed } = await landing()
  await write("unseen\n")
  const blob = (await repo.git(["hash-object", "-w", "calc.py"])).trim()
  const beta = async (more: object) =>
    Bun.write(landingPath(await load()), JSON.stringify({ ...closed, ...more }))
  await beta({ change: { committed: true, open: { "calc.py": `100644 ${blob}` } } })
  const later = await commit("later")
  const view = async () => {
    const state = await landingView(ctx, await load())
    return [state?.approvedHead, state?.since.map((each) => each.sha)]
  }
  expect(await view()).toEqual([sent, [later]])
  await beta({ approvedHead: later, change: { committed: true, open: {} } })
  expect(await view()).toEqual([sent, [later]])
  // What the person approved afterwards stays approved.
  expect((await approveChange(ctx, await load(), later)).ok).toBe(true)
  expect(await view()).toEqual([later, []])
})

test("an abandoned task's approval is left alone", async () => {
  const cut = await approved()
  const ended = await advance(ctx, await load(), "user_abandoned")
  expect(ended.ok).toBe(true)
  expect(await open()).toBe("abandoned")
  expect(await readGate(ctx, await load())).toEqual(cut)
  expect(await ctx.fs.exists(join((await load()).runtimeDir, "closing-pending"))).toBe(false)
})

test("the pull request the person chose is opened once their approval is applied", async () => {
  await writeShipRecord(ctx, await load(), { choice: "pull-request", state: "opening" })
  await approved()
  expect(await open()).toBe("shipped")
  const state = async () => (await readShipRecord(ctx, await load()))?.state
  for (let tries = 0; tries < 100 && (await state()) === "opening"; tries++) await Bun.sleep(50)
  // There is no remote here, so the opening says why it stopped.
  expect(await state()).toBe("failed")
})

test("a review that approved an earlier round is refused where the approval is saved", async () => {
  const sent = await commit("plus")
  const outside = { ...onGitHub(sent), id: "R1" }
  await appendEvent(ctx, await load(), { event: "gate_superseded", approvedReview: { outside } })
  await ensureFinalReview(ctx, await load())
  const again = { ...outside, url: "https://github.com/a/b/pull/1" }
  const refused = await saveDecision(ctx, await load(), "approved", {
    by: "outside",
    outside: again,
  })
  expect(refused.ok).toBe(false)
  expect((await readGate(ctx, await load()))?.decision).toBe("pending")
  const other = { ...outside, id: "R2" }
  expect(
    (await saveDecision(ctx, await load(), "approved", { by: "outside", outside: other })).ok,
  ).toBe(true)
})
