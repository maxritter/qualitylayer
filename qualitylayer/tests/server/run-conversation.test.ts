import { expect, spyOn, test } from "bun:test"
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { ServerWebSocket } from "bun"
import {
  addPending,
  clearPending,
  isOpen,
  isViewed,
  newApprovalId,
  VIEW_LEASE_MS,
} from "../../src/core/conversation/approvals.ts"
import { claudeProjectSlug } from "../../src/core/conversation/locate.ts"
import { clearConversationCache } from "../../src/core/conversation/service.ts"
import type { PendingApproval } from "../../src/core/conversation/types.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { type AgentSocketData, RunAttachments } from "../../src/server/runs.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { world } from "../helpers/lastingWorld.ts"

const SESSION = "5c08e9c1-8c3b-4650-9fee-bc143f1c23dc"

test("Codex snapshots distinguish unsupported versions and watchers from native expiry", async () => {
  const v = await viewers("codex-availability", 41984)
  try {
    const repo = await v.w.repo("codex-availability-native")
    const run = createRun(v.w.home, {
      agent: "codex",
      cwd: repo.dir,
      purpose: { kind: "terminal" },
      idempotencyKey: "availability",
    })
    updateRun(v.w.home, run.id, 1, {
      nativeSession: SESSION,
      status: "running",
      binary: { path: "/fixture/codex", version: "codex-cli 0.166.0" },
    })
    const day = run.startedAt.slice(0, 10)
    const folder = join(v.w.root, "home", ".codex", "sessions", ...day.split("-"))
    mkdirSync(folder, { recursive: true })
    writeFileSync(
      join(folder, `rollout-${day}T10-00-00-${SESSION}.jsonl`),
      `${[
        { type: "session_meta", payload: { id: SESSION, cwd: repo.dir } },
        {
          type: "response_item",
          payload: {
            type: "function_call",
            call_id: "picker",
            name: "request_user_input",
            arguments: JSON.stringify({
              questions: [
                {
                  id: "native-id",
                  header: "Scope",
                  question: "Which accounts?",
                  options: [{ label: "Archived" }],
                },
              ],
            }),
          },
        },
      ]
        .map((row) => JSON.stringify(row))
        .join("\n")}\n`,
    )
    const route = `/api/agent-runs/${run.id}/conversation`
    const unsupported = await (await v.call(route, v.capable)).json()
    expect(unsupported.question).toMatchObject({
      id: "picker",
      answerable: false,
      availability: "unsupported",
      questions: [{ id: "native-id" }],
    })
    updateRun(v.w.home, run.id, 1, {
      binary: { path: "/fixture/codex", version: "codex-cli 0.171.0" },
    })
    expect((await (await v.call(route, v.capable)).json()).question).toMatchObject({
      id: "picker",
      answerable: true,
      availability: "ready",
    })
    expect((await (await v.call(route, v.watcher)).json()).question).toMatchObject({
      id: "picker",
      answerable: false,
      availability: "read-only",
    })
  } finally {
    await v.w.cleanup()
    clearConversationCache()
  }
})
const user = (uuid: string, text: string) =>
  `${JSON.stringify({
    type: "user",
    uuid,
    sessionId: SESSION,
    timestamp: "2026-10-16T10:00:00.000Z",
    message: { role: "user", content: text },
  })}\n`

test("the conversation route serves a paired session the run's record and refuses what has none", async () => {
  clearConversationCache()
  const w = await world()
  try {
    const repo = await w.repo("conversation-route")
    const sessions = new Sessions(repo.ctx)
    const session = await sessions.start(true)
    const token = "synthetic-conversation-token"
    const port = 41977
    const api = new RunAttachments(repo.ctx, { token, port, sessions })
    const get = (path: string, init: { cookie?: boolean; method?: string } = {}) =>
      api.route(
        new Request(`http://127.0.0.1:${port}${path}`, {
          method: init.method ?? "GET",
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            ...(init.cookie === false
              ? { "x-qualitylayer-token": token }
              : { cookie: `${sessionCookieName(token)}=${session}` }),
          },
        }),
      )
    const make = (agent: "claude-code" | "other", key: string, shell?: true) =>
      createRun(w.home, {
        agent,
        cwd: repo.dir,
        purpose: { kind: "terminal", ...(shell ? { shell } : {}) },
        idempotencyKey: key,
      })
    const run = make("claude-code", "conversation")
    const route = `/api/agent-runs/${run.id}/conversation`

    // Watching needs a paired session, as the terminal does.
    expect((await get(route, { cookie: false })).status).toBe(401)
    expect(
      (await get("/api/agent-runs/00000000-0000-4000-8000-000000000000/conversation")).status,
    ).toBe(404)
    const other = make("other", "conversation-other")
    const refused = await get(`/api/agent-runs/${other.id}/conversation`)
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { error: string }).error).toContain("no agent session")
    const shell = make("claude-code", "conversation-shell", true)
    expect((await get(`/api/agent-runs/${shell.id}/conversation`)).status).toBe(409)
    expect((await get(route, { method: "POST" })).status).toBe(404)

    // A run without a native session yet has an empty conversation.
    const empty = await get(route)
    expect(empty.status).toBe(200)
    expect(empty.headers.get("cache-control")).toBe("no-store")
    expect(await empty.json()).toMatchObject({
      agent: "claude-code",
      source: "none",
      events: [],
      truncated: false,
    })

    updateRun(w.home, run.id, 1, { nativeSession: SESSION, status: "running" })
    clearConversationCache()
    const folder = join(w.root, "home", ".claude", "projects", claudeProjectSlug(repo.dir))
    mkdirSync(folder, { recursive: true })
    const file = join(folder, `${SESSION}.jsonl`)
    writeFileSync(file, user("u1", "hello there"))
    const first = (await (await get(route)).json()) as {
      source: string
      cursor: string
      events: { id: string; kind: string; text?: string }[]
    }
    expect(first.source).toBe("transcript")
    expect(first.events).toHaveLength(1)
    expect(first.events[0]).toMatchObject({ kind: "user", text: "hello there" })

    const quiet = (await (
      await get(`${route}?after=${encodeURIComponent(first.cursor)}`)
    ).json()) as {
      events: unknown[]
      cursor: string
    }
    expect(quiet.events).toEqual([])
    expect(quiet.cursor).toBe(first.cursor)

    appendFileSync(file, user("u2", "and then"))
    const next = (await (
      await get(`${route}?after=${encodeURIComponent(first.cursor)}`)
    ).json()) as {
      events: { text?: string }[]
    }
    expect(next.events.map((event) => event.text)).toEqual(["and then"])
  } finally {
    clearConversationCache()
    await w.cleanup()
  }
})

test("the view says it closed, and the run losing its last window closes it too", async () => {
  clearConversationCache()
  const w = await world()
  try {
    const repo = await w.repo("conversation-closed")
    const sessions = new Sessions(repo.ctx)
    const session = await sessions.start(true)
    const token = "synthetic-closed-token"
    const port = 41978
    const api = new RunAttachments(repo.ctx, { token, port, sessions })
    const call = (path: string, init: { cookie?: boolean; method?: string } = {}) =>
      api.route(
        new Request(`http://127.0.0.1:${port}${path}`, {
          method: init.method ?? "GET",
          headers: {
            host: `127.0.0.1:${port}`,
            origin: `http://127.0.0.1:${port}`,
            ...(init.cookie === false
              ? { "x-qualitylayer-token": token }
              : { cookie: `${sessionCookieName(token)}=${session}` }),
          },
        }),
      )
    const run = createRun(w.home, {
      agent: "claude-code",
      cwd: repo.dir,
      purpose: { kind: "terminal" },
      idempotencyKey: "conversation-closed",
    })
    updateRun(w.home, run.id, 1, { nativeSession: SESSION, status: "running" })
    const route = `/api/agent-runs/${run.id}/conversation`
    const viewed = () => isViewed(repo.ctx, "claude-code", SESSION)

    // Reading the view opens it.
    expect(await viewed()).toBe(false)
    expect((await call(route)).status).toBe(200)
    expect(await viewed()).toBe(true)

    // Closing needs the same access as reading, and only POST closes.
    expect((await call(`${route}/closed`, { method: "POST", cookie: false })).status).toBe(401)
    expect((await call(`${route}/closed`)).status).toBe(404)
    expect(await viewed()).toBe(true)
    expect(
      (
        await call("/api/agent-runs/00000000-0000-4000-8000-000000000000/conversation/closed", {
          method: "POST",
        })
      ).status,
    ).toBe(404)
    const closed = await call(`${route}/closed`, { method: "POST" })
    expect(closed.status).toBe(200)
    expect(await closed.json()).toEqual({ ok: true })
    expect(await viewed()).toBe(false)

    // The last window of the run going away closes the view; another window keeps it open.
    const attachments = Reflect.get(api, "attachments") as Map<unknown, unknown>
    const window = () => {
      const ws = {
        data: { run: run.id, session },
      } as unknown as ServerWebSocket<AgentSocketData>
      attachments.set(ws, { closed: false, unsubscribe: () => {} })
      return ws
    }
    const first = window()
    const second = window()
    await call(route)
    expect(await viewed()).toBe(true)
    api.close(first)
    await Bun.sleep(20)
    expect(await viewed()).toBe(true)
    api.close(second)
    await Bun.sleep(20)
    expect(await viewed()).toBe(false)
    // A window of another run does not matter.
    await call(route)
    const stranger = {
      data: { run: "other-run", session },
    } as unknown as ServerWebSocket<AgentSocketData>
    attachments.set(stranger, { closed: false, unsubscribe: () => {} })
    api.close(stranger)
    await Bun.sleep(20)
    expect(await viewed()).toBe(true)
  } finally {
    clearConversationCache()
    await w.cleanup()
  }
})

// A browser that may answer for the agent and one that can only watch, on one run with a native session.
async function viewers(key: string, port: number) {
  clearConversationCache()
  const w = await world()
  const repo = await w.repo(key)
  const sessions = new Sessions(repo.ctx)
  const capable = await sessions.start(true)
  const watcher = await sessions.start(false)
  const token = `synthetic-${key}-token`
  const api = new RunAttachments(repo.ctx, { token, port, sessions })
  const call = (path: string, who: string, method = "GET", body?: unknown) =>
    api.route(
      new Request(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          host: `127.0.0.1:${port}`,
          origin: `http://127.0.0.1:${port}`,
          cookie: `${sessionCookieName(token)}=${who}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
  const run = createRun(w.home, {
    agent: "claude-code",
    cwd: repo.dir,
    purpose: { kind: "terminal" },
    idempotencyKey: key,
  })
  updateRun(w.home, run.id, 1, { nativeSession: SESSION, status: "running" })
  const attachments = Reflect.get(api, "attachments") as Map<unknown, unknown>
  const window = (session: string) => {
    const ws = { data: { run: run.id, session } } as unknown as ServerWebSocket<AgentSocketData>
    attachments.set(ws, { closed: false, unsubscribe: () => {} })
    return ws
  }
  const viewed = (now?: number) => isViewed(repo.ctx, "claude-code", SESSION, now)
  const open = (now?: number) => isOpen(repo.ctx, "claude-code", SESSION, now)
  const marker = () => {
    const file = join(w.home, "approvals", `claude-code-${keyOf(SESSION)}`, "viewing.json")
    return JSON.parse(readFileSync(file, "utf8")) as { openedAt: number; at: number }
  }
  const wait = async (approval = newApprovalId(), target = "bun test") => {
    const added = await addPending(
      repo.ctx,
      {
        id: approval,
        agent: "claude-code",
        name: "Bash",
        tool: "shell",
        target,
        canAllowSession: true,
        unanswered: "asks" as const,
        createdAt: new Date().toISOString(),
        session: SESSION,
      },
      { pid: process.pid },
    )
    expect(added).toBe(true)
    return approval
  }
  return {
    w,
    api,
    sessions,
    call,
    run,
    capable,
    watcher,
    window,
    viewed,
    open,
    marker,
    wait,
    ctx: repo.ctx,
    route: `/api/agent-runs/${run.id}/conversation`,
    done: async () => {
      // The stand-in windows have no socket to close.
      attachments.clear()
      api.dispose()
      clearConversationCache()
      await w.cleanup()
    },
  }
}

test("a watch-only browser reads the conversation but renews no lease and sees no prompts", async () => {
  const v = await viewers("conversation-watcher", 41979)
  try {
    const id = await v.wait()
    // Reading as a watcher: the snapshot, no prompts, no lease.
    const watched = await v.call(v.route, v.watcher)
    expect(watched.status).toBe(200)
    const body = (await watched.json()) as { agent: string; approvals?: unknown }
    expect(body.agent).toBe("claude-code")
    expect(body.approvals).toBeUndefined()
    expect(await v.viewed()).toBe(false)
    expect(await v.open()).toBe(false)
    // A watcher cannot answer either.
    expect(
      (
        await v.call(`/api/agent-runs/${v.run.id}/approvals/${id}`, v.watcher, "POST", {
          behavior: "allow",
        })
      ).status,
    ).toBe(403)

    // A browser that may answer renews the lease and sees the prompt.
    const answered = (await (await v.call(v.route, v.capable)).json()) as {
      approvals?: { id: string }[]
    }
    expect(answered.approvals?.map((row) => row.id)).toEqual([id])
    expect(await v.viewed()).toBe(true)

    // The watcher's reads do not renew it and its "closed" does not end it.
    const before = v.marker()
    await Bun.sleep(5)
    expect((await v.call(v.route, v.watcher)).status).toBe(200)
    expect(v.marker()).toEqual(before)
    expect((await v.call(`${v.route}/closed`, v.watcher, "POST")).status).toBe(200)
    expect(await v.viewed()).toBe(true)
  } finally {
    await v.done()
  }
})

test("a watch-only browser sees Claude transcript questions as read-only", async () => {
  const v = await viewers("conversation-picker-watcher", 41983)
  try {
    const folder = join(v.w.root, "home", ".claude", "projects", claudeProjectSlug(v.run.cwd))
    mkdirSync(folder, { recursive: true })
    writeFileSync(
      join(folder, `${SESSION}.jsonl`),
      `${JSON.stringify({
        type: "assistant",
        uuid: "ask",
        sessionId: SESSION,
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "ask-call",
              name: "AskUserQuestion",
              input: {
                questions: [
                  { header: "Colour", question: "Which colour?", options: [{ label: "Blue" }] },
                ],
              },
            },
          ],
        },
      })}\n`,
    )
    clearConversationCache()
    const watched = await (await v.call(v.route, v.watcher)).json()
    expect(watched.question).toMatchObject({
      availability: "read-only",
      id: "ask-call",
      agent: "claude-code",
      answerable: false,
    })
    expect(await v.viewed()).toBe(false)
  } finally {
    await v.done()
  }
})

test("only a read renews the lease: a window and the server's clock do not, and the end of the view ends it", async () => {
  const v = await viewers("conversation-lease", 41980)
  const timers = spyOn(globalThis, "setInterval")
  try {
    expect((await v.call(v.route, v.capable)).status).toBe(200)
    expect(await v.viewed()).toBe(true)
    const first = v.marker()
    // The lease is short, and an attached terminal does not hold it: the server renews nothing.
    expect(await v.viewed(Date.now() + VIEW_LEASE_MS + 1_000)).toBe(false)
    expect(await v.open(Date.now() + VIEW_LEASE_MS + 1_000)).toBe(true)
    const mine = v.window(v.capable)
    await Bun.sleep(30)
    expect(v.marker()).toEqual(first)
    expect(timers).not.toHaveBeenCalled()
    expect(Reflect.get(v.api, "leaseTimer")).toBeUndefined()
    expect(Reflect.get(Object.getPrototypeOf(v.api), "beat")).toBeUndefined()

    // The reader's next read renews it, and the first open is kept.
    await v.call(v.route, v.capable)
    expect(v.marker().at).toBeGreaterThan(first.at)
    expect(v.marker().openedAt).toBe(first.openedAt)

    // Its last window going away ends the lease.
    v.api.close(mine)
    await Bun.sleep(20)
    expect(await v.viewed()).toBe(false)
    expect(await v.open()).toBe(false)

    // The reader saying it closed ends it too.
    await v.call(v.route, v.capable)
    const again = v.window(v.capable)
    expect(await v.viewed()).toBe(true)
    expect((await v.call(`${v.route}/closed`, v.capable, "POST")).status).toBe(200)
    expect(await v.viewed()).toBe(false)
    v.api.close(again)

    // A stopped run takes no lease: its reads renew nothing.
    updateRun(v.w.home, v.run.id, 1, { status: "stopped" })
    expect((await v.call(v.route, v.capable)).status).toBe(200)
    expect(await v.viewed()).toBe(false)
    expect(timers).not.toHaveBeenCalled()
  } finally {
    timers.mockRestore()
    await v.done()
  }
})

test("a reader that lost the right to answer renews nothing", async () => {
  const v = await viewers("conversation-revoked", 41981)
  try {
    await v.call(v.route, v.capable)
    v.window(v.capable)
    const held = v.marker()
    await v.sessions.forget()
    await Bun.sleep(5)
    expect((await v.call(v.route, v.capable)).status).toBe(401)
    expect(v.marker()).toEqual(held)
  } finally {
    await v.done()
  }
})

test("two answers at once through the route: one is taken, the other gets a 409", async () => {
  const v = await viewers("conversation-race", 41982)
  try {
    const id = await v.wait()
    await v.call(v.route, v.capable)
    const answer = (behavior: "allow" | "deny") =>
      v.call(`/api/agent-runs/${v.run.id}/approvals/${id}`, v.capable, "POST", { behavior })
    const statuses = (await Promise.all([answer("allow"), answer("deny"), answer("allow")]))
      .map((response) => response.status)
      .sort()
    expect(statuses).toEqual([200, 409, 409])
  } finally {
    await v.done()
  }
})

test("a long command reaches the App whole; a cut one is refused with the reason, then handed to the terminal", async () => {
  const v = await viewers("conversation-long", 41985)
  try {
    const answer = (id: string, behavior: string) =>
      v.call(`/api/agent-runs/${v.run.id}/approvals/${id}`, v.capable, "POST", { behavior })
    const listed = async () =>
      ((await (await v.call(v.route, v.capable)).json()) as { approvals?: PendingApproval[] })
        .approvals ?? []
    const long = "x".repeat(20_000)
    const whole = await v.wait(undefined, long)
    expect(await listed()).toMatchObject([{ id: whole, target: long, cut: false }])
    expect((await answer(whole, "allow")).status).toBe(200)
    await clearPending(v.ctx, "claude-code", SESSION, whole)

    const cut = await v.wait(undefined, `${long}x`)
    expect(await listed()).toMatchObject([{ id: cut, cut: true }])
    const refused = await answer(cut, "allow")
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({
      error: "This command is too long to show here. Read it in the terminal.",
    })
    expect((await answer(cut, "terminal")).status).toBe(200)
    expect(await listed()).toEqual([])
    expect((await answer(cut, "nonsense")).status).toBe(400)
  } finally {
    await v.done()
  }
})
