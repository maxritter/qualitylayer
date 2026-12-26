import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { changeBoard } from "../../src/core/board/actions.ts"
import { dispatchBoard } from "../../src/core/board/dispatch.ts"
import { readLedger } from "../../src/core/board/store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { StartRequest } from "../../src/core/run/contracts.ts"
import { realCtx } from "../../src/ctx.ts"
import { present } from "../helpers/present.ts"

test("simultaneous pickup starts one planner with private evidence and two gates", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-pickup-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = { ...realCtx({ cwd }), home: join(root, "home") }
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    for (const title of ["First", "Second"])
      expect(
        (
          await changeBoard(
            ctx,
            repo.data,
            { op: "start", title, context: [{ kind: "note", text: "private witness" }] },
            "test",
          )
        ).ok,
      ).toBe(true)
    const calls: StartRequest[] = []
    const launch = async (input: StartRequest, context: string) => {
      expect(context).toContain("private witness")
      calls.push(input)
      return { id: "fixture", status: "running" as const }
    }
    await Promise.all([
      dispatchBoard(ctx, repo.data, launch),
      dispatchBoard(ctx, repo.data, launch),
    ])
    expect(calls.length).toBe(1)
    const db = await readLedger(ctx, repo.data)
    const active = db.cards.find((c) => c.state === "active")
    expect(active?.task).toBeDefined()
    const doc = await readFile(
      join(cwd, "docs/plans", active?.task?.split("~")[1] ?? "", "01-plan.md"),
      "utf8",
    )
    expect(doc).toContain("gate_mode: two-gates")
    expect(doc).toContain("factory_id: ql/standard")
    expect(doc).toContain("factory_run_id: run-")
    expect(doc).not.toContain("private witness")
    expect(db.cards.some((c) => c.state === "scheduled")).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("paused and offline planners wait. Recover failed work once and never replay uncertain delivery", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-recover-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = { ...realCtx({ cwd }), home: join(root, "home") }
    const result = await resolveRepo(ctx)
    if (!result.ok) throw Error(result.error.message)
    const repo = result.data
    const change = (action: Parameters<typeof changeBoard>[2]) =>
      changeBoard(ctx, repo, action, "Codex")
    const launch = async () => ({ id: "native", status: "running" as const })
    expect((await change({ op: "start", title: "Offline", agent: "cursor" })).ok).toBe(true)
    await dispatchBoard(ctx, repo, launch, ["codex"])
    expect((await readLedger(ctx, repo)).cards[0]?.task).toBeUndefined()
    const action = { op: "start", title: "Online", agent: "codex", requestId: "start-once" }
    await change(action)
    await change(action)
    await dispatchBoard(ctx, repo, async () => ({ id: "", status: "failed", error: "offline" }), [
      "codex",
    ])
    const failed = (await readLedger(ctx, repo)).cards.find((c) => c.id === "B-2")
    expect(failed?.state).toBe("failed")
    expect(failed?.error).toBe("offline")
    await change({ op: "retry", id: "B-2" })
    await dispatchBoard(ctx, repo, launch, ["codex"])
    const state = await readLedger(ctx, repo)
    expect(state.cards).toHaveLength(2)
    expect(state.cards.find((c) => c.id === "B-2")?.task).toBe(failed?.task)
    // Simulate process death at the durable launch boundary, with no acknowledgement in the registry.
    const { transact, record } = await import("../../src/core/board/store.ts")
    await transact(ctx, repo, async (ledger) => {
      const card = ledger.cards.find((c) => c.id === "B-2")
      if (!card) throw Error("Missing card")
      card.state = "scheduled"
      record(ledger, "fixture", "restart", Date.now())
    })
    let starts = 0
    await dispatchBoard(
      ctx,
      repo,
      async () => {
        starts++
        return launch()
      },
      ["codex"],
    )
    expect(starts).toBe(0)
    expect((await readLedger(ctx, repo)).cards.find((c) => c.id === "B-2")?.error).toContain(
      "confirmation",
    )
    expect((await change({ op: "retry", id: "B-2" })).ok).toBe(false)
    const { loadTask } = await import("../../src/core/task/store.ts")
    const { setArchived } = await import("../../src/core/task/archive.ts")
    const task = await loadTask(ctx, repo, failed?.task?.split("~")[1] ?? "")
    if (!task) throw Error("No task")
    await setArchived(ctx, task, true)
    await change({ op: "start", title: "Next", agent: "codex" })
    await dispatchBoard(
      ctx,
      repo,
      async () => {
        starts++
        return launch()
      },
      ["codex"],
    )
    const recovered = await readLedger(ctx, repo)
    expect(recovered.cards.find((c) => c.id === "B-2")?.state).toBe("archived")
    expect(recovered.cards.find((c) => c.id === "B-2")?.error).toBeUndefined()
    expect(starts).toBe(1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("reused tasks must persist both approvals before a board launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-legacy-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = { ...realCtx({ cwd }), home: join(root, "home") }
    const result = await resolveRepo(ctx)
    if (!result.ok) throw Error(result.error.message)
    const repo = result.data
    const { createTask, patchReadme } = await import("../../src/core/task/store.ts")
    // Tasks from before a task kept its cadence carry none of their own.
    const legacy = await createTask(ctx, repo, "Legacy")
    await patchReadme(ctx, legacy, { gate_mode: null })
    const waiting = await createTask(ctx, repo, "Waiting")
    await patchReadme(ctx, waiting, { gate_mode: null })
    const { writeGate } = await import("../../src/core/gate/gate-types.ts")
    await writeGate(ctx, waiting, {
      id: "g1",
      target: "01-plan.md",
      opened: 1,
      decision: "pending",
    })
    const chosen = await createTask(ctx, repo, "Chosen")
    await patchReadme(ctx, chosen, { gate_mode: "verify-only" })
    const { transact, record } = await import("../../src/core/board/store.ts")
    const link = async (slug: string, title: string) => {
      await changeBoard(ctx, repo, { op: "start", title, agent: "codex" }, "test")
      await transact(ctx, repo, async (db) => {
        const c = db.cards.find((card) => card.title === title)
        if (!c) throw Error("No card")
        c.task = `${repo.id}~${slug}`
        record(db, "fixture", "Existing story", Date.now())
      })
    }
    let launches = 0
    const launch = async () => {
      launches++
      return { id: "fixture", status: "running" as const }
    }
    // A task whose own cadence skips an approval is never launched by the board.
    await link(chosen.slug, "Chosen")
    await dispatchBoard(ctx, repo, launch)
    expect(launches).toBe(0)
    const cards = (await readLedger(ctx, repo)).cards
    expect(cards.find((c) => c.title === "Chosen")?.state).toBe("failed")
    expect(cards.find((c) => c.title === "Chosen")?.error).toContain(
      "Continue it from its task page",
    )
    // One whose Plan already waits on its gate under another cadence is not switched under it.
    const { writeConfig } = await import("../../src/core/config.ts")
    await writeConfig(ctx, { gateMode: "verify-only" })
    await link(waiting.slug, "Waiting")
    await dispatchBoard(ctx, repo, launch)
    expect(launches).toBe(0)
    const waited = await readFile(join(cwd, "docs/plans", waiting.slug, "01-plan.md"), "utf8")
    expect(waited).not.toContain("gate_mode: two-gates")
    await writeConfig(ctx, { gateMode: "two-gates" })
    // A task with no cadence of its own takes the board's two approvals and launches.
    await link(legacy.slug, "Legacy")
    await dispatchBoard(ctx, repo, launch)
    expect(launches).toBe(1)
    const doc = await readFile(join(cwd, "docs/plans", legacy.slug, "01-plan.md"), "utf8")
    expect(doc).toContain("gate_mode: two-gates")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a missing question no longer occupies the planner and recovery needs an explicit action", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-stale-card-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = { ...realCtx({ cwd }), home: join(root, "home") }
    const r = await resolveRepo(ctx)
    if (!r.ok) throw Error(r.error.message)
    const repo = r.data
    const { transact, record, snapshot } = await import("../../src/core/board/store.ts")
    const { readProgress } = await import("../../src/core/board/progress.ts")
    await changeBoard(
      ctx,
      repo,
      { op: "create", title: "Test idea", context: [{ kind: "note", text: "Keep me" }] },
      "You",
    )
    const task = `${repo.id}~2026-01-03-missing`
    await transact(ctx, repo, async (db) => {
      const c = present(db.cards[0], "db.cards[0]")
      Object.assign(c, { task, stage: "plan", state: "needs-you", status: "Answer a question" })
      db.claims[c.id] = { key: "past", attempted: true, root: cwd, agent: "codex" }
      record(db, "You", "Linked task", ctx.clock.now(), c)
    })
    const read = async () => readProgress(ctx, repo, snapshot(await readLedger(ctx, repo)))
    expect((await read()).cards[0]?.status).toBe("Workflow unavailable")
    expect((await readLedger(ctx, repo)).cards[0]?.task).toBe(task)
    await changeBoard(ctx, repo, { op: "start", title: "Next", agent: "codex" }, "You")
    let starts = 0
    await dispatchBoard(
      ctx,
      repo,
      async () => {
        starts++
        return { id: "ok", status: "running" }
      },
      ["codex"],
    )
    expect(starts).toBe(1)
    const restored = await changeBoard(ctx, repo, { op: "recover", id: "B-1" }, "You")
    expect(restored.ok).toBe(true)
    expect((await read()).cards.find((c) => c.id === "B-1")).toMatchObject({
      state: "idea",
      context: [{ text: "Keep me" }],
    })
    expect((await readLedger(ctx, repo)).claims["B-1"]).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
