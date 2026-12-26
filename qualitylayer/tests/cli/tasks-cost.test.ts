// `qualitylayer tasks --json` and `tasks --cost`: the shape a script reads, and each task's cost,
// active time and tokens within a bound the command owns. Temporary repository and home.

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { costRows } from "../../src/cli/commands/tasks.ts"
import { taskCost } from "../../src/core/cost/index.ts"
import { scan } from "../../src/core/find/scan.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { advance } from "../../src/core/task/machine.ts"
import { createTask } from "../../src/core/task/store.ts"
import { run } from "../../src/main.ts"
import { admitted } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"

type Reply = { ok: boolean; [key: string]: unknown }

/** The command through `run`, as `--json` prints it: the envelope and the exit code. */
function through(ctx: ReturnType<typeof memCtx>["ctx"]) {
  const written: string[] = []
  const stdout = spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk))
    return true
  })
  return {
    async json(args: string[], within: typeof ctx = ctx): Promise<{ code: number; reply: Reply }> {
      written.length = 0
      const code = await run([...args, "--json"], admitted(within))
      return { code, reply: JSON.parse(written.join("")) as Reply }
    },
    done: () => stdout.mockRestore(),
  }
}

let cli: ReturnType<typeof through>
let mem: ReturnType<typeof memCtx>
beforeEach(() => {
  mem = memCtx({ env: { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1" } })
  cli = through(mem.ctx)
})
afterEach(() => cli.done())

async function repoOf() {
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  return repo.data
}

const DAY = 86_400_000

/** A Claude Code session of this task, from the suite's transcript fixture, under the fake home. */
async function recorded(
  task: { runtimeDir: string },
  id: string,
  model = "claude-opus-5-5",
): Promise<void> {
  await mem.ctx.fs.writeFile(
    `${task.runtimeDir}/cost-sessions.json`,
    JSON.stringify([{ agent: "claude-code", id, at: 1 }]),
  )
  const body = readFileSync(
    join(import.meta.dir, "..", "fixtures", "transcripts", "claude/s1.jsonl"),
  )
    .toString()
    .replaceAll("msg_", `${id}_`)
    .replaceAll("claude-opus-5-5", model)
  await mem.ctx.fs.writeFile(`/home/test/.claude/projects/-repo/${id}.jsonl`, body)
}

describe("tasks --cost", () => {
  async function twoTasks() {
    const repo = await repoOf()
    const older = await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    mem.clock.set(mem.clock.now() + 60_000)
    const newer = await createTask(mem.ctx, repo, "Fix the pager crash", { title: "Pager crash" })
    await recorded(older, "s1")
    await recorded(newer, "s2")
    return { repo, older, newer }
  }

  test("each task has its step and its cost, active time and tokens; the reply is complete", async () => {
    const { repo, older, newer } = await twoTasks()

    const { code, reply } = await cli.json(["tasks", "--cost"])

    expect(code).toBe(0)
    expect(reply).toMatchObject({ complete: true, pending: 0 })
    const tasks = reply.tasks as { id: string; step: string; cost: Record<string, number> | null }[]
    expect(tasks.map((t) => t.id)).toEqual([`${repo.id}~${newer.slug}`, `${repo.id}~${older.slug}`])
    for (const row of tasks) {
      expect(row.step).toBe("plan")
      expect(Object.keys(row.cost ?? {}).sort()).toEqual(["active_ms", "tokens", "usd"])
      expect(row.cost?.usd).toBeGreaterThan(0)
      expect(row.cost?.active_ms).toBeGreaterThan(0)
      expect(row.cost?.tokens).toBeGreaterThan(0)
    }
    // The fixture's calls: the same figures for the two tasks, each from its own records.
    expect(tasks[0]?.cost).toEqual(tasks[1]?.cost)
  })

  test("with a limit of zero no task is read: cost is null and every task is pending", async () => {
    await twoTasks()
    const zero = {
      ...mem.ctx,
      env: {
        ...mem.ctx.env,
        get: (name: string) =>
          name === "QUALITYLAYER_COST_BUDGET_MS" ? "0" : mem.ctx.env.get(name),
      },
    }

    const { code, reply } = await cli.json(["tasks", "--cost"], zero)

    expect(code).toBe(0)
    expect(reply).toMatchObject({ complete: false, pending: 2 })
    const tasks = reply.tasks as { step: string; cost: unknown }[]
    expect(tasks.map((t) => t.cost)).toEqual([null, null])
    expect(tasks.map((t) => t.step)).toEqual(["plan", "plan"])
  })

  test("the clock is checked between two tasks: the newest is read, the rest wait", async () => {
    const { repo, older, newer } = await twoTasks()
    const entries = await scan(mem.ctx, repo)
    const reads: string[] = []
    const read = async (ctx: typeof mem.ctx, task: Parameters<typeof taskCost>[1]) => {
      reads.push(task.slug)
      // Reading the newest takes 21 seconds on the test clock; nothing waits for real.
      mem.clock.set(mem.clock.now() + 21_000)
      return taskCost(ctx, task)
    }
    const out = await costRows(mem.ctx, repo, entries, { budgetMs: 20_000, read })
    expect(reads).toEqual([newer.slug])
    expect(out).toMatchObject({ complete: false, pending: 1 })
    expect(out.tasks.map((t) => [t.task, t.cost === null])).toEqual([
      [newer.slug, false],
      [older.slug, true],
    ])
    // Running it again continues: a second pass with time to spare reads what was left.
    const again = await costRows(mem.ctx, repo, entries, { budgetMs: 20_000 })
    expect(again).toMatchObject({ complete: true, pending: 0 })
  })

  test("--since leaves out an older task, as it does for tasks without --cost", async () => {
    const repo = await repoOf()
    const old = await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    await recorded(old, "s1")
    mem.clock.set(mem.clock.now() + 2 * DAY)
    const fresh = await createTask(mem.ctx, repo, "Fix the pager crash", { title: "Pager crash" })
    await recorded(fresh, "s2")

    const day = await cli.json(["tasks", "--cost", "--since", "1d"])
    expect((day.reply.tasks as { task: string }[]).map((t) => t.task)).toEqual([fresh.slug])
    // Without a period it is the last 30 days; with a longer one the older task is back.
    expect(((await cli.json(["tasks", "--cost"])).reply.tasks as unknown[]).length).toBe(2)
    mem.clock.set(mem.clock.now() + 40 * DAY)
    expect(((await cli.json(["tasks", "--cost"])).reply.tasks as unknown[]).length).toBe(0)
    expect(
      ((await cli.json(["tasks", "--cost", "--since", "60d"])).reply.tasks as unknown[]).length,
    ).toBe(2)
  })

  test("a task with a model QualityLayer cannot price has no usd, and keeps its time and tokens", async () => {
    const repo = await repoOf()
    const task = await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    await recorded(task, "s1", "model-without-a-price")

    const { reply } = await cli.json(["tasks", "--cost"])

    const [row] = reply.tasks as { cost: { usd: unknown; active_ms: number; tokens: number } }[]
    expect(row?.cost.usd).toBeNull()
    expect(row?.cost.active_ms).toBeGreaterThan(0)
    expect(row?.cost.tokens).toBeGreaterThan(0)
    expect(reply).toMatchObject({ complete: true, pending: 0 })
  })

  test("a task with no agent records has a cost of nothing, not a missing one", async () => {
    const repo = await repoOf()
    await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    const { reply } = await cli.json(["tasks", "--cost"])
    const [row] = reply.tasks as { cost: { active_ms: number; tokens: number } | null }[]
    expect(row?.cost).toMatchObject({ active_ms: 0, tokens: 0 })
  })

  test("--status and --since still apply, and tasks without --cost has no cost field", async () => {
    const repo = await repoOf()
    await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    const plain = await cli.json(["tasks"])
    expect(plain.reply).not.toHaveProperty("complete")
    expect((plain.reply.tasks as Record<string, unknown>[])[0]).not.toHaveProperty("cost")
    const none = await cli.json(["tasks", "--cost", "--status", "shipped"])
    expect(none.reply).toMatchObject({ tasks: [], complete: true, pending: 0 })
  })
})

describe("tasks --json", () => {
  test("each task has its id, slug, title, step, status and creation time", async () => {
    const repo = await repoOf()
    const first = await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    mem.clock.set(mem.clock.now() + 60_000)
    const second = await createTask(mem.ctx, repo, "Fix the pager crash", {
      title: "Pager crash",
      type: "bugfix",
    })
    const moved = await advance(mem.ctx, second, "gate_approved")
    expect(moved.ok).toBe(true)

    const { code, reply } = await cli.json(["tasks"])

    expect(code).toBe(0)
    const tasks = reply.tasks as Record<string, unknown>[]
    // Newest first.
    expect(tasks.map((t) => t.task)).toEqual([second.slug, first.slug])
    expect(tasks[0]).toMatchObject({
      id: `${repo.id}~${second.slug}`,
      task: second.slug,
      title: "Pager crash",
      step: "implement",
      status: "implement",
      flow: "current",
      shipped: null,
      created: second.created,
    })
    expect(tasks[1]).toMatchObject({
      id: `${repo.id}~${first.slug}`,
      task: first.slug,
      title: "CSV export",
      step: "plan",
      status: "plan",
      created: first.created,
    })
  })

  test("the fields a script already read stay where they were", async () => {
    const repo = await repoOf()
    await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    const { reply } = await cli.json(["tasks"])
    const [entry] = reply.tasks as Record<string, unknown>[]
    for (const field of [
      "answers",
      "task",
      "title",
      "flow",
      "status",
      "shipped",
      "path",
      "touched",
      "created",
      "readonly",
    ])
      expect(entry).toHaveProperty(field)
  })

  test("--status keeps its meaning and an entry of find carries the same id and step", async () => {
    const repo = await repoOf()
    const task = await createTask(mem.ctx, repo, "Add CSV export", { title: "CSV export" })
    const none = await cli.json(["tasks", "--status", "shipped"])
    expect(none.reply.tasks).toEqual([])
    const found = await cli.json(["find", "CSV"])
    expect((found.reply.results as Record<string, unknown>[])[0]).toMatchObject({
      id: `${repo.id}~${task.slug}`,
      step: "plan",
    })
  })
})
