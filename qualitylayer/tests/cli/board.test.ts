import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { boardCmd } from "../../src/cli/commands/board.ts"
import type { BoardState } from "../../src/core/board/types.ts"
import { realCtx } from "../../src/ctx.ts"
import { admitted } from "../helpers/admission.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { atTerminal, underItsAgent } from "../helpers/processesAbove.ts"

test("group, order and schedule ideas without losing private sources or stale updates", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-board-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = { ...realCtx({ cwd }), home: join(root, "home") }
    const run = async (...args: string[]) => {
      const r = await boardCmd(ctx, args)
      if (!r.ok) throw Error(r.error.message)
      return r.data as BoardState
    }
    await run("capture", "--text", "first", "--source", "beta")
    await run("capture", "--text", "second")
    const state = await run("create", "--title", "Export", "--reports", "R-1,R-2")
    expect(state.cards[0]?.context.map((x) => x.text)).toEqual(["first", "second"])
    expect(state.inbox).toHaveLength(0)
    await run("create", "--title", "Follow-up", "--depends-on", "B-1")
    expect((await boardCmd(ctx, ["edit", "B-1", "--depends-on", "B-2"])).ok).toBe(false)
    expect((await boardCmd(ctx, ["edit", "B-1", "--if-match", "1", "--title", "stale"])).ok).toBe(
      false,
    )
    await run("assign", "B-1", "--agent", "claude-code")
    await run("assign", "B-2", "--agent", "codex")
    const { visibleCards } = await import("../../src/ui/board/presentation.ts")
    for (const query of [
      "Claude Code",
      "  cLaUdE CoDe ",
      "claude-code",
      "beta",
      "unknown",
      "updated",
    ]) {
      const expected = visibleCards(await run("list"), query, "all").map((c) => c.id)
      expect((await run("search", query)).cards.map((c) => c.id)).toEqual(expected)
    }
    expect((await run("search", "Claude Code")).cards.map((c) => c.id)).toEqual(["B-1"])
    expect((await run("list", "--filter", "blocked")).cards.map((c) => c.id)).toEqual(["B-2"])
    expect((await run("list", "--agent", "claude-code")).cards.some((c) => c.id === "B-1")).toBe(
      true,
    )
    await run("depend", "B-2", "--depends-on", "none")
    expect((await run("list", "--filter", "blocked")).cards).toHaveLength(0)
    await run("link", "B-1", "--kind", "link", "--text", "https://example.com/invoices")
    expect((await run("search", "invoices")).cards.map((c) => c.id)).toEqual(["B-1"])
    await run("unlink", "B-1", "--index", "2")
    expect((await run("search", "invoices")).cards).toHaveLength(0)
    await run("reorder", "B-2", "--index", "0")
    expect((await run("list")).cards.map((c) => c.id)).toEqual(["B-2", "B-1"])
    await run("reorder", "B-1", "--index", "0", "--priority", "high")
    expect((await run("list")).cards[0]).toMatchObject({ id: "B-1", priority: "high" })
    await run("capture", "--text", "temporary note", "--source", "Note")
    expect((await run("inbox")).inbox).toHaveLength(1)
    await run("dismiss", "R-3")
    expect((await run("inbox")).inbox).toHaveLength(0)
    await run("pause")
    await run("start", "B-1")
    expect((await run("list")).cards.find((c) => c.id === "B-1")?.state).toBe("scheduled")
    expect((await run("pending")).cards.map((c) => c.id)).toEqual(["B-1"])
    await run("withdraw", "B-1")
    expect((await run("resume")).paused).toBe(false)
    await run("archive", "B-2")
    expect((await run("history")).cards.map((c) => c.id)).toEqual(["B-2"])
    expect((await run("restore", "B-2")).cards).toHaveLength(2)
    expect(await Bun.file(join(cwd, ".qualitylayer/board.json")).exists()).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("private board authority, saved plan isolation and scoped agent operations", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-authority-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = { ...realCtx({ cwd }), home: join(root, "home") }
    const { resolveRepo } = await import("../../src/core/paths.ts")
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw Error(repo.error.message)
    const { createTask } = await import("../../src/core/task/store.ts")
    const chat = await createTask(ctx, repo.data, "Invoices", { type: "chat" })
    await Bun.write(join(chat.dir, "chat-plan.md"), "Review invoice ranges")
    const { boardRoute } = await import("../../src/server/board.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const path = `http://localhost/api/projects/${repo.data.id}/board`
    for (const method of ["GET", "POST"]) {
      const denied = await boardRoute(ctx, repo.data.id, new Request(path, { method }), {
        authorised: false,
        hub: new Hub(),
      })
      expect(denied.status).toBe(403)
    }
    const cli = (...args: string[]) => boardCmd(ctx, args)
    const help = await cli("--help")
    expect(help.ok && JSON.stringify(help.data)).toContain("assign")
    await cli("create", "--title", "Invoices")
    const ref = `${repo.data.id}~${chat.slug}`
    expect((await cli("link", "B-1", "--ref", `other~${chat.slug}`)).ok).toBe(false)
    expect((await cli("link", "B-1", "--ref", ref)).ok).toBe(true)
    expect((await cli("link-task", "--ref", `other~${chat.slug}`)).ok).toBe(false)
    expect((await cli("link", "B-1", "--text", "Summarise the request", "--kind", "note")).ok).toBe(
      true,
    )
    await Bun.write(join(chat.dir, "chat-plan.md"), "Updated by another author")
    expect((await cli("start", "B-1")).ok).toBe(false)
    const r = await cli("list")
    expect(r.ok && (r.data as BoardState).cards[0]?.state).toBe("idea")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("across-project reads keep duplicate card ids separate and refuse unscoped edits", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-all-boards-"))
  try {
    const home = join(root, "home")
    for (const project of ["orders", "payments"]) {
      const cwd = join(root, project)
      expect(await Bun.spawn(["git", "init", "-q", cwd]).exited).toBe(0)
      const ctx = { ...realCtx({ cwd }), home }
      expect((await boardCmd(ctx, ["create", "--title", `${project} idea`])).ok).toBe(true)
    }
    const ctx = { ...realCtx({ cwd: root }), home }
    expect(await boardCmd(ctx, ["open", "--all", "--no-open"])).toMatchObject({
      ok: true,
      data: { route: "#/board" },
    })
    expect((await boardCmd(ctx, ["archive", "B-1", "--all"])).ok).toBe(false)
    const read = async (...args: string[]) => {
      const result = await boardCmd(ctx, [...args, "--all"])
      if (!result.ok) throw Error(result.error.message)
      return result.data as {
        boards: { project: string; name: string; cards: BoardState["cards"] }[]
      }
    }
    const { boards } = await read("list")
    expect(boards).toHaveLength(2)
    expect(new Set(boards.map((b) => b.project)).size).toBe(2)
    for (const b of boards)
      expect(b.cards[0]).toMatchObject({ id: "B-1", title: `${b.name} idea`, state: "idea" })
    expect(
      (await read("search", "payments")).boards.flatMap((b) => b.cards).map((c) => c.title),
    ).toEqual(["payments idea"])
    // The full data is of the same read: with its words and its filters.
    for (const args of [
      ["search", "payments idea", "--all"],
      ["list", "--state", "idea", "--all"],
    ]) {
      const { terminalText = "" } = (await boardCmd(ctx, args)) as { terminalText?: string }
      const typed = args.map((arg) => (arg.includes(" ") ? `'${arg}'` : arg)).join(" ")
      expect(terminalText).toEndWith(`For the full data: qualitylayer board ${typed} --json`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the paired App reads the same collection as the CLI and keeps a broken project separate", async () => {
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const root = await mkdtemp(join(tmpdir(), "ql-board-list-"))
  const cwd = join(root, "repo")
  const home = join(root, "state")
  const ctx = { ...realCtx({ cwd }), home }
  const token = crypto.randomUUID()
  const handle = createHandler(admitted(ctx), { port: 3141, token }, new Hub())
  const base = "http://127.0.0.1:3141"
  const get = () =>
    handle(
      new Request(`${base}/api/boards`, {
        headers: { host: "127.0.0.1:3141", origin: base, "x-qualitylayer-token": token },
      }),
    )
  try {
    expect(await Bun.spawn(["git", "init", "-q", cwd]).exited).toBe(0)
    expect((await boardCmd(ctx, ["create", "--title", "Keep me visible"])).ok).toBe(true)
    const broken = join(home, "projects", "broken")
    await Bun.write(join(broken, "project.json"), JSON.stringify({ name: "Missing", paths: [cwd] }))
    await Bun.write(join(broken, "board.json"), "{")
    const snapshot = await (await get()).json()
    expect(snapshot).toMatchObject({
      ok: true,
      unavailable: ["Missing"],
      boards: [{ name: "repo", board: { cards: [{ id: "B-1", title: "Keep me visible" }] } }],
    })
  } finally {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  }
})

test("deleting an archived idea requires a separate confirmation and keeps unrelated ideas", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-delete-idea-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = underItsAgent({
      ...realCtx({ cwd, env: { PATH: process.env.PATH } }),
      home: join(root, "home"),
    })
    const run = (...args: string[]) => atTerminal(() => boardCmd(ctx, args))
    await run("create", "--title", "First")
    await run("create", "--title", "Second")
    expect((await run("delete-idea", "B-1", "--confirm", "B-1")).ok).toBe(false)
    await run("archive", "B-1")
    expect((await run("delete-idea", "B-1")).ok).toBe(false)
    expect((await run("delete-idea", "B-1", "--confirm", "B-2")).ok).toBe(false)
    expect(await run("delete-idea", "B-1", "--confirm", "B-1")).toMatchObject({ ok: true })
    expect((await run("show", "B-1")).ok).toBe(false)
    expect((await run("show", "B-2")).ok).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("linked task and saved idea have independent lifecycles", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-board-task-"))
  try {
    const cwd = join(root, "repo")
    await Bun.spawn(["git", "init", "-q", cwd]).exited
    const ctx = underItsAgent({
      ...realCtx({ cwd, env: { PATH: process.env.PATH } }),
      home: join(root, "home"),
    })
    const { resolveRepo } = await import("../../src/core/paths.ts")
    const { createTask } = await import("../../src/core/task/store.ts")
    const r = await resolveRepo(ctx)
    if (!r.ok) throw Error(r.error.message)
    const task = await createTask(ctx, r.data, "Reminder")
    const ref = `${r.data.id}~${task.slug}`
    const run = (...args: string[]) => atTerminal(() => boardCmd(ctx, args))
    expect(await run("link-task", "--ref", ref)).toMatchObject({ ok: true })
    expect((await run("recover", "B-1")).ok).toBe(false)
    expect(await run("archive-task", "B-1")).toMatchObject({
      ok: true,
      data: { cards: [{ state: "archived", task: ref }] },
    })
    expect(await run("restore-task", "B-1")).toMatchObject({
      ok: true,
      data: { cards: [{ task: ref }] },
    })
    expect((await run("delete-task", "B-1")).ok).toBe(false)
    expect((await run("delete-task", "B-1", "--confirm", "B-1", "--if-match", "0")).ok).toBe(false)
    // An agent whose chat cannot be read deletes nothing, whatever words it names.
    const agent = await agentChat(root, cwd, [], { QUALITYLAYER_HOME: ctx.home })
    for (const op of ["delete-task", "delete-idea"]) {
      const args = [op, "B-1", "--confirm", "B-1", "--asked", "made up words"]
      expect(await boardCmd(agent, args)).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("could not confirm") },
      })
    }
    expect(await ctx.fs.exists(task.dir)).toBe(true)
    expect(await run("delete-task", "B-1", "--confirm", "B-1")).toMatchObject({
      ok: true,
      data: { cards: [{ state: "archived", title: task.title }] },
    })
    expect(await ctx.fs.exists(task.dir)).toBe(false)
    expect(await run("restore", "B-1")).toMatchObject({
      ok: true,
      data: { cards: [{ state: "idea", title: task.title }] },
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
