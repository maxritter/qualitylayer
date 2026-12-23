// Verification's rounds, read from the task's own events: when the build was delivered, and the
// judge runs a task or a small change gets. No clock: minutes never stop a build.

import { describe, expect, test } from "bun:test"
import { resolveRepo } from "../../src/core/paths.ts"
import { fixRoundsOf } from "../../src/core/task/stages.ts"
import { createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { deliveryOf, verifyBudget } from "../../src/core/verify-budget.ts"
import { memCtx } from "../helpers/memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_FIRST_LOOK,
  TASK_PLAN_AGENTS,
  TASK_PLAN_SMALL,
} from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const MIN = 60_000

describe("deliveryOf", () => {
  const ev = (ts: number, event: string, from?: string, to?: string) => ({ ts, event, from, to })

  test("no delivery before the last task is ticked", () => {
    expect(deliveryOf([ev(0, "gate_approved", "plan", "implement")])).toBeNull()
  })

  test("the first completion is the delivery; later completions do not move it", () => {
    const events = [
      ev(10, "tasks_complete", "implement", "verify"),
      ev(20 * MIN, "verify_result"),
      ev(30 * MIN, "tasks_complete", "implement", "verify"),
    ]
    expect(deliveryOf(events)).toBe(10)
  })

  test("a human-only or moved-on completion delivers too", () => {
    expect(deliveryOf([ev(7, "work_deferred", "implement", "verify")])).toBe(7)
  })

  test("a request that sends the change back to the build starts its own delivery", () => {
    const events = [
      ev(10, "tasks_complete", "implement", "verify"),
      ev(15, "gate.decided", "verify", "implement"),
    ]
    expect(deliveryOf(events)).toBeNull()
    expect(deliveryOf([...events, ev(30, "tasks_complete", "implement", "verify")])).toBe(30)
  })

  test("a follow-up on the shipped task starts its own delivery", () => {
    const events = [
      ev(10, "tasks_complete", "implement", "verify"),
      ev(15, "gate_approved", "verify", "shipped"),
      ev(20, "follow_up", "shipped", "implement"),
      ev(30, "tasks_complete", "implement", "verify"),
    ]
    expect(deliveryOf(events)).toBe(30)
  })
})

describe("fixRoundsOf", () => {
  const failed = (budgeted = true) => ({ event: "verify_result", passed: false, budgeted })
  const passed = { event: "verify_result", passed: true, budgeted: true }

  test("the first judgement is no round: three failed judgements record two completed fixes", () => {
    expect(fixRoundsOf([])).toMatchObject({ done: 0 })
    expect(fixRoundsOf([failed()])).toMatchObject({ judgeRuns: 1, done: 0 })
    expect(fixRoundsOf([failed(), failed()])).toMatchObject({ done: 1 })
    expect(fixRoundsOf([failed(), failed(), failed()])).toMatchObject({ done: 2 })
  })

  test("an environment block spends no round, and a pass closes them", () => {
    expect(fixRoundsOf([failed(), failed(false), failed()]).done).toBe(1)
    expect(fixRoundsOf([failed(), failed(), passed, failed()])).toMatchObject({
      judgeRuns: 1,
      done: 0,
    })
  })

  test("a round the person asked retains its own historical counter", () => {
    const spent = [failed(), failed(), failed()]
    expect(fixRoundsOf([...spent, { event: "fix_round_asked", by: "user" }])).toMatchObject({
      asked: 1,
    })
    expect(
      fixRoundsOf([...spent, failed(), { event: "fix_round_asked" }, { event: "fix_round_asked" }]),
    ).toMatchObject({ asked: 2, done: 3 })
    expect(fixRoundsOf([...spent, { event: "fix_round_retry", by: "cockpit" }]).asked).toBe(0)
  })

  test("the person's amendment resets the count and the asked rounds; the agent's does not", () => {
    const spent = [failed(), failed(), failed(), { event: "fix_round_asked" }]
    expect(fixRoundsOf([...spent, { event: "plan_amended", by: "agent" }]).judgeRuns).toBe(3)
    expect(fixRoundsOf([...spent, { event: "plan_amended", by: "user" }])).toMatchObject({
      judgeRuns: 0,
      asked: 0,
    })
    expect(fixRoundsOf([...spent, { event: "plan_amended", by: "user" }, failed()]).judgeRuns).toBe(
      1,
    )
  })
})

test("a task records failed judge runs without a fixed count limit", async () => {
  const f = await verifyFixture()
  const task = await f.reload()
  expect((await verifyBudget(f.ctx, task)).rounds).toEqual({ used: 0, limit: null })
  await f.judge(false)
  expect((await verifyBudget(f.ctx, await f.reload())).rounds.used).toBe(1)
})

test("a small change also has no fixed review count", async () => {
  const mem = memCtx()
  const found = await resolveRepo(mem.ctx)
  if (!found.ok) throw new Error("fixture repository missing")
  const created = await createTask(mem.ctx, found.data, "add a --since flag")
  await patchReadme(mem.ctx, created, { profile: "small" })
  const agents = `${created.dir}/agents/01-plan.md`
  await mem.ctx.fs.writeFile(
    agents,
    keepRequest(await mem.ctx.fs.readFile(agents), `${TASK_PLAN_AGENTS}\n${TASK_FIRST_LOOK}`),
  )
  const plan = `${created.dir}/01-plan.md`
  await mem.ctx.fs.writeFile(plan, replaceBody(await mem.ctx.fs.readFile(plan), TASK_PLAN_SMALL))
  const task = await loadTask(mem.ctx, found.data, created.slug)
  if (task === null) throw new Error("task missing")
  expect((await verifyBudget(mem.ctx, task)).rounds.limit).toBeNull()
})
