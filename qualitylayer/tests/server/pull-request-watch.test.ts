// Watch pull requests (Settings › Git and editor): the poll reads an open pull request every two
// minutes while the setting is on and not at all while it is off, and what it finds can wake the
// task's build session within core/ship/pr-wake.ts's limits. The `gh` is a script that answers from a
// file the test rewrites between two rounds; the session, the plan and the sending are the test's.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { leavePullRequest, pullRequestLife } from "../../src/core/ship/pr-life.ts"
import { readPullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { pendingWakes, WAKE_CAP, type WakeDeps } from "../../src/core/ship/pr-wake.ts"
import type { Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import {
  PULL_REQUEST_POLL_MS,
  pollPullRequests,
  pullRequestInterval,
  pullRequestRoundDue,
  startPullRequestPoll,
} from "../../src/server/pull-request-poll.ts"
import { Hub } from "../../src/server/watch.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { type FakePull, pullJson } from "../helpers/fakeGh.ts"
import { fleetHome } from "../helpers/fleet.ts"
import { memCtx } from "../helpers/memCtx.ts"

const FAILING: FakePull = { checks: [{ name: "CI · Linux", conclusion: "FAILURE" }] }

let cleanup: () => void | Promise<void>
let ctx: Ctx
let env: Record<string, string>
let cwd: string
let task: Task
let reads: () => number
let say: (pull: FakePull) => void
const sent: string[] = []

const RUN = { id: "run-1", agent: "claude-code" } as unknown as RunRecord
const deps = (over: Partial<WakeDeps> = {}): WakeDeps => ({
  place: async () => ({ say: "ready", run: RUN, stopped: false }),
  resume: async () => RUN,
  planLeft: async () => 70,
  send: async (_run, message) => {
    sent.push(message)
  },
  stop: async () => "stopped",
  ...over,
})

beforeAll(async () => {
  const home = await fleetHome(8)
  cleanup = home.cleanup
  cwd = home.repo
  const bin = join(home.root, "gh-bin")
  mkdirSync(bin)
  const answer = join(bin, "answer.json")
  const calls = join(bin, "calls.txt")
  writeFileSync(calls, "")
  say = (pull) => writeFileSync(answer, JSON.stringify(pullJson(pull)))
  say({})
  reads = () =>
    readFileSync(calls, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("pr view")).length
  fakeExecutable(
    bin,
    "gh",
    `
import { appendFileSync, readFileSync } from "node:fs"
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(calls)}, args.join(" ") + "\\n")
if (args[0] === "pr" && args[1] === "view") {
  console.log(readFileSync(${JSON.stringify(answer)}, "utf8"))
  process.exit(0)
}
process.exit(1)
`,
  )
  env = { ...home.env, PATH: `${bin}${delimiter}${home.env.PATH}` }
  ctx = realCtx({ env, cwd })
  const shipped = home.fleet.find((f) => f.step === "shipped")
  if (shipped === undefined) throw new Error("no shipped task in the fleet")
  task = shipped.task
}, 120_000)

afterAll(() => cleanup?.())

async function until(done: () => boolean) {
  const started = Date.now()
  while (!done() && Date.now() - started < 10_000) await Bun.sleep(20)
  expect(done()).toBe(true)
}

describe("when a round is due", () => {
  test("every two minutes, or the time a test gives the poll", () => {
    expect(PULL_REQUEST_POLL_MS).toBe(120_000)
    expect(pullRequestInterval(memCtx().ctx)).toBe(120_000)
    expect(pullRequestInterval(memCtx({ env: { QUALITYLAYER_TEAM_POLL_MS: "250" } }).ctx)).toBe(250)
    for (const given of ["0", "-5", "soon", ""])
      expect(pullRequestInterval(memCtx({ env: { QUALITYLAYER_TEAM_POLL_MS: given } }).ctx)).toBe(
        120_000,
      )
  })

  test("while Settings says to watch pull requests, with a window open or none; never when it is off", async () => {
    const mem = memCtx()
    mem.ctx.home = "/home/u/.qualitylayer"
    expect(await pullRequestRoundDue(mem.ctx)).toBe(true)
    await writeConfig(mem.ctx, { pullRequests: { watch: false } })
    expect(await pullRequestRoundDue(mem.ctx)).toBe(false)
    await writeConfig(mem.ctx, { pullRequests: { watch: true } })
    expect(await pullRequestRoundDue(mem.ctx)).toBe(true)
  })

  test("the poll reads on its own, stops reading when the switch goes off and reads again when it goes on", async () => {
    const timed = realCtx({ env: { ...env, QUALITYLAYER_TEAM_POLL_MS: "40" }, cwd })
    const stop = startPullRequestPoll(timed, new Hub())
    try {
      await until(() => reads() >= 2)
      await writeConfig(timed, { pullRequests: { watch: false } })
      // A round that was already running finishes; after it nothing more is read.
      await Bun.sleep(200)
      const quiet = reads()
      await Bun.sleep(300)
      expect(reads()).toBe(quiet)
      await writeConfig(timed, { pullRequests: { watch: true } })
      await until(() => reads() > quiet)
    } finally {
      stop()
    }
  })
})

describe("what a round keeps and does", () => {
  test("a conflict and the review that asked for changes are kept with the record", async () => {
    say({
      reviewDecision: "CHANGES_REQUESTED",
      mergeable: "CONFLICTING",
      reviews: [{ id: "R9", by: "anna", state: "CHANGES_REQUESTED" }],
    })
    await pollPullRequests(ctx, deps({ place: async () => ({ say: "skip", reason: "none" }) }))
    expect(await readPullRequestRecord(ctx, task)).toMatchObject({
      changesRequested: true,
      changesReview: "R9",
      conflicting: true,
    })
    // A conflict is something that waits on the person, with no failing check or thread beside it.
    say({ mergeable: "CONFLICTING" })
    await pollPullRequests(ctx, deps({ place: async () => ({ say: "skip", reason: "none" }) }))
    expect((await pullRequestLife(ctx, task))?.waiting).toMatchObject({
      conflict: true,
      failing: 0,
      threads: 0,
    })
    say({})
    await pollPullRequests(ctx, deps({ place: async () => ({ say: "skip", reason: "none" }) }))
    expect((await pullRequestLife(ctx, task))?.waiting.conflict).toBeUndefined()
  })

  test("a failing check wakes the waiting session once, however many rounds see it", async () => {
    const wakes = join(task.runtimeDir, "pull-request-wakes.json")
    await Bun.write(wakes, "")
    sent.length = 0
    say({ ...FAILING, head: "h-one" })
    expect(await pollPullRequests(ctx, deps())).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain("failing checks (CI · Linux)")
    expect(await pollPullRequests(ctx, deps())).toBe(false)
    expect(await pollPullRequests(ctx, deps())).toBe(false)
    expect(sent).toHaveLength(1)
    expect((await pullRequestLife(ctx, task))?.wake).toMatchObject({ state: "woken" })
  })

  test("a fourth wake-up in a day is shown instead, with the reason; the session hears nothing", async () => {
    sent.length = 0
    await Bun.write(join(task.runtimeDir, "pull-request-wakes.json"), "")
    for (let n = 1; n <= WAKE_CAP; n++) {
      say({ ...FAILING, head: `h-${n}` })
      await pollPullRequests(ctx, deps())
    }
    expect(sent).toHaveLength(WAKE_CAP)
    say({ ...FAILING, head: "h-4" })
    expect(await pollPullRequests(ctx, deps())).toBe(true)
    expect(sent).toHaveLength(WAKE_CAP)
    expect((await pullRequestLife(ctx, task))?.wake).toMatchObject({
      state: "skipped",
      reason: "Already woken 3 times in the last 24 hours",
    })
  })

  test("with the plan nearly used up the event is only shown", async () => {
    sent.length = 0
    await Bun.write(join(task.runtimeDir, "pull-request-wakes.json"), "")
    say({ ...FAILING, head: "h-low" })
    await pollPullRequests(ctx, deps({ planLeft: async () => 4 }))
    expect(sent).toEqual([])
    expect((await pullRequestLife(ctx, task))?.wake?.reason).toBe("The agent's plan has 4 % left")
  })

  test("a session that is busy or being typed in is not woken; it is when it waits", async () => {
    sent.length = 0
    await Bun.write(join(task.runtimeDir, "pull-request-wakes.json"), "")
    say({ ...FAILING, head: "h-busy" })
    await pollPullRequests(ctx, deps({ place: async () => ({ say: "wait" }) }))
    expect(sent).toEqual([])
    await pollPullRequests(ctx, deps())
    expect(sent).toHaveLength(1)
  })

  test("what the person chose to leave is not put to the agent, until something new comes", async () => {
    sent.length = 0
    await Bun.write(join(task.runtimeDir, "pull-request-wakes.json"), "")
    say({ ...FAILING, head: "h-left" })
    await pollPullRequests(ctx, deps({ place: async () => ({ say: "wait" }) }))
    expect((await leavePullRequest(ctx, task)).ok).toBe(true)
    await pollPullRequests(ctx, deps())
    expect(sent).toEqual([])
    expect((await pullRequestLife(ctx, task))?.waiting.left).toBe(true)
    say({ checks: [{ name: "Lint", conclusion: "FAILURE" }], head: "h-left-2" })
    await pollPullRequests(ctx, deps())
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain("Lint")
  })

  test("a round does not wait for a stopped agent to come up; the wake-up ends in the background and is not started twice", async () => {
    sent.length = 0
    const resumed: string[] = []
    let up = () => {}
    const comingUp = new Promise<void>((resolve) => {
      up = resolve
    })
    const slowDeps = deps({
      place: async () => ({
        say: "ready",
        run: { ...RUN, status: "stopped" } as unknown as RunRecord,
        stopped: true,
      }),
      resume: async (run) => {
        resumed.push(run.id)
        await comingUp
        return RUN
      },
    })
    await Bun.write(join(task.runtimeDir, "pull-request-wakes.json"), "")
    say({ checks: [{ name: "Slow", conclusion: "FAILURE" }], head: "h-slow" })
    // The agent takes minutes to load; the round is over at once and the claim is kept as sending.
    expect(await pollPullRequests(ctx, slowDeps)).toBe(true)
    expect(resumed).toEqual(["run-1"])
    expect(sent).toEqual([])
    // The next round finds the event claimed: no second resume.
    await pollPullRequests(ctx, slowDeps)
    expect(resumed).toEqual(["run-1"])
    up()
    await pendingWakes()
    expect(sent).toHaveLength(1)
    expect((await pullRequestLife(ctx, task))?.wake).toMatchObject({ state: "woken" })
  })

  test("a stopped session is resumed once for a failing check and then told; one that cannot be resumed is only shown", async () => {
    sent.length = 0
    const resumed: string[] = []
    const stopped = { ...RUN, status: "stopped" } as unknown as RunRecord
    const stoppedDeps = (over: Partial<WakeDeps> = {}) =>
      deps({
        place: async () => ({ say: "ready", run: stopped, stopped: true }),
        resume: async (run) => {
          resumed.push(run.id)
          return RUN
        },
        ...over,
      })
    await Bun.write(join(task.runtimeDir, "pull-request-wakes.json"), "")
    say({ checks: [{ name: "Build", conclusion: "FAILURE" }], head: "h-stopped" })
    await pollPullRequests(ctx, stoppedDeps())
    await pollPullRequests(ctx, stoppedDeps())
    expect(resumed).toEqual(["run-1"])
    expect(sent).toHaveLength(1)
    expect((await pullRequestLife(ctx, task))?.wake).toMatchObject({ state: "woken" })

    say({ checks: [{ name: "Build", conclusion: "FAILURE" }], head: "h-gone" })
    await pollPullRequests(
      ctx,
      stoppedDeps({ place: async () => ({ say: "skip", reason: "The session's record is gone" }) }),
    )
    expect(resumed).toHaveLength(1)
    expect(sent).toHaveLength(1)
    expect((await pullRequestLife(ctx, task))?.wake).toMatchObject({
      state: "skipped",
      reason: "The session's record is gone",
    })
  })
})
