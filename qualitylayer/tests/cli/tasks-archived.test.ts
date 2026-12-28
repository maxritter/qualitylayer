// `tasks` and `find` leave out what was archived, as the App's lists do, and say how to see it. A
// script's --json keeps every task, an archived one marked.

import { beforeEach, expect, test } from "bun:test"
import { findCmd, tasksCmd } from "../../src/cli/commands/tasks.ts"
import type { Entry } from "../../src/core/find/scan.ts"
import { ensureFinalReview } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { createTask } from "../../src/core/task/store.ts"
import type { Result } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

let mem: ReturnType<typeof memCtx>
beforeEach(async () => {
  mem = memCtx({ env: { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1" } })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  for (const title of [
    "Rate limit for the login page",
    "Old experiment with the dark login page",
  ]) {
    const task = await createTask(mem.ctx, repo.data, title)
    if (title.startsWith("Old")) await setArchived(mem.ctx, task, true)
  }
})

function told(result: Result<unknown>, key: "tasks" | "results") {
  if (!result.ok) throw new Error(result.error.message)
  const entries = (result.data as Record<string, Entry[]>)[key] ?? []
  return { text: result.terminalText ?? "", marked: entries.map((e) => [e.status, e.archived]) }
}

for (const [name, key, call, again] of [
  ["tasks", "tasks", (more: string[]) => tasksCmd(mem.ctx, more), "qualitylayer tasks"],
  [
    "tasks --cost",
    "tasks",
    (more: string[]) => tasksCmd(mem.ctx, ["--cost", ...more]),
    "qualitylayer tasks --cost",
  ],
  [
    "find",
    "results",
    (more: string[]) => findCmd(mem.ctx, ["login page", ...more]),
    'qualitylayer find "login page"',
  ],
] as const)
  test(`${name} shows archived tasks only with --all`, async () => {
    const usual = told(await call([]), key)
    expect(usual.text).toContain("Rate limit for the login page")
    expect(usual.text).not.toContain("Old experiment")
    expect(usual.text).toEndWith(`\n\n1 archived task not shown: ${again} --all`)

    const all = told(await call(["--all"]), key)
    expect(all.text).toContain("Old experiment")
    expect(all.text).toContain('"status": "archived"')
    expect(all.text).not.toContain("not shown")

    // What a script reads is the same either way, and each stage stays what it was.
    expect(usual.marked).toEqual(all.marked)
    expect(usual.marked).toContainEqual(["plan", undefined])
    expect(usual.marked).toContainEqual(["plan", true])
  })

test("tasks --cost reads the shown tasks first and counts only those as pending", async () => {
  const get = (name: string) =>
    name === "QUALITYLAYER_COST_BUDGET_MS" ? "0" : mem.ctx.env.get(name)
  const ctx = { ...mem.ctx, env: { ...mem.ctx.env, get } }
  const usual = await tasksCmd(ctx, ["--cost"])
  if (!usual.ok) throw new Error(usual.error.message)
  expect(usual.terminalText).toContain("pending: 1")
  expect(usual.data).toMatchObject({ complete: false, pending: 2 })
  const all = await tasksCmd(ctx, ["--cost", "--all"])
  expect(all.ok && all.terminalText).toContain("pending: 2")
})

test("tasks --status archived lists them without --all", async () => {
  const { text } = told(await tasksCmd(mem.ctx, ["--status", "archived"]), "tasks")
  expect(text).toContain("Old experiment")
  expect(text).not.toContain("Rate limit")
})

test("an open task says what it waits for in Home's words, not the Plan's status", async () => {
  const f = await verifyFixture()
  await f.judge()
  await writeAgentVerify(f)
  if (!(await ensureFinalReview(f.ctx, await f.reload()))) throw new Error("Missing Review")
  for (const [key, listed] of [
    ["tasks", await tasksCmd(f.ctx, [])],
    ["results", await findCmd(f.ctx, [f.task.title])],
  ] as const) {
    const { text, marked } = told(listed, key)
    expect(text).toContain('"status": "Approve the result')
    // A script still reads the Plan's status.
    expect(marked).toEqual([["approved", undefined]])
  }
})
