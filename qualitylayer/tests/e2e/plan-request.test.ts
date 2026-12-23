// A Plan sent to GitHub by version 15, still waiting there after the update: the task goes on as usual,
// an approval on GitHub does not count, and approving the Plan here closes the request and deletes its
// branch. Against a bare `origin` and a fake gh; nothing reaches GitHub or the real HOME.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { readGate, record } from "../../src/core/gate/gate.ts"
import { outsideState } from "../../src/core/integrations/approval-app.ts"
import { closePlanRequest } from "../../src/core/integrations/plan-request.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { listTasks, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { type FakeGitHub, fakeGitHub } from "../helpers/fakeGitHub.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const PR = "https://github.com/acme/web/pull/7"
const GITHUB_ORIGIN = "https://github.com/acme/web.git"
let repo: TmpRepo
let ctx: Ctx
let task: Task
let bare = ""
let branch = ""
let github: FakeGitHub

const recordPath = () => join(task.runtimeDir, "outside-approval.json")
const saved = () => JSON.parse(readFileSync(recordPath(), "utf8"))
const branches = () => repo.git(["--git-dir", bare, "branch", "--list", branch])

/** What version 15 left: the Plan's branch on origin and its record, with or without the request. */
async function sentByVersion15(request: { url?: string; number?: number }) {
  const head = (await repo.git(["rev-parse", "HEAD"])).trim()
  await repo.git(["push", "--quiet", "origin", `${head}:refs/heads/${branch}`])
  const sent = {
    version: 1,
    via: "github",
    compare: `https://github.com/acme/web/compare/main...${branch}?expand=1`,
    ...request,
    branch,
    base: "main",
    head,
    revision: "the-plan-then",
    planLines: [4, 5],
    sender: "sam-rivera",
    at: 1,
    seen: [],
  }
  writeFileSync(recordPath(), JSON.stringify(sent))
}

beforeAll(async () => {
  repo = await tmpRepo()
  bare = await repo.withRemote()
  const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
  expect(left.final.json.left).toBe(true)
  await repo.git(["config", "remote.origin.url", GITHUB_ORIGIN])
  await repo.git(["config", `url.${bare}.insteadOf`, GITHUB_ORIGIN])
  github = fakeGitHub(repo.root, bare, PR)
  ctx = realCtx({
    env: { ...repo.env, PATH: `${github.bin}:${repo.env.PATH}` },
    cwd: repo.repo,
  })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const [found] = await listTasks(ctx, ref.data)
  if (found === undefined) throw new Error("no task")
  task = found
  branch = `ql/plan/${task.slug}`
}, 120_000)

afterAll(() => repo?.cleanup())

test("a Plan is not sent to GitHub: the command says how it is used and pushes nothing", async () => {
  const sent = await repo.run(["gate", "open", "plan", "--via", "github", "--json"])
  expect(sent.json).toMatchObject({ ok: false, error: { code: "bad_args" } })
  expect(sent.stdout).toContain("gate open final --via github")
  expect((await branches()).trim()).toBe("")
  expect(existsSync(recordPath())).toBe(false)
})

test("with a request still open the task goes on, and an approval on GitHub approves nothing", async () => {
  await sentByVersion15({ url: PR, number: 7 })
  github.create(branch)
  github.setPr([
    { id: "R1", author: { login: "klee" }, state: "APPROVED", commit: "head", body: "" },
  ])
  expect((await repo.run(["next", "--json"])).json.ok).toBe(true)
  expect((await repo.run(["gate", "open", "plan", "--json"])).json.ok).toBe(true)
  expect(await outsideState(ctx, task)).toMatchObject({ sent: null, state: "none" })
  expect((await readGate(ctx, task))?.decision).toBe("pending")
})

test("approving the Plan here closes the request with a note and deletes its branch, once", async () => {
  expect(await branches()).toContain(branch)
  const approved = await record(ctx, task, "approved", { by: "cockpit", force: true })
  if (!approved.ok) throw new Error(approved.error.message)
  expect(JSON.parse(readFileSync(join(github.state, "closed.json"), "utf8"))).toEqual([
    "pr",
    "close",
    PR,
    "--comment",
    "Approved in QualityLayer by @sam-rivera.",
  ])
  expect((await branches()).trim()).toBe("")
  expect(saved().closed).toBe(true)
  const log = join(github.state, "calls.log")
  const calls = readFileSync(log, "utf8").length
  await closePlanRequest(ctx, task)
  expect(readFileSync(log, "utf8").length).toBe(calls)
}, 60_000)

test("a pushed Plan nobody made a request for only loses its branch; an unreadable record is ignored", async () => {
  await sentByVersion15({})
  await closePlanRequest(ctx, task)
  expect((await branches()).trim()).toBe("")
  expect(saved().closed).toBe(true)
  writeFileSync(recordPath(), "{")
  await closePlanRequest(ctx, task)
  expect(readFileSync(recordPath(), "utf8")).toBe("{")
})
