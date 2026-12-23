// Opening a shipped task never waits for GitHub: its page answers at once with the pull request
// marked pending, one lookup runs in the background however many pages ask meanwhile, and the page
// hears of the answer as a `task-changed` event. The real fixture process holds its response until
// every pending read has returned, so the test does not depend on the runner's scheduling speed.

import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api.ts"
import {
  cachePullRequest,
  dropPullRequestCache,
  PULL_REQUEST_CACHE_ENTRIES,
  pullRequestCacheSize,
  startPullRequestPoll,
} from "../../src/server/pull-request-poll.ts"
import { Hub, type StreamEvent } from "../../src/server/watch.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { FAKE_PULL_URL, pullJson } from "../helpers/fakeGh.ts"
import { writeFleet } from "../helpers/fleet.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
})

afterAll(() => repo?.cleanup())

async function bounded<T>(pending: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("PR fixture did not reach its boundary")), 8_000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

test("a shipped task opens at once with its pull request pending, and the answer arrives as an event", async () => {
  const bin = join(repo.root, "held-gh")
  mkdirSync(bin)
  const release = join(bin, "release")
  const started = join(bin, "started")
  const executable = fakeExecutable(
    bin,
    "gh",
    `
import { existsSync, writeFileSync } from "node:fs"
if (process.argv[2] !== "pr" || process.argv[3] !== "view") process.exit(1)
writeFileSync(${JSON.stringify(started)}, "started")
while (!existsSync(${JSON.stringify(release)})) await Bun.sleep(10)
console.log(${JSON.stringify(JSON.stringify(pullJson()))})
`,
  )
  const children: Bun.Subprocess[] = []
  let views = 0
  const spawn = Bun.spawn
  const env = { ...repo.env, PATH: `${bin}${delimiter}${repo.env.PATH}` }
  const ctx = realCtx({ env, cwd: repo.repo })
  const fleet = await writeFleet(ctx, 8)
  const shipped = fleet.find((f) => f.step === "shipped")
  if (shipped === undefined) throw new Error("no shipped task in the fleet")
  const hub = new Hub()
  const events: StreamEvent[] = []
  const unsubscribe = hub.subscribe((event) => events.push(event))
  const stop = startPullRequestPoll(ctx, hub)
  dropPullRequestCache()
  const observe = spyOn(Bun, "spawn").mockImplementation(((...args: unknown[]) => {
    const child = Reflect.apply(spawn, Bun, args)
    const command = args[0]
    if (Array.isArray(command) && command[0] === executable) {
      children.push(child)
      if (command[1] === "pr" && command[2] === "view") views++
    }
    return child
  }) as typeof Bun.spawn)
  try {
    const prOf = async () => {
      const detail = await taskDetail(ctx, shipped.id)
      if (!detail.ok) throw new Error(detail.error.message)
      return detail.data.shipped?.pr ?? null
    }
    const first = await bounded(prOf())
    expect(first?.pending).toBe(true)
    // Pages that ask while the lookup runs join it: one `gh pr view` in all.
    const during = await bounded(Promise.all([prOf(), prOf(), prOf()]))
    expect(during.every((pr) => pr?.pending === true)).toBe(true)
    await bounded(
      (async () => {
        while (!existsSync(started)) await Bun.sleep(10)
      })(),
    )
    expect(views).toBe(1)
    expect(children[0]?.exitCode).toBeNull()
    expect(events.some((e) => e.type === "task-changed")).toBe(false)
    writeFileSync(release, "release")
    const heard = Date.now()
    while (!events.some((e) => e.type === "task-changed") && Date.now() - heard < 8_000)
      await Bun.sleep(50)
    expect(events.some((e) => e.type === "task-changed")).toBe(true)
    const after = await prOf()
    expect(after?.pending).toBeUndefined()
    expect(after?.url).toBe(FAKE_PULL_URL)
    expect(views).toBe(1)
  } finally {
    stop()
    unsubscribe()
    writeFileSync(release, "release")
    try {
      await bounded(Promise.all(children.map((child) => child.exited)))
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill()
      await Promise.all(children.map((child) => child.exited))
      observe.mockRestore()
    }
  }
})

test("caching an answer again for the same task does not grow the cache", () => {
  dropPullRequestCache()
  cachePullRequest("/tasks/a", null, 0)
  cachePullRequest("/tasks/a", null, 1)
  cachePullRequest("/tasks/b", null, 2)
  expect(pullRequestCacheSize()).toBe(2)
  for (let n = 0; n < PULL_REQUEST_CACHE_ENTRIES; n++) cachePullRequest(`/tasks/${n}`, null, 3)
  expect(pullRequestCacheSize()).toBe(PULL_REQUEST_CACHE_ENTRIES)
  dropPullRequestCache()
})

test("the pull request cache holds at most 500 entries and the guard's drop empties it", () => {
  dropPullRequestCache()
  for (let n = 0; n < PULL_REQUEST_CACHE_ENTRIES + 20; n++) cachePullRequest(`/tasks/${n}`, null, 0)
  expect(pullRequestCacheSize()).toBe(PULL_REQUEST_CACHE_ENTRIES)
  dropPullRequestCache()
  expect(pullRequestCacheSize()).toBe(0)
})
