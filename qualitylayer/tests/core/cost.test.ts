// The cost view's reading of transcripts: per step, per helper and in total, deduplicated by
// message id, priced at list price where a price is confirmed, and never over the network.

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { noteCostSession, taskCost } from "../../src/core/cost/index.ts"
import { costOf, priceOf, zeroTokens } from "../../src/core/cost/prices.ts"
import { claudeCalls, codexCalls, helperIdOf } from "../../src/core/cost/transcripts.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { workflowBindingPath } from "../../src/core/task/binding-index.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const FIXTURES = join(import.meta.dir, "..", "fixtures", "transcripts")
const read = (path: string) => readFileSync(join(FIXTURES, path), "utf8")

const HOME = "/nobody/test"
const RUNTIME = "/fake-home/test/.qualitylayer/projects/p/tasks/t"

function world(env: Record<string, string> = {}) {
  const made = memCtx({ env: { HOME, ...env } })
  const task = { runtimeDir: RUNTIME, stage: "verify", slug: "t" } as unknown as Task
  return { ...made, task }
}

/** A Claude Code session whose helper's brief names its progress id, under the fake home. */
async function withClaudeSession(ctx: ReturnType<typeof memCtx>["ctx"]) {
  const project = `${HOME}/.claude/projects/-repo`
  await ctx.fs.mkdir(`${project}/s1/subagents`)
  await ctx.fs.writeFile(`${project}/s1.jsonl`, read("claude/s1.jsonl"))
  const helper = read("claude/s1/subagents/agent-a1.jsonl").replace(
    "# You are building slice 1",
    '# You are building slice 1\\n\\nqualitylayer progress s1-ab12 \\"line\\"',
  )
  await ctx.fs.writeFile(`${project}/s1/subagents/agent-a1.jsonl`, helper)
}

describe("reading transcripts", () => {
  test("a Claude Code message counts once, across its lines and across a helper's copy", () => {
    const seen = new Set<string>()
    const main = claudeCalls(read("claude/s1.jsonl"), seen)
    // msg_a twice (two lines), msg_b once, the synthetic message not at all.
    expect(main.calls.map((c) => c.tokens.output)).toEqual([200, 100])
    expect(main.prompt).toBe("/ql add a flag")
    const helper = claudeCalls(read("claude/s1/subagents/agent-a1.jsonl"), seen)
    // msg_b was counted already in the session.
    expect(helper.calls).toHaveLength(1)
    expect(helper.calls[0]?.model).toBe("claude-sonnet-5-5")
  })

  test("a Codex rollout's cumulative totals become one call per step between them", () => {
    const rollout = codexCalls(read("codex-rollout.jsonl"))
    expect(rollout.id).toBe("thread-parent")
    expect(rollout.calls.map((c) => c.tokens.input)).toEqual([1000, 200])
    expect(rollout.calls[1]?.tokens.cacheRead).toBe(900)
    expect(rollout.calls[1]?.model).toBe("gpt-6.1-sol")
  })

  test("a helper is known by the progress id its brief carries; the build's own line is no helper", () => {
    expect(helperIdOf('run `qualitylayer progress q-polish-a1 "reading"`')).toBe("q-polish-a1")
    expect(helperIdOf("qualitylayer progress build --for T3 'x'")).toBeNull()
    expect(helperIdOf(null)).toBeNull()
  })
})

describe("prices", () => {
  test("list price per million, cache writes at 1.25× and 2× input; an unpriced model has none", () => {
    const tokens = {
      ...zeroTokens(),
      input: 1_000_000,
      cacheWrite5m: 1_000_000,
      cacheWrite1h: 1_000_000,
    }
    expect(priceOf("claude-opus-5-5", tokens)).toBeCloseTo(4 + 5 + 8)
    expect(priceOf("unpriced-model", tokens)).toBeNull()
    expect(costOf({ "claude-sonnet-5-5": tokens, "unpriced-model": tokens })).toBeNull()
    // A model with no tokens does not make the total unknown.
    expect(costOf({ "claude-sonnet-5-5": tokens, "gpt-6.1-sol": zeroTokens() })).toBeCloseTo(
      2 + 2.5 + 4,
    )
  })
})

describe("a task's cost", () => {
  test("Claude task cost honors its configured transcript directory", async () => {
    const custom = "/nobody/test/custom-claude"
    const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "s1", CLAUDE_CONFIG_DIR: custom })
    await noteCostSession(ctx, task)
    await ctx.fs.writeFile(`${custom}/projects/-repo/s1.jsonl`, read("claude/s1.jsonl"))
    const cost = await taskCost(ctx, task)
    expect(cost.missing).toBe(0)
    expect(cost.total.all).toBeGreaterThan(0)
  })
  test("a cross review without captured usage has no figure of its own, and hides none of the others", async () => {
    const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "s1" })
    await noteCostSession(ctx, task)
    await withClaudeSession(ctx)
    await ctx.fs.writeFile(
      join(task.runtimeDir, "review-plan.json"),
      JSON.stringify({
        point: "plan",
        by: "codex",
        name: "Codex",
        model: "gpt-6.1-sol",
        state: "done",
        pid: 42,
        started: Date.parse("2026-10-03T10:00:05Z"),
        ended: Date.parse("2026-10-03T10:00:15Z"),
      }),
    )
    const cost = await taskCost(ctx, task)
    expect(cost.missing).toBe(1)
    expect(cost.total.usd).toBeGreaterThan(0)
    for (const { usd } of cost.steps) expect(usd).toBeGreaterThan(0)
    expect(cost.helpers).toContainEqual(
      expect.objectContaining({ kind: "cross-review", usd: null }),
    )
  })

  test("nested transcript files count, while folders named like transcripts do not", async () => {
    const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "s1" })
    await noteCostSession(ctx, task)
    await withClaudeSession(ctx)
    const folder = `${HOME}/.claude/projects/-repo/s1/subagents`
    const helper = await ctx.fs.readFile(`${folder}/agent-a1.jsonl`)
    await ctx.fs.remove(`${folder}/agent-a1.jsonl`)
    await ctx.fs.writeFile(`${folder}/nested/agent-a1.jsonl`, helper)
    await ctx.fs.mkdir(`${folder}/folder.jsonl`)
    await ctx.fs.mkdir(`${HOME}/.claude/projects/other/s1.jsonl`)
    const cost = await taskCost(ctx, task)
    expect(cost.helpers).toHaveLength(1)
    expect(cost.total.all).toBeGreaterThan(0)
    expect(cost.missing).toBe(0)
  })

  test("the session is noted once per raw id, and only from the agent's own variable", async () => {
    const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "s1" })
    await noteCostSession(ctx, task)
    await noteCostSession(ctx, task)
    const notes = JSON.parse(await ctx.fs.readFile(`${RUNTIME}/cost-sessions.json`))
    expect(notes.map((n: { id: string }) => n.id)).toEqual(["s1"])
    const none = world()
    await noteCostSession(none.ctx, none.task)
    expect(await none.ctx.fs.exists(`${RUNTIME}/cost-sessions.json`)).toBe(false)
  })

  test("per step by the task's stage changes, per helper and in total; no budget in the reply", async () => {
    const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "s1" })
    await noteCostSession(ctx, task)
    await withClaudeSession(ctx)
    // Implement began between the session's first message and its second.
    const at = (iso: string) => Date.parse(iso)
    await ctx.fs.writeFile(
      `${RUNTIME}/events.ndjson`,
      [
        { ts: at("2026-10-03T09:00:00Z"), event: "task_created" },
        { ts: at("2026-10-03T10:00:06Z"), event: "approved", from: "plan", to: "implement" },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n"),
    )
    // An old config's budget changes nothing: the cost carries no budget.
    await ctx.fs.mkdir("/fake-home/test/.qualitylayer")
    await ctx.fs.writeFile(
      "/fake-home/test/.qualitylayer/config.json",
      JSON.stringify({ budget: { tokens: 1000 } }),
    )
    const cost = await taskCost(ctx, task)
    expect(cost.steps.map((s) => s.step)).toEqual(["plan", "implement"])
    expect(cost.helpers).toHaveLength(1)
    // A subagent the build session started for a slice is the agent's own helper.
    expect(cost.helpers[0]).toMatchObject({
      id: "s1-ab12",
      kind: "own-helper",
      label: "Claude Code's own helper",
      step: "implement",
    })
    expect(cost.total.all).toBe(cost.steps.reduce((n, s) => n + s.all, 0))
    expect(cost.total.usd).not.toBeNull()
    expect(cost).not.toHaveProperty("budget")
    expect(cost.note).toBe("usage value from agent records and model prices")
    expect(cost.missing).toBe(0)
  })

  test("an incidental legacy note cannot claim a foreign repository, while the same checkout and worktrees still count", async () => {
    const counted = async (cwd: string, commonDir: string) => {
      const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "s1" })
      Object.assign(task, { repoRoot: "/repo", repoId: repoIdFrom("/repo/.git") })
      ctx.git.commonDir = async () => commonDir
      await noteCostSession(ctx, task)
      await withClaudeSession(ctx)
      const main = `${HOME}/.claude/projects/-repo/s1.jsonl`
      await ctx.fs.writeFile(
        main,
        `${JSON.stringify({ type: "summary", cwd })}\n${await ctx.fs.readFile(main)}`,
      )
      return taskCost(ctx, task)
    }
    const elsewhere = await counted("/elsewhere", "/elsewhere/.git")
    expect(elsewhere.total.all).toBe(0)
    expect(elsewhere.steps).toEqual([])
    expect(elsewhere.helpers).toEqual([])
    expect(elsewhere.missing).toBe(0)
    const inside = await counted("/repo/sub", "/repo/.git")
    expect(inside.total.all).toBeGreaterThan(0)
    const worktree = await counted("/repo-wt", "/repo/.git")
    expect(worktree.total.all).toBe(inside.total.all)
    expect(worktree.helpers).toHaveLength(1)
  })

  test("one session on two tasks of one repository: each call and helper goes to the task it was on", async () => {
    const made = memCtx({
      env: { HOME, CLAUDE_CODE_SESSION_ID: "s1" },
      clockStart: Date.parse("2026-10-03T10:00:00Z"),
    })
    const { ctx } = made
    const taskOf = (slug: string) =>
      ({
        runtimeDir: `/fake-home/test/.qualitylayer/projects/p/tasks/${slug}`,
        repoId: "p",
        slug,
        stage: "plan",
      }) as unknown as Task
    const [a, b] = [taskOf("a"), taskOf("b")]
    await withClaudeSession(ctx)
    // On a from 10:00:00 (its first message and the helper it starts at 10:00:06), on b from 10:00:10.
    await noteCostSession(ctx, a)
    await made.clock.sleep(10_000)
    await noteCostSession(ctx, b)
    await noteCostSession(ctx, b)
    const [costA, costB] = [await taskCost(ctx, a), await taskCost(ctx, b)]
    expect(costB.helpers).toEqual([])
    expect(costB.total.tokens.output).toBe(100)
    expect(costA.helpers.map((h) => h.id)).toEqual(["s1-ab12"])
    expect(costA.total.tokens.output - (costA.helpers[0]?.tokens.output ?? 0)).toBe(200)
    // Nothing is counted twice, nothing dropped: the two add up to the session's whole cost.
    const whole = world({ CLAUDE_CODE_SESSION_ID: "s1" })
    await noteCostSession(whole.ctx, whole.task)
    await withClaudeSession(whole.ctx)
    expect(costA.total.all + costB.total.all).toBe(
      (await taskCost(whole.ctx, whole.task)).total.all,
    )
  })

  test("a session the App started for the task counts from its start; one with other work before only from the task on", async () => {
    const calls = (agent: "claude-code" | "codex") =>
      agent === "codex"
        ? { id: "thread-parent", env: "CODEX_THREAD_ID", begins: "2026-10-03T08:00:00Z" }
        : { id: "s1", env: "CLAUDE_CODE_SESSION_ID", begins: "2026-10-03T09:59:00Z" }
    for (const agent of ["claude-code", "codex"] as const)
      for (const by of ["app", "helper of the app's", "person"]) {
        const { id, env, begins } = calls(agent)
        const { ctx } = memCtx({
          env: { HOME, [env]: id, QUALITYLAYER_RUN: by === "person" ? "" : "run-1" },
          // Its first command comes after all it did so far.
          clockStart: Date.parse("2026-10-03T23:00:00Z"),
        })
        const home = await mkdtemp(join(tmpdir(), "ql-cost-run-"))
        try {
          await mkdir(join(home, "runs/run-1"), { recursive: true })
          const run = {
            id: "run-1",
            agent,
            purpose: { kind: "new-task", request: "Build it" },
            allocatedTask: true,
            task: "p~t",
            startedAt: begins,
            nativeSession: by === "app" ? id : "its-lead",
          }
          await writeFile(join(home, "runs/run-1/run.json"), JSON.stringify(run))
          const task = {
            runtimeDir: RUNTIME,
            repoId: "p",
            slug: "t",
            stage: "plan",
          } as unknown as Task
          await withClaudeSession(ctx)
          await ctx.fs.writeFile(
            `${HOME}/.codex/sessions/2026/10/03/rollout-thread-parent.jsonl`,
            read("codex-rollout.jsonl"),
          )
          const at = { ...ctx, home }
          // The binding `next` and a takeover write makes the session the task's.
          await at.fs.writeFile(
            workflowBindingPath(at, task, keyOf(id)),
            JSON.stringify({ slug: "t", at: 1, source: "workflow" }),
          )
          await noteCostSession(at, task)
          const { total } = await taskCost(at, task)
          if (by === "app") expect([agent, total.all > 0]).toEqual([agent, true])
          else expect([agent, by, total.all]).toEqual([agent, by, 0])
        } finally {
          await rm(home, { recursive: true, force: true })
        }
      }
  })

  test("a session noted before switches were kept is split by when each task first noted it", async () => {
    const { ctx } = memCtx({ env: { HOME } })
    const at = (iso: string) => Date.parse(iso)
    for (const [slug, when] of [
      ["a", "2026-10-03T10:00:00Z"],
      ["b", "2026-10-03T10:00:10Z"],
    ] as const) {
      const dir = `/fake-home/test/.qualitylayer/projects/p/tasks/${slug}`
      await ctx.fs.mkdir(dir)
      await ctx.fs.writeFile(
        `${dir}/cost-sessions.json`,
        JSON.stringify([{ agent: "claude-code", id: "s1", at: at(when) }]),
      )
    }
    await withClaudeSession(ctx)
    const b = {
      runtimeDir: "/fake-home/test/.qualitylayer/projects/p/tasks/b",
      repoId: "p",
      slug: "b",
      stage: "plan",
    } as unknown as Task
    const cost = await taskCost(ctx, b)
    expect(cost.total.tokens.output).toBe(100)
    expect(cost.helpers).toEqual([])
  })

  test("a session whose transcript is not on this machine is counted as missing, not as zero", async () => {
    const { ctx, task } = world({ CLAUDE_CODE_SESSION_ID: "gone" })
    await noteCostSession(ctx, task)
    const cost = await taskCost(ctx, task)
    expect(cost.missing).toBe(1)
    expect(cost.steps).toEqual([])
  })

  test("a Codex thread shows its verified list-price estimate without using the network", async () => {
    const requests: string[] = []
    const made = memCtx({
      env: { HOME, CODEX_THREAD_ID: "thread-parent" },
      http: (url) => {
        requests.push(url)
        throw new Error("the cost view must not use the network")
      },
    })
    const task = { runtimeDir: RUNTIME, stage: "implement", slug: "t" } as unknown as Task
    await noteCostSession(made.ctx, task)
    await made.ctx.fs.mkdir(`${HOME}/.codex/sessions/2026/10/03`)
    await made.ctx.fs.writeFile(
      `${HOME}/.codex/sessions/2026/10/03/rollout-2026-10-03T11-00-00-thread-parent.jsonl`,
      read("codex-rollout.jsonl"),
    )
    const cost = await taskCost(made.ctx, task)
    expect(cost.total.all).toBeGreaterThan(0)
    expect(cost.total.usd).toBeCloseTo(0.00329, 10)
    expect(cost.total.unpriced).toEqual([])
    expect(requests).toEqual([])
  })

  for (const childFirst of [false, true])
    test(`a noted Codex helper counts once and stays a helper (${childFirst ? "child" : "parent"} noted first)`, async () => {
      const { ctx, task } = world()
      const notes = ["thread-parent", "thread-child"]
      if (childFirst) notes.reverse()
      await ctx.fs.writeFile(
        join(RUNTIME, "cost-sessions.json"),
        JSON.stringify(notes.map((id) => ({ agent: "codex", id, at: 1 }))),
      )
      const dir = `${HOME}/.codex/sessions/2026/10/03`
      await ctx.fs.mkdir(dir)
      await ctx.fs.writeFile(`${dir}/rollout-parent.jsonl`, read("codex-rollout.jsonl"))
      const child = read("codex-rollout.jsonl")
        .trim()
        .split("\n")
        .map((line) => {
          const row = JSON.parse(line)
          if (row.type === "session_meta") {
            row.payload.id = "thread-child"
            row.payload.source = {
              subagent: { thread_spawn: { parent_thread_id: "thread-parent" } },
            }
          }
          return JSON.stringify(row)
        })
        .join("\n")
      await ctx.fs.writeFile(`${dir}/rollout-child.jsonl`, child)
      const cost = await taskCost(ctx, task)
      expect(cost.total.all).toBe(4360)
      expect(cost.helpers).toHaveLength(1)
      expect(cost.helpers[0]?.all).toBe(2180)
      expect(cost.steps.reduce((n, step) => n + (step.session?.all ?? 0), 0)).toBe(2180)
    })

  test("a noted transcript's checkout alias does not change its task identity", async () => {
    const { ctx, task } = world({ CODEX_THREAD_ID: "thread-parent" })
    Object.assign(task, { repoRoot: "/repo", repoId: repoIdFrom("/repo/.git") })
    ctx.git.topLevel = async () => "/repo"
    ctx.git.commonDir = async (cwd) => (cwd === "/repo" ? "/repo/.git" : "/alias/.git")
    await noteCostSession(ctx, task)
    await ctx.fs.writeFile(
      `${HOME}/.codex/sessions/2026/10/03/rollout-thread-parent.jsonl`,
      read("codex-rollout.jsonl").replace('"cwd":"/tmp/x"', '"cwd":"/alias"'),
    )
    const cost = await taskCost(ctx, task)
    expect(cost.total.all).toBeGreaterThan(0)
    expect(cost.total.usd).toBeCloseTo(0.00329, 10)
    expect(cost.missing).toBe(0)
  })
})
