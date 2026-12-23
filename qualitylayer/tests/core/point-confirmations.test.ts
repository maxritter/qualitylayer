// The Plan's Done means points as the page lists them: one item that holds the points, each point a
// child the person comments on, none of them counted as open or blocking.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { flattenItems, openCount } from "../../src/core/items.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { taskPage } from "../../src/core/task/items.ts"
import { createTask } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { planWithDoneMeans, replaceBody } from "../helpers/taskDocs.ts"

test("the Plan's Done means points are listed for comments and never counted as open", async () => {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("no repo")
  const task = await createTask(mem.ctx, repo.data, "Teams integration")
  const path = join(task.dir, "01-plan.md")
  await mem.ctx.fs.writeFile(
    path,
    replaceBody(
      await mem.ctx.fs.readFile(path),
      planWithDoneMeans([
        "Company connection works",
        "Notifications stay private",
        "Preferences persist",
      ]),
    ),
  )
  const items = (await taskPage(mem.ctx, task, null)).items
  const points = items.find((i) => i.id === "plan:done:1")?.children ?? []
  expect(points.map((point) => point.what)).toEqual([
    "Company connection works",
    "Notifications stay private",
    "Preferences persist",
  ])
  expect(points.every((point) => point.uncounted && !point.blocking)).toBe(true)
  expect(points.every((point) => point.answer === undefined)).toBe(true)
  expect(openCount(items)).toBe(0)
  expect(
    flattenItems(items).filter((point) => point.kind === "done" && !point.children),
  ).toHaveLength(3)
})
