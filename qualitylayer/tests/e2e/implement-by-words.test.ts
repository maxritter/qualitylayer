// "Implement this using QualityLayer" names no task: `build start` picks, in this repository, the
// one task whose Plan is approved and whose build no other session leads, and behaves as
// `build start --task <it>`. None or several is a refusal that names the moves, and starts nothing.
// Through the built binary, in a temp repository and a temp HOME, with a scripted agent that carries
// tasks to the Plan's approval.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { stopCockpitOf } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
afterEach(() => repo.cleanup())

/** The person's own build session, started in words. */
const BUILD = { CLAUDE_CODE_SESSION_ID: "build-session" }

async function approvedPlan(into: TmpRepo, title: string) {
  const task = await walkTaskTo(into, title, "plan-gate", undefined, ["--terminal"])
  expect((await approveInCockpit(into, { slug: task.slug })).json.ok).toBe(true)
  return task
}

/**
 * A repository with two Plans approved, "Version flag" first and "Help text" after it: walked
 * once, then restored as a copy for each test that needs the two waiting.
 */
const twoPlans = new Map<string, { first: string; second: string }>()
async function withTwoApprovedPlans(): Promise<{ first: string; second: string }> {
  repo = await cachedRepo("two-plans", async (fresh) => {
    const first = await approvedPlan(fresh, "Version flag")
    const second = await approvedPlan(fresh, "Help text")
    await stopCockpitOf(fresh)
    twoPlans.set("two-plans", { first: first.slug, second: second.slug })
  })
  const slugs = twoPlans.get("two-plans")
  if (slugs === undefined) throw new Error("the two approved Plans left no tasks")
  return slugs
}

/** The facts of a build reply that must not differ between the two ways to start it. */
const shape = (json: Record<string, unknown>) => ({
  ok: json.ok,
  task: json.task,
  phase: json.phase,
  status: json.status,
})

/** The moves a refusal names, as text. */
const movesOf = (json: Record<string, unknown>): string =>
  JSON.stringify((json.error as { missing?: unknown } | undefined)?.missing ?? json.error ?? null)

describe("build start without a task", () => {
  test("with one approved Plan waiting it is build start --task for it", async () => {
    repo = await tmpRepo()
    const { slug } = await approvedPlan(repo, "Version flag")
    const words = await repo.run(["build", "start", "--json"], { env: BUILD })
    expect(words.json).toMatchObject({ ok: true, task: slug, phase: "implement" })
    // The very same reply as naming the task, in a session that is already building it.
    const named = await repo.run(["build", "start", "--json", "--task", slug], { env: BUILD })
    expect(shape(words.json)).toEqual(shape(named.json))
    expect(words.json.stop).toBeUndefined()
  }, 180_000)

  test("with two it names both builds and starts neither", async () => {
    const { first, second } = await withTwoApprovedPlans()
    const asked = await repo.run(["build", "start", "--json"], { env: BUILD })
    expect(asked.json.ok).toBe(false)
    expect(asked.json.phase).toBeUndefined()
    const moves = movesOf(asked.json)
    expect(moves).toContain(`qualitylayer build start --task ${first}`)
    expect(moves).toContain(`qualitylayer build start --task ${second}`)
    expect(moves).toContain("Version flag")
    expect(moves).toContain("Help text")
    // Neither build started: both still wait.
    for (const slug of [first, second]) {
      const status = await repo.run(["status", "--task", slug])
      expect(status.json.task).toMatchObject({ stage: "implement" })
    }
    const again = await repo.run(["build", "start", "--json"], { env: BUILD })
    expect(again.json.ok).toBe(false)
  }, 240_000)
})
