// `ship status` and `ship create` over the App's own publish steps, and `pr leave` / `pr merged`: a task
// approved with its files not committed, a local folder that answers for GitHub, and a scripted `gh`.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { prCmd } from "../../src/cli/commands/pr.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import type { ReducerInput } from "../../src/core/engine-client/contract.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { landingView, recordApproval } from "../../src/core/ship/landing.ts"
import { pullRequestLife } from "../../src/core/ship/pr-life.ts"
import { writePullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { stagePublication } from "../../src/core/ship/publish-text.ts"
import { advance } from "../../src/core/task/machine.ts"
import { loadTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { FAKE_PULL_URL, type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"

const SAID = "Looks good, open the pull request for me"
const ASKED = ["--asked", SAID]

let w: World
let repo: Repo
let task: Task
let gh: FakeGh
let remote: string
let ctx: Ctx

beforeEach(async () => {
  w = await world({ offline: true })
  repo = await w.repo("shop")
  remote = join(w.root, "github.git")
  const ssh = join(w.root, "ssh.sh")
  await mkdir(remote)
  await repo.git("init", "--quiet", "--bare", remote)
  await writeFile(ssh, `#!/bin/sh\nfor last; do :; done\nexec \${last%% *} "${remote}"\n`)
  await chmod(ssh, 0o755)
  await repo.git("config", "core.sshCommand", ssh)
  await repo.git("remote", "add", "origin", "git@github.com:acme/web.git")
  await repo.git("push", "--quiet", "origin", "main")
  gh = installFakeGh(w.root)
  // Signed in as sam-rivera, as `gh api user` says; everything else is the scripted gh's.
  const signedIn = join(w.root, "signed-in")
  await mkdir(signedIn)
  await writeFile(
    join(signedIn, "gh"),
    `#!/bin/sh\n[ "$1 $2" = "api user" ] && echo sam-rivera && exit 0\nexec "${gh.bin}/gh" "$@"\n`,
  )
  await chmod(join(signedIn, "gh"), 0o755)
  const made = await repo.task("Order history paging")
  await repo.git("switch", "--quiet", "-c", "ql/paging")
  await repo.write({ "src/paging.ts": "export const page = 1\n", "mine.txt": "private\n" })
  await mkdir(join(made.dir, "agents"), { recursive: true })
  await writeFile(
    join(made.dir, "agents", "02-implement.md"),
    "# Build\n\n## Task cards\n\n### Slice 1: one\n\n- [x] T1 one\n\n#### T1\n- **Objective:** one\n- **Files:** `src/paging.ts`\n",
  )
  await patchReadme(repo.ctx, made, { stage: "shipped", branch: "ql/paging" })
  task = (await loadTask(repo.ctx, repo.ref, made.slug)) as Task
  await recordApproval(repo.ctx, task, "ql/paging")
  ctx = await agentAt(task.slug)
})
afterEach(() => w.cleanup())

const agentAt = (slug: string) =>
  agentChat(w.root, repo.dir, [SAID], {
    PATH: `${join(w.root, "signed-in")}:${process.env.PATH ?? ""}`,
    QUALITYLAYER_TASK: slug,
  })

const refusal = async (args: string[]) => {
  const result = await shipCmd(ctx, args)
  return result.ok ? "" : result.error.message
}
const remoteBranch = async () =>
  (await repo.git("ls-remote", "--heads", remote, "ql/paging")).split("\t")[0] ?? ""

test("status shows what create would do and changes nothing", async () => {
  const head = await repo.git("rev-parse", "HEAD")
  const shown = await shipCmd(ctx, ["status"])
  expect(shown).toMatchObject({
    ok: true,
    data: {
      create: {
        steps: ["commit", "push", "create"],
        how: "create",
        branch: "ql/paging",
        target: "main",
        draft: false,
        files: [{ path: "src/paging.ts", status: "added" }],
      },
    },
  })
  expect(JSON.stringify(shown)).toContain("mine.txt")
  expect(await repo.git("rev-parse", "HEAD")).toBe(head)
  expect(await remoteBranch()).toBe("")
})

test("create commits the approved files alone, pushes them and opens the request the person asked for", async () => {
  const text = join(w.root, "body.md")
  await writeFile(text, "Pages of twenty orders.\n")
  const args = ["create", "--draft", "--title", "Page the order history", "--body-file", text]
  const named = [...args, "--reviewers", "ada, sam"]
  const sha = async () => (await repo.git("rev-parse", "HEAD")).trim()
  gh.pull({ branch: "ql/paging" })

  expect(await refusal(named)).toContain("Only the person creates a pull request")
  expect(await refusal([...named, "--asked", "yes, ship it all"])).toContain(
    "not whole sentences the person",
  )
  expect(await remoteBranch()).toBe("")

  // GitHub shows the pushed commit once it is there.
  const before = await sha()
  gh.odd({ hidden: true })
  const made = await shipCmd(ctx, [...named, ...ASKED])
  gh.odd()
  expect(made).toMatchObject({
    ok: true,
    data: { created: true, url: FAKE_PULL_URL, done: ["commit", "push", "create"] },
  })
  expect(await sha()).not.toBe(before)
  expect(await remoteBranch()).toBe(await sha())
  const files = await repo.git("show", "--name-only", "--format=", "HEAD")
  expect(files.trim()).toBe("src/paging.ts")
  const create = gh.calls().find(([, what]) => what === "create") ?? []
  expect(create).toContain("Page the order history")
  expect(create.join(" ")).toContain("ada")
  expect(create).toContain("--draft")
  gh.pull({ head: await sha(), branch: "ql/paging" })
  // Asked again, nothing is made twice.
  expect(await refusal([...named, ...ASKED])).not.toBe("")
  expect(gh.calls().filter(([, what]) => what === "create")).toHaveLength(1)
})

test("create stops before it commits when the approved files changed or the input is wrong", async () => {
  const head = await repo.git("rev-parse", "HEAD")
  expect(await refusal(["create", "--draft", "--ready", ...ASKED])).toContain("usage")
  expect(await refusal(["create", "--squash", ...ASKED])).toContain("usage")
  expect(await refusal(["create", "--body-file", "absent.md", ...ASKED])).toContain("not be read")
  expect(await refusal(["create", "--branch", "other", ...ASKED])).toContain("on ql/paging already")
  const text = join(w.root, "private.md")
  await writeFile(text, "Pages.\n\n## Ship\n\nInternal\n")
  expect(await refusal(["create", "--body-file", text, ...ASKED])).toContain("private Ship section")
  await repo.write({ "src/paging.ts": "export const page = 2\n" })
  expect(await refusal(["create", ...ASKED])).toContain("changed after you approved")
  expect(await repo.git("rev-parse", "HEAD")).toBe(head)
  expect(await remoteBranch()).toBe("")
})

test("create at a factory's publish step tells the run its pull request exists", async () => {
  await repo.git("stash", "--quiet", "--include-untracked")
  await repo.git("switch", "--quiet", "main")
  await repo.write({ "check.sh": "grep -q fixed app.txt\n", "app.txt": "broken\n" })
  await repo.commit("the clock")
  await repo.git("push", "--quiet", "origin", "main")
  const started = await startTaskCmd(repo.ctx, ["Clock is off", "--factory", "ql/hotfix"])
  if (!started.ok) throw new Error(started.error.message)
  const { task: slug } = started.data as { task: string }
  const read = async () => (await loadTask(repo.ctx, repo.ref, slug)) as Task
  const run = async () => {
    const pinned = await readTaskFactoryRun(repo.ctx, (await read()).runtimeDir)
    if (!pinned) throw new Error("no factory run")
    return pinned
  }
  const agents = join((await read()).dir, "agents", "01-plan.md")
  const plan = await readFile(agents, "utf8")
  await writeFile(
    agents,
    plan.replace(/<!-- fill: on the same line[\s\S]*?-->/, "**Project checks:** `sh check.sh`"),
  )
  await repo.git("switch", "--quiet", "-c", "ql/clock")
  await repo.write({ "app.txt": "fixed\n" })
  await repo.commit("fix the clock")
  const step = async (event: "gate_approved" | "tasks_complete") => {
    const done = await advance(repo.ctx, await read(), event)
    if (!done.ok) throw new Error(done.error.message)
  }
  if ((await read()).stage === "plan") await step("gate_approved")
  await step("tasks_complete")
  const attemptId = (await run()).executingAttemptId ?? ""
  const inside = agentAt(slug)
  const checked = await factoryCmd(await inside, ["complete", "--attempt", attemptId])
  if (!checked.ok) throw new Error(checked.error.message)
  const input = async (inputId: string, event: ReducerInput["event"]) => {
    const done = await advance(repo.ctx, await read(), {
      expectedRevision: (await run()).revision,
      inputId,
      event,
    })
    if (!done.ok) throw new Error(JSON.stringify(done))
  }
  const review = (await run()).executingAttemptId ?? ""
  await input("review", { type: "stage.completed", attemptId: review })
  const waiting = await run()
  const attempt = waiting.attempts.find((each) => each.attemptId === review)
  const final = attempt?.gates.find((gate) => gate.kind === "approve")
  if (!attempt || !final) throw new Error("no final gate")
  await input("final", {
    type: "gate.decided",
    decision: "approved",
    decidedBy: "app",
    gateKey: {
      runId: waiting.runId,
      attemptId: review,
      gateId: final.gateId,
      revisionDigest: final.revisionDigest,
      candidateDigest: attempt.candidate?.combinedDigest ?? null,
    },
  })
  expect(stagePublication(await run())).toBe(true)

  ctx = await inside
  // Words from before the publish step opened are not about its pull request.
  const early = await shipCmd(ctx, ["create", ...ASKED])
  expect(early).toMatchObject({
    ok: false,
    error: { message: expect.stringContaining("too long") },
  })
  ctx = await agentAt(slug)
  gh.odd({ hidden: true })
  const made = await shipCmd(ctx, ["create", ...ASKED])
  expect(made).toMatchObject({ ok: true, data: { created: true, url: FAKE_PULL_URL } })
  expect(stagePublication(await run())).toBe(false)
  expect(
    (await run()).attempts.flatMap((each) => each.gates).find((gate) => gate.kind === "publish"),
  ).toMatchObject({ state: "done" })
}, 60_000)

test("pr leave and pr merged record the person's decision and nothing without their words", async () => {
  await writePullRequestRecord(ctx, task, {
    url: FAKE_PULL_URL,
    number: 412,
    state: "open",
    head: "abc",
    base: "main",
    branch: "ql/paging",
    checks: [{ name: "CI", state: "failing" }],
    threads: [],
    changesRequested: true,
    reviewers: [],
    stats: null,
    readAt: Date.now(),
  } as never)
  const said = async (args: string[]) => {
    const result = await prCmd(ctx, args)
    return result.ok ? "" : result.error.message
  }
  expect(await said(["leave"])).toContain("Only the person leaves")
  expect(await said(["merged"])).toContain("Only the person marks")
  expect(await said(["merged", "--force", ...ASKED])).toContain("usage")
  expect((await pullRequestLife(ctx, task))?.waiting.left).toBe(false)
  expect(await prCmd(ctx, ["leave", ...ASKED])).toMatchObject({ ok: true, data: { left: true } })
  expect((await pullRequestLife(ctx, task))?.waiting.left).toBe(true)

  expect((await landingView(ctx, task))?.state).toBe("landing")
  expect(await prCmd(ctx, ["merged", ...ASKED])).toMatchObject({
    ok: true,
    data: { landing: { state: "landed", how: "person" } },
  })
  expect((await landingView(ctx, task))?.state).toBe("landed")
  expect(await readFile(join(task.dir, "01-plan.md"), "utf8")).toContain("stage: shipped")
})
