import { expect, test } from "bun:test"
import { join } from "node:path"
import { clearWorkingRecords, workingDirectory } from "../../src/core/git/working-records.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { isArchived, setArchived } from "../../src/core/task/archive.ts"
import { bindSession, keyOf } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import { createTask, readEvents, readmeFrontmatter } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { answerUpgradeWorld } from "../helpers/answer-upgrade.ts"
import { memCtx } from "../helpers/memCtx.ts"

for (const fault of [null, "busy", "unwritable"] as const) {
  for (const action of ["follow_up", "restore", "clear"] as const) {
    test(`${action}: ${fault ?? "healthy"} optional working journal preserves action authority`, async () => {
      const mem = memCtx()
      const repo = await resolveRepo(mem.ctx)
      if (!repo.ok) throw new Error("fixture repository unavailable")
      let task = await createTask(mem.ctx, repo.data, `journal ${action} ${fault ?? "control"}`)
      for (const event of ["gate_approved", "tasks_complete", "gate_approved"] as const) {
        const step = await advance(mem.ctx, task, event)
        if (!step.ok) throw new Error(step.error.message)
        task = step.data
        if (action !== "follow_up") break
      }
      const directory = workingDirectory(mem.ctx)
      await mem.ctx.fs.mkdir(directory)
      await mem.ctx.fs.atomicWrite(
        join(directory, "index.json"),
        JSON.stringify({ version: 1, records: [], objects: {} }),
      )
      if (action === "restore") await setArchived(mem.ctx, task, true)
      let attempts = 0
      const withLock: Ctx["fs"]["withLock"] = async (path, body, options) => {
        if (path === join(directory, ".metadata.lock")) {
          attempts++
          expect(options?.waitMs).toBe(10)
          if (fault) throw new Error(fault === "busy" ? "journal busy" : "journal EACCES")
        }
        return mem.ctx.fs.withLock(path, body, options)
      }
      const ctx = { ...mem.ctx, fs: { ...mem.ctx.fs, withLock } }
      if (action === "follow_up") {
        const result = await advance(ctx, task, "follow_up")
        expect(result.ok).toBe(true)
        expect((await readmeFrontmatter(ctx, task)).stage).toBe("implement")
        expect(
          (await readEvents(ctx, task)).filter((event) => event.event === "follow_up"),
        ).toHaveLength(1)
      } else if (action === "restore") {
        await setArchived(ctx, task, false)
        expect(await isArchived(ctx, task)).toBe(false)
        expect((await readmeFrontmatter(ctx, task)).stage).toBe("implement")
      } else if (fault) {
        await expect(clearWorkingRecords(ctx, task)).rejects.toThrow(
          fault === "busy" ? "journal busy" : "journal EACCES",
        )
      } else {
        await clearWorkingRecords(ctx, task)
      }
      expect(attempts).toBe(1)
    })
  }
}

test("a task that ends lets its session go", async () => {
  for (const last of ["gate_approved", "user_abandoned"] as const) {
    const w = await answerUpgradeWorld({ CLAUDE_CODE_SESSION_ID: "ending-session" })
    await bindSession(w.ctx, w.task)
    const note = join(
      ...[w.ctx.home, "projects", w.repo.id, "sessions", `${keyOf("ending-session")}.json`],
    )
    let task = w.task
    for (const event of ["gate_approved", "tasks_complete", last] as const) {
      expect(await w.ctx.fs.exists(note)).toBe(true)
      const step = await advance(w.ctx, task, event)
      if (!step.ok) throw new Error(step.error.message)
      task = step.data
    }
    expect(await w.ctx.fs.exists(note)).toBe(false)
  }
})
