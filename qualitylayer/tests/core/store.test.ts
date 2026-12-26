// A task folder that cannot be read is left out of the list; the others stay listed.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import {
  appendEvent,
  createTask,
  listTasks,
  loadTask,
  readEvents,
  readmePath,
} from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function twoTasks() {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  const healthy = await createTask(mem.ctx, repo.data, "add a --version flag")
  const broken = await createTask(mem.ctx, repo.data, "rename the config file")
  return { mem, repo: repo.data, healthy, broken }
}

test("a task whose document cannot be read drops out of the list and is reported once", async () => {
  const { mem, repo, healthy, broken } = await twoTasks()
  const unreadable = readmePath(broken)
  const failing = {
    ...mem.ctx,
    fs: {
      ...mem.ctx.fs,
      readFile: async (path: string) => {
        if (path === unreadable) throw new Error("EACCES: permission denied")
        return mem.ctx.fs.readFile(path)
      },
    },
  }
  const reported: string[] = []
  const tasks = await listTasks(failing, repo, (folder) => reported.push(folder))
  expect(tasks.map((task) => task.slug)).toEqual([healthy.slug])
  expect(reported).toEqual([broken.dir])
})

test("a task keeps the approval cadence Settings had when it started", async () => {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  await writeConfig(mem.ctx, { gateMode: "verify-only" })
  const started = await createTask(mem.ctx, repo.data, "add a --version flag")
  expect(started.gateMode).toBe("verify-only")
  await writeConfig(mem.ctx, { gateMode: "two-gates" })
  expect((await loadTask(mem.ctx, repo.data, started.slug))?.gateMode).toBe("verify-only")
  const board = await createTask(mem.ctx, repo.data, "board card", { board: { id: "B-1" } })
  await writeConfig(mem.ctx, { gateMode: "autonomous" })
  expect((await loadTask(mem.ctx, repo.data, board.slug))?.gateMode).toBe("two-gates")
})

test("a line torn by a crash hides none of the events after it", async () => {
  const { mem, healthy } = await twoTasks()
  const before = await readEvents(mem.ctx, healthy)
  await mem.ctx.fs.append(join(healthy.runtimeDir, "events.ndjson"), '{"event":"gate_dec\n')
  await appendEvent(mem.ctx, healthy, { event: "verify_ready", round: 1 })
  const events = await readEvents(mem.ctx, healthy)
  expect(events).toHaveLength(before.length + 1)
  expect(events.at(-1)?.event).toBe("verify_ready")
})
