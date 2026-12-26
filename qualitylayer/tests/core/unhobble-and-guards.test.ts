import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { recordEdits, sharedTaskOverlaps } from "../../src/core/git/session-edits.ts"
import { base, timeoutSignal } from "../../src/core/next/shared.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { present } from "../helpers/present.ts"
import { atTerminal, underItsAgent } from "../helpers/processesAbove.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

describe("unhobbling & rogue-agent safety guards", () => {
  let repo: TmpRepo | undefined
  afterEach(() => {
    repo?.cleanup()
    repo = undefined
  })

  test("task archive refuses unasked agent sessions, allows --asked, and allows human terminals", async () => {
    repo = await tmpRepo()
    const humanEnv = { ...repo.env }
    delete humanEnv.CLAUDE_CODE_SESSION_ID
    delete humanEnv.CODEX_THREAD_ID
    delete humanEnv.QUALITYLAYER_SESSION
    delete humanEnv.QUALITYLAYER_AGENT
    delete humanEnv.COPILOT_CLI

    const started = await repo.run(["task", "start", "guard test task", "--title", "Guard Task"], {
      env: humanEnv,
    })
    expect(started.code).toBe(0)
    const slug = String((started.json as { task: string }).task)

    // Inside an agent session without --asked: refused!
    const agentCtx = underItsAgent(
      realCtx({
        env: {
          ...humanEnv,
          QUALITYLAYER_SESSION: "agent-sess-1",
          QUALITYLAYER_AGENT: "claude-code",
          CLAUDE_CODE_SESSION_ID: "agent-sess-1",
        },
        cwd: repo.repo,
      }),
    )
    const refused = await taskCmd(agentCtx, ["archive", slug])
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.error.message).toContain("Only the person archives a task")
      expect(refused.error.message).toContain("--asked")
    }

    // Inside an agent session WITH explicit --asked: succeeds!
    const asked = await taskCmd(agentCtx, ["archive", slug, "--asked", "please archive guard task"])
    expect(asked.ok).toBe(true)

    // Restore works cleanly
    const restored = await taskCmd(agentCtx, ["restore", slug])
    expect(restored.ok).toBe(true)

    // Outside an agent (human terminal): works directly without --asked
    const humanCtx = underItsAgent(realCtx({ env: humanEnv, cwd: repo.repo }))
    const direct = await atTerminal(() => taskCmd(humanCtx, ["archive", slug]))
    expect(direct.ok).toBe(true)
  })

  test("build start refuses without offering a reflexive takeover move when another session leads", async () => {
    repo = await tmpRepo()
    const { slug } = await walkTaskTo(repo, "Active build", "plan-gate")
    await approveInCockpit(repo, { slug })
    const leadClaim = await repo.run(["build", "start", "--task", slug], {
      env: { QUALITYLAYER_SESSION: "lead-session" },
    })
    expect(leadClaim.code).toBe(0)

    const other = await repo.run(["build", "start"], {
      env: { QUALITYLAYER_SESSION: "other-session" },
    })
    const payload = other.json as {
      ok?: boolean
      error?: { message?: string; missing?: { move: string }[] }
    }
    expect(payload.ok).toBe(false)
    expect(String(payload.error?.message)).toContain("Ask the person before taking over")
    const moves = payload.error?.missing ?? []
    expect(moves.some((m) => m.move.includes("build start"))).toBe(false)
    expect(moves.some((m) => m.move === "qualitylayer next")).toBe(true)
  })

  test("task friction records non-blocking environment and harness snags into records/friction.jsonl", async () => {
    repo = await tmpRepo()
    const started = await repo.run(["task", "start", "friction test", "--title", "Friction Test"])
    expect(started.code).toBe(0)
    const slug = String((started.json as { task: string }).task)

    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const recorded = await taskCmd(ctx, [
      "friction",
      "bun test timed out on cold cache",
      "--kind",
      "environment",
      "--task",
      slug,
    ])
    expect(recorded.ok).toBe(true)
    if (!recorded.ok) return
    const data = recorded.data as { recorded: boolean; kind: string; file: string; note: string }
    expect(data.recorded).toBe(true)
    expect(data.kind).toBe("environment")
    expect(existsSync(data.file)).toBe(true)
    const lines = readFileSync(data.file, "utf8").trim().split("\n")
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      kind: "environment",
      note: "bun test timed out on cold cache",
    })
  })

  test("sharedTaskOverlaps detects shared-checkout file overlap without blocking", async () => {
    const { ctx } = memCtx()
    const r = await resolveRepo(ctx)
    if (!r.ok) throw new Error(r.error.message)
    const shared = join(r.data.root, "src/shared.ts")
    const onlyA = join(r.data.root, "src/only-a.ts")
    const onlyB = join(r.data.root, "src/only-b.ts")
    await ctx.fs.mkdir(join(r.data.root, "src"))
    await ctx.fs.writeFile(shared, "export const x = 1\n")
    await ctx.fs.writeFile(onlyA, "export const a = 1\n")
    await ctx.fs.writeFile(onlyB, "export const b = 1\n")
    await recordEdits(ctx, {
      repo: r.data,
      key: "aaaa1111bbbb2222",
      task: "task-a",
      cwd: r.data.root,
      paths: [shared, onlyA],
    })
    await recordEdits(ctx, {
      repo: r.data,
      key: "cccc3333dddd4444",
      task: "task-b",
      cwd: r.data.root,
      paths: [shared, onlyB],
    })
    const overlap = await sharedTaskOverlaps(ctx, r.data, "task-a")
    expect(overlap).toEqual({ files: ["src/shared.ts"], tasks: ["task-b"] })
  })

  test("base() emits truthful pace signal and timeoutSignal reads QUALITYLAYER_TIMEOUT_SECONDS", async () => {
    const { ctx } = memCtx({ env: { QUALITYLAYER_TIMEOUT_SECONDS: "600" } })
    const r = await resolveRepo(ctx)
    if (!r.ok) throw new Error(r.error.message)
    const small = await createTask(ctx, r.data, "Small fix")
    await patchReadme(ctx, small, { profile: "small" })
    const loadedSmall = present(
      await loadTask(ctx, r.data, small.slug),
      "(await loadTask(ctx, r.data, small.slug))",
    )
    expect(base(loadedSmall, {}).pace).toBe("fast")

    const full = await createTask(ctx, r.data, "Big refactor")
    await patchReadme(ctx, full, { profile: "full" })
    const loadedFull = present(
      await loadTask(ctx, r.data, full.slug),
      "(await loadTask(ctx, r.data, full.slug))",
    )
    expect(base(loadedFull, {}).pace).toBe("thorough")
    expect(timeoutSignal(ctx)).toEqual({ timeout_seconds: 600 })
  })
})
