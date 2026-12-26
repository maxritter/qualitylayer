// The final approval of a review candidate the person chose: it counts for the finished review of exactly
// that commit. Real git and records in a temporary home.

import { afterAll, beforeEach, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readGate, saveDecision, settle } from "../../src/core/gate/gate.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { gateRevision } from "../../src/core/gate/revision.ts"
import { physical, readReviewWorktree } from "../../src/core/git/review-worktrees.ts"
import { advance } from "../../src/core/task/machine.ts"
import { appendEvent, type Task } from "../../src/core/task/store.ts"
import { approve, cleanWorlds, planned, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const ID = "0f6f3f0e-0000-4000-8000-000000000001"
const CODE = "a".repeat(64)
let w: World
let task: Task

/** The candidate as choosing it records it: the checkout's commit now. */
async function choose(): Promise<void> {
  const { common, ...found } = await readReviewWorktree(w.ctx, w.cwd)
  const row = {
    ...{ id: ID, choice: { ...found, shared: false }, selectedAt: 1, repo: task.repoId },
    common: common ?? (await physical(join(w.cwd, ".git"))),
    plan: await gateRevision(w.ctx, task, "01-plan.md"),
  }
  await writeFile(join(task.runtimeDir, "review-candidate.json"), JSON.stringify(row))
}

const judged = (result: "pass" | "fail") =>
  writeFile(
    join(task.runtimeDir, "verification.json"),
    JSON.stringify({
      id: "judge",
      revision: CODE,
      context: "c",
      iteration: 1,
      recovery: ID,
      result,
    }),
  )

beforeEach(async () => {
  w = await world()
  const approved = await approve(w, (await planned(w)).task.slug)
  task = unwrap(await advance(w.ctx, approved, "tasks_complete"))
  await appendEvent(w.ctx, task, { event: "verify_result", passed: true, iteration: 1 })
  await choose()
  await writeGate(w.ctx, task, {
    ...{ id: "candidate-review", target: "final", opened: 1, decision: "pending" },
    finalReview: { schema: 1, code: CODE, basis: "b" },
  })
})

const save = () => saveDecision(w.ctx, task, "approved", { by: "cockpit" })

test("is refused while its review has not passed", async () => {
  await judged("fail")
  const refused = await save()
  expect(!refused.ok && refused.error.message).toContain("Open the finished review")
  expect((await readGate(w.ctx, task))?.decision).toBe("pending")
  await judged("pass")
  expect((await save()).ok).toBe(true)
})

test("is not applied to another commit chosen since", async () => {
  await judged("pass")
  unwrap(await save())
  await w.git("commit", "-q", "--allow-empty", "-m", "later")
  await choose()
  const gate = await readGate(w.ctx, task)
  if (gate === null) throw new Error("No gate")
  const refused = await settle(w.ctx, task, gate, { app: true })
  expect(!refused.ok && refused.error.message).toContain("The approved candidate moved")
  expect((await readGate(w.ctx, task))?.settled).toBeUndefined()
})
