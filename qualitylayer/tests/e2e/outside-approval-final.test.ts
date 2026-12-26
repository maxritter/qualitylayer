// The final review as a pull request (Max, 11 November 2026), against a bare `origin` and a fake gh:
// `gate open final --via github` pushes the task's own branch and answers with GitHub's compare page,
// prefilled with the Verify page; the person creates the pull request there; an approving
// review by a writer on the sent commit settles the final review and ships through that pull request, and
// nothing else said there reaches the agents. Nothing reaches GitHub or the real HOME.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ensureFinalReview, FINAL, readGate } from "../../src/core/gate/gate.ts"
import { readSent, recordOutsideApproval, sendFinal } from "../../src/core/integrations/approval.ts"
import { outsideState, sendFromApp } from "../../src/core/integrations/approval-app.ts"
import { writeSent } from "../../src/core/integrations/approval-store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readShipRecord } from "../../src/core/ship/choice.ts"
import { advance } from "../../src/core/task/machine.ts"
import { appendEvent, listTasks, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { type FakeGitHub, fakeGitHub } from "../helpers/fakeGitHub.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let ctx: Ctx
let bare = ""
let github: FakeGitHub
const PR = "https://github.com/acme/web/pull/9"
const GITHUB_ORIGIN = "https://github.com/acme/web.git"

const taskNow = async (): Promise<Task> => {
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const [found] = await listTasks(ctx, ref.data)
  if (found === undefined) throw new Error("no task")
  return found
}
const look = async () => recordOutsideApproval(ctx, await taskNow())

beforeAll(async () => {
  repo = await tmpRepo()
  bare = await repo.withRemote()
  // origin names main as its default, as a clone of GitHub would.
  await repo.git(["fetch", "--quiet", "origin"])
  await repo.git(["remote", "set-head", "origin", "main"])
  const planned = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
  expect(planned.final.json.left).toBe(true)
  // The build gets a branch of its own, as Start the build's New branch gives it.
  const branched = await repo.run(["branch", "new", "feat/version"])
  expect(branched.json.ok).toBe(true)
  const built = await runAgent(repo, "", {
    build: true,
    gate: (target) => (target === "final" ? "leave" : "approve"),
  })
  expect(built.phases).toContain("final")
  await repo.git(["config", "remote.origin.url", GITHUB_ORIGIN])
  await repo.git(["config", `url.${bare}.insteadOf`, GITHUB_ORIGIN])
  github = fakeGitHub(repo.root, bare, PR)
  ctx = realCtx({
    env: { ...repo.env, PATH: `${github.bin}:${repo.env.PATH}` },
    cwd: repo.repo,
  })
}, 240_000)

afterAll(() => repo?.cleanup())

test("a change no commit holds is never pushed: the refusal and the App say why", async () => {
  const task = await taskNow()
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  await repo.git(["reset", "--quiet", "--soft", "main"])
  const sent = await sendFinal(ctx, task)
  expect(sent.ok).toBe(false)
  if (!sent.ok) expect(sent.error.message).toMatch(/not committed yet, so a push would leave/)
  expect((await outsideState(ctx, task)).blocked).toMatch(/not committed yet/)
  const branches = () => repo.git(["--git-dir", bare, "branch", "--list", "feat/version"])
  expect((await branches()).trim()).toBe("")
  // Nothing changed at all: the branch is only the base's commit, which a review could not show.
  await repo.git(["stash", "--quiet"])
  const empty = await sendFinal(ctx, task)
  if (empty.ok) throw new Error("an empty branch went out")
  expect(empty.error.message).toBe(
    "The branch holds no commit that main lacks: there is nothing to review.",
  )
  expect((await branches()).trim()).toBe("")
  await repo.git(["reset", "--quiet", "--hard", head])
  await repo.git(["stash", "drop", "--quiet"])
  expect((await outsideState(ctx, task)).blocked).toBeUndefined()
})

test("a click sends only the commit and the place it was shown", async () => {
  const task = await taskNow()
  const shown = (await outsideState(ctx, task)).send
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  expect(shown).toMatchObject({ head, places: [bare] })
  expect(shown?.commits[0]?.sha).toBe(head)
  const refusal = async (given: { head: unknown; to: unknown }) => {
    const sent = await sendFinal(ctx, task, given)
    if (sent.ok) throw new Error("it went out")
    return sent.error.message
  }
  const click = { head: shown?.head, to: shown?.to }
  await repo.git(["commit", "--quiet", "--allow-empty", "-m", "another session's"])
  expect(await refusal(click)).toContain("moved since this was shown. Nothing was pushed")
  await repo.git(["reset", "--quiet", "--keep", head])
  const other = join(repo.root, "other.git")
  await repo.git(["init", "--quiet", "--bare", other])
  await repo.git(["remote", "set-url", "--push", "origin", other])
  expect(await refusal(click)).toContain(`Nothing was pushed. It goes to ${other} now.`)
  await repo.git(["config", "--unset", "remote.origin.pushurl"])
  // A page from before this version names neither.
  expect(await refusal({ head: undefined, to: undefined })).toContain("Nothing was pushed")
  for (const remote of [bare, other])
    expect(await repo.git(["--git-dir", remote, "branch", "--list", "feat/version"])).toBe("")
})

test("the change goes out as the task branch, with GitHub's page prefilled with the Verify page", async () => {
  const task = await taskNow()
  expect(task.stage).toBe("verify")
  const sent = await sendFinal(ctx, task)
  if (!sent.ok) throw new Error(sent.error.message)
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  expect(sent.data).toMatchObject({ branch: "feat/version", base: "main", head })
  expect(sent.data.url).toBeUndefined()
  expect((await repo.git(["--git-dir", bare, "rev-parse", "refs/heads/feat/version"])).trim()).toBe(
    head,
  )
  const compare = new URL(sent.data.compare ?? "")
  expect(compare.pathname).toBe("/acme/web/compare/main...feat%2Fversion")
  expect(compare.searchParams.get("title")).toBe(task.title)
  const body = compare.searchParams.get("body") ?? ""
  expect(body).toContain("## Why")
  expect(body).toContain(`QualityLayer-Commit: ${head}`)
  // The closing note is one line.
  expect(body).toContain("\n\nQualityLayer: an approving review here approves this commit.\n\n")
  expect(sent.data.compare?.length ?? 0).toBeLessThanOrEqual(7000)
  // The same commit again is the same push; the person creates the request on GitHub's page.
  expect(await sendFinal(ctx, task)).toMatchObject({ ok: true, data: { head } })
  expect(await outsideState(ctx, task)).toMatchObject({ state: "pushed" })
  github.create("feat/version")
  // A look finds it by its branch; the App looks every 20 seconds.
  await look()
  expect(await outsideState(ctx, task)).toMatchObject({
    state: "waiting",
    sent: { url: PR, number: 9 },
  })
})

test("the file version 15 wrote, with what it had handed over, is still read", async () => {
  const task = await taskNow()
  const path = join(task.runtimeDir, "outside-approval-final.json")
  const { number: _number, url: _url, ...pushed } = JSON.parse(readFileSync(path, "utf8"))
  const older = { ...pushed, target: "final", revision: "then", planLines: [4, 5], seen: ["C1"] }
  writeFileSync(path, JSON.stringify(older))
  await look()
  expect(await readSent(ctx, task)).toMatchObject({ url: PR, number: 9, seen: ["C1"] })
})

test("only a writer's approval of the pushed commit counts", async () => {
  const task = await taskNow()
  const before = await readSent(ctx, task)
  github.setPr([
    { id: "R1", author: { login: "klee" }, state: "COMMENTED", commit: "head" },
    { id: "R3", author: { login: "dana" }, state: "APPROVED", commit: "head" },
    { id: "R4", author: { login: "klee" }, state: "APPROVED", commit: "0000000" },
    { id: "R5", author: { login: "sam-rivera" }, state: "APPROVED", commit: "head" },
  ])
  await look()
  expect((await readGate(ctx, task))?.decision).toBe("pending")
  expect(await readSent(ctx, task)).toEqual(before)
})

test("a writer's open change request holds the task while another writer approves", async () => {
  const task = await taskNow()
  const before = await readSent(ctx, task)
  const said = (id: string, login: string, state: string, commit = "head") => ({
    ...{ id, author: { login }, state, commit },
  })
  const approved = said("H2", "klee", "APPROVED")
  // Also when it was asked on an earlier commit: GitHub keeps it open until it is answered there.
  for (const commit of ["head", "0000000"]) {
    github.setPr([said("H1", "ana", "CHANGES_REQUESTED", commit), approved])
    await look()
    expect((await readGate(ctx, task))?.decision).toBe("pending")
    expect(await readSent(ctx, task)).toEqual(before)
  }
  // Nor is it lost behind a hundred later remarks, or while GitHub cannot say whether she may write.
  const asked = said("H1", "ana", "CHANGES_REQUESTED")
  const remarks = Array.from({ length: 99 }, (_, n) => said(`C${n}`, "dana", "COMMENTED"))
  github.setPr([asked, ...remarks, approved])
  await look()
  expect((await readGate(ctx, task))?.decision).toBe("pending")
  github.setPr([asked, approved])
  github.unanswered("ana")
  await look()
  expect((await readGate(ctx, task))?.decision).toBe("pending")
  github.unanswered(null)
})

test("an approval its reviewer took back, or one of a commit the checkout has left, settles nothing", async () => {
  const task = await taskNow()
  const before = await readSent(ctx, task)
  const nothing = async () => {
    await look()
    expect((await readGate(ctx, task))?.decision).toBe("pending")
    expect(await readShipRecord(ctx, task)).toBeNull()
    expect(await readSent(ctx, task)).toEqual(before)
  }
  const approved = { id: "R7", author: { login: "klee" }, state: "APPROVED", commit: "head" }
  github.setPr([approved, { ...approved, id: "R8", state: "CHANGES_REQUESTED" }])
  await nothing()
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  await repo.git(["commit", "--quiet", "--allow-empty", "-m", "another session's"])
  github.setPr([approved])
  await nothing()
  // The same while the agents check that commit again.
  const events = join(task.runtimeDir, "events.ndjson")
  const recorded = readFileSync(events)
  await appendEvent(ctx, task, { event: "verify_reopened", from: "verify", to: "verify" })
  await nothing()
  writeFileSync(events, recorded)
  github.setPr([])
  await repo.git(["reset", "--quiet", "--keep", head])
})

test("a closed request brings no approval; the App's click sends the change to a new one", async () => {
  const task = await taskNow()
  github.setPr([{ id: "R6", author: { login: "klee" }, state: "APPROVED", commit: "head" }])
  writeFileSync(join(github.state, "state"), "CLOSED")
  await look()
  expect((await readGate(ctx, task))?.decision).toBe("pending")
  github.setPr([])
  const offered = await outsideState(ctx, task)
  expect(offered).toMatchObject({ sent: null, state: "none" })
  const click = { head: offered.send?.head, to: offered.send?.to }
  // An origin elsewhere: the click says why, with the move.
  await repo.git(["config", "remote.origin.url", bare])
  const elsewhere = await sendFromApp(ctx, task, click)
  expect(JSON.stringify(elsewhere)).toContain("origin is not on GitHub")
  expect(JSON.stringify(elsewhere)).toContain("point origin at GitHub")
  await repo.git(["config", "remote.origin.url", GITHUB_ORIGIN])
  const again = await sendFromApp(ctx, task, click)
  expect(again).toMatchObject({ ok: true, data: { state: "pushed" } })
  github.create("feat/version")
})

test("a writer's approval of the sent commit settles the final review and ships through the request", async () => {
  const task = await taskNow()
  // A remark after the approval does not take it back; a change request that was dismissed, or one by
  // someone who cannot write, holds nothing.
  github.setPr([
    { id: "H3", author: { login: "ana" }, state: "DISMISSED", commit: "head" },
    { id: "H4", author: { login: "dana" }, state: "CHANGES_REQUESTED", commit: "head" },
    { id: "R2", author: { login: "klee" }, state: "APPROVED", commit: "head" },
    { id: "R9", author: { login: "klee" }, state: "COMMENTED", commit: "head" },
  ])
  // A file of the task is edited while the approval closes it: no reviewer saw that.
  const edited = join(repo.repo, "src/main.ts")
  const pushed = readFileSync(edited, "utf8")
  const atomicWrite: Ctx["fs"]["atomicWrite"] = async (path, text, options) => {
    if (path.endsWith("closing-pending")) writeFileSync(edited, `${pushed}\n// unseen\n`)
    return ctx.fs.atomicWrite(path, text, options)
  }
  await recordOutsideApproval({ ...ctx, fs: { ...ctx.fs, atomicWrite } }, task)
  expect(readFileSync(edited, "utf8")).toContain("// unseen")
  writeFileSync(edited, pushed)
  const decided = await readGate(ctx, task)
  expect(decided).toMatchObject({
    target: FINAL,
    decision: "approved",
    by: "outside",
    outside: { via: "github", login: "klee", revision: (await readSent(ctx, task))?.head },
  })
  expect(await readShipRecord(ctx, task)).toMatchObject({ choice: "pull-request", url: PR })
  const landing = JSON.parse(readFileSync(join(task.runtimeDir, "landing.json"), "utf8"))
  expect(landing.approvedHead).toBe(decided?.approvedHead)
  expect(landing.change).toEqual({ committed: true, open: {} })
  expect(decided?.approvedHead).toBe((await readSent(ctx, task))?.head)
})

test("the same review does not approve a later round on its commit, also when it was never marked as counted", async () => {
  // The process stopped after the approval was saved and before the review was marked.
  const sent = await readSent(ctx, await taskNow())
  if (sent === null) throw new Error("nothing was sent")
  await writeSent(ctx, await taskNow(), { ...sent, seen: [] })
  for (const event of ["follow_up", "tasks_complete"] as const) {
    const moved = await advance(ctx, await taskNow(), event)
    if (!moved.ok) throw new Error(moved.error.message)
  }
  await appendEvent(ctx, await taskNow(), { event: "verify_result", passed: true, iteration: 2 })
  const next = await ensureFinalReview(ctx, await taskNow())
  expect(next?.decision).toBe("pending")
  await look()
  expect(await readGate(ctx, await taskNow())).toEqual(next)
  // Another review of the same commit is one of its own.
  github.setPr([
    { id: "R2", author: { login: "klee" }, state: "APPROVED", commit: "head" },
    { id: "R10", author: { login: "klee" }, state: "APPROVED", commit: "head" },
  ])
  // This time the process stops once the approval is saved, before the task closes.
  const atomicWrite: Ctx["fs"]["atomicWrite"] = async (path, text, options) => {
    if (path.endsWith("closing-pending")) throw new Error("stopped")
    return ctx.fs.atomicWrite(path, text, options)
  }
  await recordOutsideApproval({ ...ctx, fs: { ...ctx.fs, atomicWrite } }, await taskNow())
  expect((await taskNow()).stage).toBe("verify")
  const approved = await readGate(ctx, await taskNow())
  expect(approved).toMatchObject({
    ...{ decision: "approved", settled: true },
    outside: { url: `${PR}#pullrequestreview-R10` },
  })
  // The App closes the task as it starts, with no page open. The one the agent's build started ends first.
  await (await startCockpit(repo)).stop()
  const app = await startCockpit(repo)
  try {
    for (let tries = 0; tries < 200 && (await taskNow()).stage !== "shipped"; tries++)
      await Bun.sleep(100)
    expect((await taskNow()).stage).toBe("shipped")
    expect(await readGate(ctx, await taskNow())).toEqual(approved)
  } finally {
    await app.stop()
  }
}, 60_000)
