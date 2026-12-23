import { expect, test } from "bun:test"
import { readRun as readReview, writeRun } from "../../src/core/review/cross-runs.ts"
import { wakeReviewed } from "../../src/core/review/review-wake.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { err } from "../../src/ctx.ts"
import { ReviewWatch } from "../../src/server/review-watch.ts"
import { admitted } from "../helpers/admission.ts"
import { world } from "../helpers/lastingWorld.ts"

/** A planner whose turn has ended while a review worker, a real process here, reads its Plan. */
async function resting() {
  const w = await world()
  const repo = await w.repo("review-watch")
  const ctx = admitted(repo.ctx)
  const task = await repo.task("Add a version flag")
  const run = createRun(w.home, {
    agent: "claude-code",
    cwd: repo.dir,
    nativeSession: "planner",
    purpose: { kind: "task", task: `${task.repoId}~${task.slug}` },
    idempotencyKey: "resting-planner",
  })
  const caller = { pid: process.pid, nativeStart: "0", processStart: "0", pidDomain: "test" }
  const row = {
    generation: run.generation,
    nativeSession: "planner",
    caller: { ...caller, knownBy: "lead" as const },
    lead: true,
  }
  const at = new Date(Date.now() - 1000).toISOString()
  updateRun(w.home, run.id, run.generation, {
    status: "running",
    task: `${task.repoId}~${task.slug}`,
    lastPrompt: { generation: run.generation, sequence: 1 },
    eventSequence: 2,
    runEvents: [
      { ...row, sequence: 1, at, event: "UserPromptSubmit" },
      { ...row, sequence: 2, at, event: "Stop", accepted: true },
    ],
  })
  const worker = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"])
  const started = Date.now() - 500
  const review = {
    point: "plan" as const,
    by: "codex" as const,
    name: "Codex",
    model: "gpt-6.3-astra",
    state: "running" as const,
    started,
    pid: worker.pid,
  }
  await writeRun(ctx, task, review)
  const kill = async () => {
    worker.kill("SIGKILL")
    await worker.exited
  }
  return { w, ctx, task, run, review, kill }
}

test("a review worker that is killed wakes the waiting agent once", async () => {
  const f = await resting()
  const watch = new ReviewWatch(f.ctx, 20)
  try {
    await watch.look(f.run.id)
    expect(await readPendingWakes(f.ctx, f.task)).toEqual([])
    await f.kill()
    const end = Date.now() + 20_000
    while ((await readPendingWakes(f.ctx, f.task)).length === 0 && Date.now() < end)
      await Bun.sleep(20)
    await Promise.all([watch.look(f.run.id), watch.look(f.run.id)])
    const wakes = await readPendingWakes(f.ctx, f.task)
    expect(wakes).toHaveLength(1)
    expect(wakes[0]?.prompt).toContain("The Plan review could not run")
  } finally {
    watch.stop()
    await f.w.cleanup()
  }
})

test("nobody is woken twice, without a licence, or for a review the agent saw end in its own turn", async () => {
  const f = await resting()
  const watch = new ReviewWatch(f.ctx, 20)
  try {
    await f.kill()
    const locked = new ReviewWatch({
      ...f.ctx,
      admission: {
        check: async () => err({ code: "licence_required", message: "", url: "" }),
        invalidate: () => {},
      },
    })
    await locked.look(f.run.id)
    locked.stop()
    expect(await readPendingWakes(f.ctx, f.task)).toEqual([])

    const ended = await readReview(f.ctx, f.task, "plan")
    expect(ended?.state).toBe("failed")
    if (!ended) return
    await writeRun(f.ctx, f.task, { ...ended, ended: Date.now() - 60_000 })
    await watch.look(f.run.id)
    expect(await readPendingWakes(f.ctx, f.task)).toEqual([])

    await writeRun(f.ctx, f.task, ended)
    await wakeReviewed(f.ctx, f.task, ended, "reviews/plan.md")
    await watch.look(f.run.id)
    expect(await readPendingWakes(f.ctx, f.task)).toHaveLength(1)
  } finally {
    watch.stop()
    await f.w.cleanup()
  }
})
