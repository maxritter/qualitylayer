// After the final approval the conversation goes on until the change lands (issue 227, 12.9). A
// problem found before it lands comes back through `plan amend`: any shipped task reopens
// at Implement once the amendment holds; a refused or empty amendment leaves it shipped, and a merged
// pull request's follow-up is a new task.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { amendPlan } from "../../src/core/gate/amend.ts"
import { type GateFile, pendingDecision, readGate } from "../../src/core/gate/gate.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { shippedPayload } from "../../src/core/next/ship.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { landingPath } from "../../src/core/ship/landing.ts"
import { advance } from "../../src/core/task/machine.ts"
import { listTasks, readEvents } from "../../src/core/task/store.ts"
import { taskBuild, ticked } from "../helpers/taskBuild.ts"

const NOTE = "end-to-end tests on staging found the version printed twice"
const CARDS = "agents/02-implement.md"

/** A build approved and shipped, with no pull request. */
async function shipped() {
  const w = await taskBuild()
  await w.write(CARDS, ticked(await w.read(CARDS), "T1", "T2", "T3"))
  const verified = await advance(w.ctx, w.task, "tasks_complete")
  if (!verified.ok) throw new Error(verified.error.message)
  const approved = await advance(w.ctx, verified.data, "gate_approved")
  if (!approved.ok) throw new Error(approved.error.message)
  expect(approved.data.stage).toBe("shipped")
  const repo = await resolveRepo(w.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  const reload = async () => {
    const found = (await listTasks(w.ctx, repo.data)).find((t) => t.slug === w.task.slug)
    if (found === undefined) throw new Error("task is gone")
    return found
  }
  return { ...w, task: await reload(), reload }
}

const unticked = (cards: string, id: string) => cards.replace(`- [x] ${id} `, `- [ ] ${id} `)

describe("a shipped task without a pull request", () => {
  test("while it lands, its reply keeps the conversation going and names the way back in", async () => {
    const w = await shipped()
    await w.ctx.fs.mkdir(w.task.runtimeDir)
    await w.ctx.fs.atomicWrite(
      landingPath(w.task),
      `${JSON.stringify({ approvedHead: "a".repeat(40), base: "main", branch: null, approvals: [], landed: null })}\n`,
    )
    const reply = await shippedPayload(w.ctx, w.task)
    expect(reply).toMatchObject({ task: w.task.slug, done: true })
    expect(reply.message).toContain("the change has not landed yet")
    expect(reply.message).toContain("on their words")
    expect(reply.message).toContain(`qualitylayer plan amend --task ${w.task.slug}`)
    expect(reply.message).toContain("Approve change")
  })

  test("a task shipped before the landing record is closed and points to a follow-up", async () => {
    const w = await shipped()
    const reply = await shippedPayload(w.ctx, w.task)
    expect(reply.message).toContain("the task is closed")
    expect(reply.message).toContain("Start a follow-up")
  })

  test("a card unticked after the approval reopens the build at Implement", async () => {
    const w = await shipped()
    await w.write(CARDS, unticked(await w.read(CARDS), "T3"))
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    if (!amended.ok) throw new Error(amended.error.message)
    expect(amended.data.lines).toEqual([`- T3 (amended): ${NOTE}`])
    expect((await w.reload()).stage).toBe("implement")
    const events = (await readEvents(w.ctx, w.task)).map((e) => e.event)
    expect(events).toContain("plan_amended")
    expect(events).toContain("follow_up")
  })

  test("the approval before a reopened build no longer answers for the new version", async () => {
    const w = await shipped()
    await writeGate(w.ctx, w.task, {
      id: "earlier",
      target: "final",
      opened: 1,
      decision: "approved",
      decided: 2,
      settled: true,
      settledAt: 2,
    } as Parameters<typeof writeGate>[2])
    await w.write(CARDS, unticked(await w.read(CARDS), "T3"))
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    if (!amended.ok) throw new Error(amended.error.message)
    // Verify's verbs give way to a decision that still has to be applied; this one is history.
    expect(await pendingDecision(w.ctx, { ...(await w.reload()), stage: "verify" })).toBeNull()
    // Version 15 left no mark on the approval: the task's events say it was reopened.
    const { reopened: _mark, ...unmarked } = (await readGate(w.ctx, w.task)) as GateFile
    await writeGate(w.ctx, w.task, unmarked)
    for (const stage of ["implement", "verify"] as const)
      expect(await pendingDecision(w.ctx, { ...(await w.reload()), stage })).toBeNull()
  })

  test("an amendment that changes nothing leaves the task shipped", async () => {
    const w = await shipped()
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    if (!amended.ok) throw new Error(amended.error.message)
    expect(amended.data.lines).toEqual([])
    expect((await w.reload()).stage).toBe("shipped")
    expect((await readEvents(w.ctx, w.task)).map((e) => e.event)).not.toContain("follow_up")
  })

  test("a stale shipped caller cannot undo an already reopened amendment", async () => {
    const w = await shipped()
    await w.write(CARDS, unticked(await w.read(CARDS), "T3"))
    const first = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    expect(first.ok).toBe(true)
    expect((await w.reload()).stage).toBe("implement")

    // A second command may have resolved the task before the first acquired its lock.
    const second = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    expect(second.ok).toBe(true)
    expect((await w.reload()).stage).toBe("implement")
    expect((await readEvents(w.ctx, w.task)).filter((e) => e.event === "follow_up")).toHaveLength(1)
  })

  test("a concurrent refused amendment cannot roll back the successful reopen", async () => {
    const w = await shipped()
    await w.write(CARDS, unticked(await w.read(CARDS), "T3"))
    const results = await Promise.all([
      amendPlan(w.ctx, w.task, { by: "agent", note: NOTE }),
      amendPlan(w.ctx, w.task, { by: "agent", note: "   " }),
    ])
    expect(results.map((result) => result.ok)).toEqual([true, false])
    expect((await w.reload()).stage).toBe("implement")
    expect((await readEvents(w.ctx, w.task)).filter((e) => e.event === "follow_up")).toHaveLength(1)
  })

  test("a pending closing record is still Verify rather than a completed build", async () => {
    const w = await shipped()
    await w.ctx.fs.mkdir(w.task.runtimeDir)
    await w.ctx.fs.writeFile(join(w.task.runtimeDir, "closing-pending"), "pending\n")
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    expect(amended.ok).toBe(true)
    expect((await w.reload()).stage).toBe("verify")
    expect((await readEvents(w.ctx, w.task)).filter((e) => e.event === "follow_up")).toHaveLength(0)
  })

  test("a refused amendment leaves the task shipped", async () => {
    const w = await shipped()
    await w.write(CARDS, unticked(await w.read(CARDS), "T3"))
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: "   " })
    expect(amended.ok).toBe(false)
    expect((await w.reload()).stage).toBe("shipped")
  })

  test("after a merged pull request the follow-up is a new task", async () => {
    const w = await shipped()
    await w.ctx.fs.mkdir(w.task.runtimeDir)
    await w.ctx.fs.writeFile(
      join(w.task.runtimeDir, "pull-request.json"),
      `${JSON.stringify({ url: "https://github.com/o/r/pull/1", state: "merged" })}\n`,
    )
    await w.write(CARDS, unticked(await w.read(CARDS), "T3"))
    const amended = await amendPlan(w.ctx, w.task, { by: "agent", note: NOTE })
    expect(amended.ok).toBe(false)
    if (!amended.ok) expect(amended.error.message).toContain("a follow-up is a new task")
    expect((await w.reload()).stage).toBe("shipped")
  })
})
