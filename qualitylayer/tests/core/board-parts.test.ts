// What a large change on the Board holds on to: a start goes on where the server stopped, and a part starts
// only from code that is there, in a checkout that is there.

import { afterAll, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { changeBoard } from "../../src/core/board/actions.ts"
import { boardStartOf } from "../../src/core/board/card-session.ts"
import { dispatchBoard, type Launcher } from "../../src/core/board/dispatch.ts"
import { stopDropped } from "../../src/core/board/drop-stop.ts"
import { addIdeas, readIdeas } from "../../src/core/board/ideas-file.ts"
import { dropPart } from "../../src/core/board/ledger-actions.ts"
import { linkedTask } from "../../src/core/board/progress.ts"
import type { RemoteBoardBridge } from "../../src/core/board/remote-bridge.ts"
import { readLedger, transact } from "../../src/core/board/store.ts"
import type { BoardAction } from "../../src/core/board/types.ts"
import { inspectInboxTask } from "../../src/core/inbox/inbox.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import { appendEvent, createTask, patchReadme, registerProject } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { processRunTurnBoundary } from "../../src/server/plan-handover-drain.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(() => Promise.all(worlds.map((w) => w.cleanup())))

const LEAD =
  "---\nworkerRole: foreman\ndescription: Builds.\nx-qualitylayer: { uses: ql/builder, allowOverride: true }\n---\nYou build.\n"
const FACTORY = (setup: string) => `schemaVersion: "0.2.0"
name: Ours
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer: { profile: 1, kind: task, setup: 'echo ${setup} >> setup.log' }
blueprint:
  worker: lead
  start: { to: implement }
  stages:
    implement: { worker: lead, prompt: Build it., outputs: The change., to: verify, x-qualitylayer: { surface: build } }
    verify:
      worker: lead
      prompt: Prove it.
      outputs: The proof.
      gates: { final: { prompt: Look at it., outputs: Approve., x-qualitylayer: { kind: approve, final: true } } }
      to:
        - { stage: implement, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Approved., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: verify }
`

const change = async ({ ctx, ref }: Repo, action: BoardAction) => {
  const changed = await changeBoard(ctx, ref, action, { name: "You" })
  if (!changed.ok) throw Error(changed.error.message)
  return changed.data
}

/** A whole with its parts on the Board of `repo`, and the person's approval of its Plan. */
async function approvedWhole(repo: Repo, parts: string) {
  const whole = await repo.task("Move to the new bank")
  await change(repo, { op: "link-task", ref: `${repo.ref.id}~${whole.slug}` })
  const added = await addIdeas(repo.ctx, repo.ref, readIdeas(parts), { name: "codex" })
  if (!added.ok) throw Error(added.error.message)
  return async () => {
    await patchReadme(repo.ctx, whole, { stage: "implement" })
    const decided = { event: "gate_decided", target: "01-plan.md", decision: "approved" }
    await appendEvent(repo.ctx, whole, decided)
  }
}

const GONE = { pid: 2 ** 22 + 1, processStart: "0", pidDomain: "gone", knownBy: "host" } as const

/** An agent start as the run registry keeps it; one key is one run. `fails` says why a start did not work. */
function launcher({ ctx }: Repo, fails: () => string | undefined = () => undefined) {
  const runs = new Map<string, RunRecord>()
  const launch: Launcher = async ({ agent, purpose, cwd = "", idempotencyKey }) => {
    const made = createRun(ctx.home, { agent, purpose, cwd, sourceCheckout: cwd, idempotencyKey })
    const error = fails()
    const run = updateRun(ctx.home, made.id, made.generation, {
      // Its host process is gone, so a stop ends it here without one to talk to.
      ...(error ? { status: "failed", error } : { status: "running", host: GONE }),
    })
    runs.set(run.idempotencyKey, run)
    return run
  }
  return { runs, launch }
}

/** What each step of a start leaves behind: the Board saved, a part's copy, its task, its setup. */
const STEPS = [/board\.json$/, /workspace\.json$/, /"event":"task_created"/, /setup-done$/]

/** The server stops for good right after this step: nothing else reaches the disk. */
function stopping(ctx: Ctx, step: RegExp) {
  const power = { off: false }
  const guard =
    <A extends unknown[], R>(action: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      if (power.off) throw Error("stopped")
      const done = await action(...args)
      if (args.some((arg) => typeof arg === "string" && step.test(arg.trim()))) power.off = true
      return done
    }
  const { fs, git } = ctx
  const stops: Ctx = {
    ...ctx,
    git: { ...git, run: guard(git.run.bind(git)) },
    fs: {
      ...fs,
      writeFile: guard(fs.writeFile.bind(fs)),
      append: guard(fs.append.bind(fs)),
      mkdir: guard(fs.mkdir.bind(fs)),
      atomicWrite: guard(fs.atomicWrite.bind(fs)),
    },
  }
  return { ctx: stops, power }
}

const card = async ({ ctx, ref }: Repo, id: string) => {
  const found = (await readLedger(ctx, ref)).cards.find((each) => each.id === id)
  if (!found) throw Error(`no ${id}`)
  return found
}

test("a part's start goes on where the server stopped: one copy, one setup, one agent, no second approval", async () => {
  const w = await world({ offline: true })
  worlds.push(w)
  const app = await w.repo("app")
  const own = (setup: string) => ({
    ".qualitylayer/factories/ours/factory.yaml": FACTORY(setup),
    ".qualitylayer/factories/ours/workers/lead/worker.md": LEAD,
  })
  await app.write(own("main"))
  await app.commit("factory")
  await app.git("switch", "-q", "-c", "release")
  await app.write(own("release"))
  await app.commit("another setup")
  await app.git("switch", "-q", "main")
  const parts =
    "- { title: Speak to the new bank, partOf: B-1 }\n- { title: Write to both, partOf: B-1 }"
  const approve = await approvedWhole(app, parts)
  await change(app, { op: "edit", id: "B-2", branch: "release", factory: { id: "local/ours" } })
  await approve()

  let broken: string | undefined = "no agent"
  const { runs, launch } = launcher(app, () => broken)
  for (const step of STEPS) {
    const { ctx, power } = stopping(app.ctx, step)
    const none: Launcher = () => Promise.reject(Error("stopped"))
    await dispatchBoard(ctx, app.ref, none).catch(() => {})
    expect(power.off).toBe(true)
  }
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(await card(app, "B-2")).toMatchObject({ state: "failed", error: "no agent" })
  expect(runs.size).toBe(1)

  // The next one plans meanwhile. It was approved with the other one, whatever stopped in between.
  broken = undefined
  await change(app, { op: "retry", id: "B-2" })
  // Its agent is up when the server stops: the same run is found again.
  const { ctx, power } = stopping(app.ctx, /never/)
  const up: Launcher = async (...start) => {
    const run = await launch(...start)
    power.off = true
    return run
  }
  await dispatchBoard(ctx, app.ref, up).catch(() => {})
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(runs.size).toBe(2)
  const next = await linkedTask(app.ctx, app.ref, (await card(app, "B-3")).task ?? "")
  if (!next) throw Error("no task")
  expect(next).toMatchObject({ stage: "plan", gateMode: "verify-only" })
  await patchReadme(app.ctx, next, { stage: "implement" })

  // Then the same copy, with what its setup made, takes the agent that did not start before.
  await dispatchBoard(app.ctx, app.ref, launch)
  const part = await card(app, "B-2")
  expect(part).toMatchObject({ state: "active", stage: "implement", status: "Building" })
  const task = await linkedTask(app.ctx, app.ref, part.task ?? "")
  const copies = (await app.git("worktree", "list", "--porcelain")).match(/^worktree /gm)
  expect(copies).toHaveLength(3)
  const copy = task?.repoRoot ?? ""
  // The commands that name it work where the whole is watched.
  for (const name of [part.task, task?.slug])
    expect(await inspectInboxTask(app.ctx, name)).toMatchObject({ data: { dir: task?.dir } })
  expect(await Bun.file(join(copy, "setup.log")).text()).toBe("release\n")
  expect(await readdir(join(copy, "docs", "plans"))).toHaveLength(1)
  const run = [...runs.values()].find(({ cwd }) => cwd === copy)
  expect(run && boardStartOf(run)).toEqual({ project: app.ref.id, card: "B-2" })
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(runs.size).toBe(3)

  // Dropped while its start was under way, it does not start again once no start is known: neither one the
  // server stopped in, nor one another machine never received, nor one that machine could not start.
  const unknown = { status: "unknown", error: "lost" } as const
  let answer: Awaited<ReturnType<RemoteBoardBridge["lookup"]>> = unknown
  let sent = 0
  const remote: RemoteBoardBridge = {
    preflight: async () => ({ connected: true, apiVersion: 1, checkout: "/app" }),
    dispatch: async () => {
      sent++
      return unknown
    },
    lookup: async () => answer,
    status: async () => null,
  }
  const dropStarting = (machine?: string) =>
    transact(app.ctx, app.ref, async (db) => {
      const starting = db.cards.find(({ id }) => id === "B-3")
      if (!starting) throw Error("no B-3")
      delete starting.task
      starting.state = machine ? "failed" : "scheduled"
      const claim = { root: app.dir, key: "board:lost", agent: "codex", attempted: true }
      db.claims["B-3"] = { ...claim, ...(machine ? { machine } : {}) }
      dropPart(db, starting, "The old bank stays.", 1)
    })
  const pass = () => dispatchBoard(app.ctx, app.ref, launch, undefined, remote)
  for (const [machine, found] of [
    [undefined, unknown],
    ["mini", null],
    ["mini", { status: "failed", key: "board:lost", error: "no agent" }],
  ] as const) {
    answer = unknown
    await dropStarting(machine)
    if (machine) {
      await pass()
      expect(await card(app, "B-3")).toMatchObject({ state: "failed" })
    }
    answer = found
    await pass()
    expect(await card(app, "B-3")).toMatchObject({ state: "idea", dropped: "The old bank stays." })
    const { claims, activity } = await readLedger(app.ctx, app.ref)
    expect(claims).not.toHaveProperty("B-3")
    expect(JSON.stringify(activity)).not.toContain("Retrying start for B-3")
  }
  await pass()
  expect([sent, runs.size]).toEqual([0, 3])
}, 60_000)

test("a part waits for code that is not here yet, and builds in a checkout that is", async () => {
  const w = await world({ offline: true })
  worlds.push(w)
  const [app, web] = [await w.repo("app"), await w.repo("web")]
  // The first checkout of the other repository is gone, and the shared one is registered by several at once.
  const gone = join(w.root, "web-old")
  await web.git("worktree", "add", "-q", gone)
  const roots = [gone, web.dir, ...["a", "b", "c", "d"].map((name) => join(w.root, name))]
  await registerProject(web.ctx, { ...web.ref, root: gone })
  await web.git("worktree", "remove", gone)
  await Promise.all(roots.map((root) => registerProject(web.ctx, { ...web.ref, root })))
  const { paths } = await Bun.file(join(w.home, "projects", web.ref.id, "project.json")).json()
  expect(paths.toSorted()).toEqual(roots.toSorted())
  // Another Board had a card of the same number and title there. Its work shipped; this part's did not.
  const theirs = { id: "B-4", start: "board:other~B-4:1" }
  const other = await createTask(web.ctx, web.ref, "Show it", { title: "Show it", board: theirs })
  await patchReadme(web.ctx, other, { stage: "shipped" })
  await web.commit("their part")

  const approve = await approvedWhole(
    app,
    `
- { id: bank, title: Speak to the new bank, partOf: B-1 }
- { title: Write to both, after: bank, partOf: B-1 }
- { title: Show it, repository: ${web.ref.id}, partOf: B-1 }
`,
  )
  await approve()
  const { launch } = launcher(app)
  await dispatchBoard(app.ctx, app.ref, launch)
  const page = await card(app, "B-4")
  expect(page.state).toBe("active")
  expect(page.task).toStartWith(`${web.ref.id}~`)
  expect(page.task).not.toBe(`${web.ref.id}~${other.slug}`)

  // The bank part was merged on the host; the host cannot be reached, so nothing here holds it.
  const bank = await linkedTask(app.ctx, app.ref, (await card(app, "B-2")).task ?? "")
  if (!bank) throw Error("no task")
  const git = (...args: string[]) => app.ctx.git.run(bank.repoRoot, args)
  await Bun.write(join(bank.repoRoot, "bank.ts"), "export {}\n")
  await git("add", "bank.ts")
  await git("commit", "-q", "-m", "bank")
  const approvedHead = (await git("rev-parse", "HEAD")).stdout.trim()
  await app.git("remote", "add", "origin", join(w.root, "unreachable.git"))
  await app.git("update-ref", "refs/remotes/origin/main", "main")
  await patchReadme(app.ctx, bank, { stage: "shipped" })
  const landing = {
    ...{ approvedHead: "0".repeat(40), base: "main", branch: null, approvals: [] },
    ...{ change: { committed: true, open: {} }, landed: { how: "pull-request", at: Date.now() } },
  }
  await Bun.write(join(bank.runtimeDir, "landing.json"), JSON.stringify(landing))
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(await card(app, "B-3")).toMatchObject({
    state: "scheduled",
    status: "Waits for Speak to the new bank on main",
  })
  // Merged as another commit, and its copy is removed: the request's own commit says that it is here.
  await app.git("merge", "-q", "--ff-only", approvedHead)
  const url = "https://github.com/acme/app/pull/1"
  const pull = { url, state: "merged", base: "main", mergeCommit: approvedHead }
  await Bun.write(join(bank.runtimeDir, "pull-request.json"), JSON.stringify(pull))
  await app.git("worktree", "remove", "--force", bank.repoRoot)
  await dispatchBoard(app.ctx, app.ref, launch)
  const both = await linkedTask(app.ctx, app.ref, (await card(app, "B-3")).task ?? "")
  expect(await readdir(both?.repoRoot ?? "")).toContain("bank.ts")

  // A merge brought the shipped document along; the copy its agent works in says it is open again.
  const shown = await linkedTask(app.ctx, app.ref, page.task ?? "")
  if (!shown) throw Error("no task")
  await patchReadme(app.ctx, shown, { stage: "shipped" })
  const plan = `docs/plans/${shown.slug}/01-plan.md`
  await web.write({ [plan]: await Bun.file(join(shown.repoRoot, plan)).text() })
  await patchReadme(app.ctx, shown, { stage: "implement" })
  const session = { agent: "codex", phase: "implement", state: "busy", checkout: shown.repoRoot }
  await Bun.write(join(shown.runtimeDir, "session.json"), JSON.stringify(session))
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(await card(app, "B-4")).toMatchObject({ stage: "implement" })
}, 60_000)

test("a dropped part keeps no agent, whenever it is dropped, and the next card plans", async () => {
  const w = await world({ offline: true })
  worlds.push(w)
  const app = await w.repo("app")
  await (await approvedWhole(app, "- { title: Speak to the new bank, partOf: B-1 }"))()
  const late = "- { title: Delete the old data, partOf: B-1 }"
  const added = await addIdeas(app.ctx, app.ref, readIdeas(late), { name: "codex" })
  if (!added.ok) throw Error(added.error.message)
  // Only the late part plans: the other one stays out of the way.
  await transact(app.ctx, app.ref, async (db) => {
    const other = db.cards.find(({ id }) => id === "B-2")
    if (other) dropPart(db, other, "Not now.", 1)
  })
  const { runs, launch } = launcher(app)
  const drop = () =>
    transact(app.ctx, app.ref, async (db) => {
      const part = db.cards.find(({ id }) => id === "B-3")
      if (part) dropPart(db, part, "The old data stays.", 1)
    })
  const running = () =>
    [...runs.values()].filter(({ id }) => readRun(app.ctx.home, id)?.status === "running").length

  // Its Plan was approved for a fresh build, and it is dropped before its planner hands over.
  await change(app, { op: "start", id: "B-3" })
  await dispatchBoard(app.ctx, app.ref, launch)
  const first = await card(app, "B-3")
  const [planner] = runs.values()
  if (!planner || !first.task) throw Error("no planner")
  const requestedAt = new Date().toISOString()
  updateRun(app.ctx.home, planner.id, planner.generation, {
    pendingHandover: { mode: "fresh", task: first.task, requestedAt },
  })
  await drop()
  // Taken back while that planner is being stopped, it starts anew instead of going on with it.
  await change(app, { op: "start", id: "B-3" })
  expect(await card(app, "B-3")).toMatchObject({ state: "scheduled" })
  await stopDropped(app.ctx, app.ref, first)
  const builds: string[] = []
  await processRunTurnBoundary(app.ctx, planner.id, async ({ idempotencyKey }) => {
    builds.push(idempotencyKey)
    return planner
  })
  expect([running(), builds]).toEqual([0, []])

  // Dropped again while its new agent comes up: that one is stopped as soon as it is there.
  await dispatchBoard(app.ctx, app.ref, async (...start) => {
    await drop()
    return launch(...start)
  })
  expect([runs.size, running()]).toEqual([2, 0])
  expect(await card(app, "B-3")).toMatchObject({ state: "active", stage: "plan" })

  await change(app, { op: "create", title: "Show the balance", agent: "codex" })
  await change(app, { op: "start", id: "B-4" })
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(await card(app, "B-4")).toMatchObject({ state: "active" })
}, 60_000)

test("a part starts only from a commit that holds what another computer shipped", async () => {
  const w = await world({ offline: true })
  worlds.push(w)
  const app = await w.repo("app")
  const hub = join(w.root, "hub.git")
  await app.git("init", "-q", "--bare", hub)
  await app.git("remote", "add", "origin", hub)
  await app.git("push", "-q", "origin", "main")
  // The other computer built the bank part on a branch of its own, and only it has the commit.
  await app.git("switch", "-q", "-c", "bank")
  await app.write({ "bank.ts": "export {}\n" })
  const shippedCommit = await app.commit("bank")
  await app.git("switch", "-q", "main")

  const approve = await approvedWhole(
    app,
    "- { id: bank, title: Speak to the new bank, partOf: B-1 }\n- { title: Write to both, after: bank, partOf: B-1 }",
  )
  await approve()
  await transact(app.ctx, app.ref, async (db) => {
    const bank = db.cards.find(({ id }) => id === "B-2")
    const there = { machine: "mini", repoId: "app-0123456789ab", checkout: "/build/app" }
    const remote = { ...there, task: "app-0123456789ab~bank", branch: "main", shippedCommit }
    Object.assign(bank ?? {}, { state: "shipped", remote: { ...remote, landed: true } })
    db.revision++
  })
  const { launch } = launcher(app)
  await dispatchBoard(app.ctx, app.ref, launch)
  expect(await card(app, "B-3")).toMatchObject({
    state: "scheduled",
    status: "Waits for Speak to the new bank on origin/main",
  })

  // Squashed into main on the host: the main here stays behind, and its branch is gone.
  const tree = `${shippedCommit}^{tree}`
  const squashed = (await app.git("commit-tree", tree, "-p", "main", "-m", "bank (#1)")).trim()
  await app.git("push", "-q", "origin", `${squashed}:refs/heads/main`)
  await dispatchBoard(app.ctx, app.ref, launch)
  const both = await linkedTask(app.ctx, app.ref, (await card(app, "B-3")).task ?? "")
  expect(await readdir(both?.repoRoot ?? "")).toContain("bank.ts")
}, 60_000)
