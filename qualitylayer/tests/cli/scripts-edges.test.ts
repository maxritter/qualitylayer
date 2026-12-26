// Edges of the commands scripts use that the main suites leave out: `tasks --cost` beside a v11 plan,
// and `task start --title` without words. Temporary repository and home in memory; the commands are
// called directly.

import { beforeEach, describe, expect, test } from "bun:test"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { costRows } from "../../src/cli/commands/tasks.ts"
import type { Entry } from "../../src/core/find/scan.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { memCtx } from "../helpers/memCtx.ts"

let mem: ReturnType<typeof memCtx>
beforeEach(() => {
  mem = memCtx({ env: { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1" } })
})

const entry = (over: Partial<Entry>): Entry => ({
  answers: "app",
  task: "t",
  id: "repo-000000000000~t",
  step: "plan",
  title: "T",
  flow: "current",
  status: "plan",
  shipped: null,
  path: "/repo/docs/plans/t",
  touched: [],
  created: 1,
  readonly: false,
  ...over,
})

describe("tasks --cost beside a v11 plan", () => {
  // A v11 plan has no agent records to read. Rejects counting it as pending, which would make the
  // reply say `complete: false` for ever, however often the script asks again.
  test("a v11 plan has no cost, is never read and never pending", async () => {
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("no repository")
    let reads = 0
    const read = async () => {
      reads++
      throw new Error("a v11 plan must not be read")
    }
    const v11 = entry({ task: "old-plan", id: "repo~old-plan", flow: "v11", step: null })
    const alone = await costRows(mem.ctx, repo.data, [v11], { budgetMs: 0, read })
    expect(alone).toMatchObject({ complete: true, pending: 0 })
    expect(alone.tasks.map((row) => row.cost)).toEqual([null])

    const current = entry({ task: "new-task", id: "repo~new-task" })
    const both = await costRows(mem.ctx, repo.data, [current, v11], { budgetMs: 0, read })
    expect(both).toMatchObject({ complete: false, pending: 1 })
    expect(both.tasks.map((row) => [row.task, row.cost])).toEqual([
      ["new-task", null],
      ["old-plan", null],
    ])
    expect(reads).toBe(0)
  })
})

describe("task start --title", () => {
  // Rejects a task titled "true" (the flag read as a switch) or titled with nothing.
  test("--title without words is refused with the usage, and no task is made", async () => {
    for (const args of [
      ["Add CSV export", "--title"],
      ["Add CSV export", "--title", "   "],
    ]) {
      const result = await taskCmd(mem.ctx, ["start", ...args])
      expect([args.join(" "), result.ok]).toEqual([args.join(" "), false])
      if (!result.ok) expect(result.error.message).toContain("--title")
    }
    expect(await mem.ctx.fs.exists(`${mem.ctx.home}/projects`)).toBe(false)
  })
})
