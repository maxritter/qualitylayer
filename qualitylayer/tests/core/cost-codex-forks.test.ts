import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { noteCostSession, taskCost } from "../../src/core/cost/index.ts"
import { offsetFile, readLedger } from "../../src/core/cost/ledger.ts"
import { allTokens } from "../../src/core/cost/prices.ts"
import { codexCalls } from "../../src/core/cost/transcripts.ts"
import { codexParser } from "../../src/core/cost/usage-parsers.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

// Codex 0.180.0 against a local Responses server with known usage. Resuming a legacy
// parent let spawn_agent fork twice, then exec resume continued the first child.
// Paginated spawn_agent and exec fork have different history. Keep only accounting
// and turn metadata, with short ids and no messages, instructions or tool calls.
const rollout = (name: string) =>
  readFileSync(join(import.meta.dir, "../fixtures/transcripts", `codex-fork-${name}.jsonl`), "utf8")

for (const [name, expected] of [
  ["main", [1012, 1014, 1016, 1012, 1014, 1016, 1018]],
  ["child", [2012, 2014, 2016, 2018, 2020]],
  ["nested", [3012]],
  ["paginated-main", [1012, 1014, 1016, 1018]],
  ["paginated-child", [2012, 2014, 2016, 2018]],
  ["base", [3012]],
  ["reference", [4012]],
] as const) {
  test(`Codex ${name} counts each response once in task and period usage`, () => {
    const text = rollout(name)
    const session = codexCalls(text)
    expect(session.id).toBe(name)
    expect(session.calls.map((c) => allTokens(c.tokens))).toEqual([...expected])
    // Older files can have only the cumulative events.
    const counts = text
      .split("\n")
      .filter((line) => !line.includes('"token_usage_record"'))
      .join("\n")
    expect(codexCalls(counts).calls.map((c) => allTokens(c.tokens))).toEqual([...expected])
    const parser = codexParser()
    for (const line of text.split("\n")) parser.chunk(line)
    expect(parser.finish()).toEqual(session.calls)
  })
}

test("only the child's receipt counts while its cumulative event is still unwritten", () => {
  const rows = rollout("child").split("\n")
  const first = rows.findIndex((line) => line.includes('"token_usage_record"'))
  const parser = codexParser()
  parser.chunk(rows.slice(0, first).join("\n"))
  const ancestor = rollout("main")
    .split("\n")
    .find((line) => line.includes('"token_usage_record"'))
  if (!ancestor) throw new Error("Missing parent receipt")
  parser.chunk(ancestor)
  expect(parser.finish()).toHaveLength(0)
  parser.chunk(rows.slice(first, first + 1).join("\n"))
  expect(parser.finish().map((c) => allTokens(c.tokens))).toEqual([2012])
  parser.chunk(rows.slice(first + 1, first + 2).join("\n"))
  expect(parser.finish()).toHaveLength(1)
})

async function legacyTask() {
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_THREAD_ID: "main" } })
  const task = {
    runtimeDir: `${ctx.home}/projects/p/tasks/t`,
    repoId: "p",
    slug: "t",
    stage: "plan",
  } as Task
  await noteCostSession(ctx, task)
  const path = (id: string) => `/home/test/.codex/sessions/rollout-${id}.jsonl`
  await fs.writeFile(path("main"), rollout("main"))
  return { ctx, fs, task, path }
}

test("a helper pays only for its own turns across incremental reads and resume", async () => {
  const { ctx, fs, task, path } = await legacyTask()
  const child = rollout("child").trimEnd().split("\n")
  const start = child.findIndex((s) => s.includes('"thread_id":"child"'))
  const resume = child.findIndex((s) => s.includes('"turn_id":"t3"'))
  await fs.writeFile(path("child"), `${child.slice(0, start).join("\n")}\n`)
  expect((await taskCost(ctx, task)).total.all).toBe(7102)
  await fs.append(path("child"), `${child.slice(start, resume).join("\n")}\n`)
  await fs.writeFile(path("nested"), rollout("nested"))
  expect((await taskCost(ctx, task)).total.all).toBe(7102 + 8060 + 3012)
  await fs.append(path("child"), `${child.slice(resume).join("\n")}\n`)
  const cost = await taskCost(ctx, task)
  expect(cost.steps[0]?.session?.all).toBe(7102)
  expect(cost.helpers.map((h) => h.all).sort((a, b) => a - b)).toEqual([3012, 10080])
  expect(cost.total.tokens).toEqual({
    input: 19332,
    cacheRead: 700,
    output: 162,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  })
  expect(cost.total.usd).toBeCloseTo((19332 * 0.75 + 700 * 0.075 + 162 * 4.5) / 1e6, 10)
  expect((await taskCost(ctx, task)).total.all).toBe(20194)
  expect(await readLedger(ctx)).toHaveLength(13)
})

test("re-reading a fork retires only its old copied ledger rows", async () => {
  const { ctx, fs, task, path } = await legacyTask()
  const child = rollout("child")
  // The old reader saw the whole cumulative stream and assigned ids 0 through 8.
  await fs.writeFile(path("child"), child.replace('"forked_from_id":"main",', ""))
  expect((await taskCost(ctx, task)).total.all).toBe(7102 + 14134)
  const offset = offsetFile(ctx, path("child"))
  const old = JSON.parse(await fs.readFile(offset))
  await fs.writeFile(offset, JSON.stringify({ ...old, reading: 3 }))
  await fs.writeFile(path("child"), child)
  expect((await taskCost(ctx, task)).total.all).toBe(7102 + 10080)
  expect(
    (await readLedger(ctx))
      .filter((row) => row.session === "child")
      .map((row) => row.call)
      .sort(),
  ).toEqual([4, 5, 6, 7, 8].map((n) => `codex:child:${n}`))
})
