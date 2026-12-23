// `projects`, `notifications`, `usage`, `retention status`, `update --check` and the machines commands:
// what the App's Settings, sidebar and bell read and change, from the command line.

import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { updateCmd } from "../../src/cli/commands/install.ts"
import { machinesCmd } from "../../src/cli/commands/machines.ts"
import { notificationsCmd } from "../../src/cli/commands/notifications.ts"
import { projectsCmd } from "../../src/cli/commands/projects.ts"
import { retentionCmd } from "../../src/cli/commands/retention.ts"
import { usageCmd } from "../../src/cli/commands/usage.ts"
import { renderText } from "../../src/cli/output.ts"
import { assetName } from "../../src/core/install/download.ts"
import { readLooks } from "../../src/core/project-look-store.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { VERSION } from "../../src/core/version.ts"
import type { Ctx, Result } from "../../src/ctx.ts"
import * as serverLock from "../../src/server/lock.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"

/** The server a command finds; null when none runs and none may be started. */
let running: { port: number; token: string } | null = null
mock.module("../../src/server/lock.ts", () => ({
  ...serverLock,
  ensureCockpit: async () => running,
}))
afterEach(() => {
  running = null
})

let w: World
let repo: Repo
beforeAll(async () => {
  w = await world({ offline: true })
  repo = await w.repo("shop")
  await registerProject(repo.ctx, repo.ref)
})
afterAll(() => w.cleanup())

const text = (result: Result<unknown>) => renderText(result)

test("projects are listed with their ids, renamed, hidden and shown as in the sidebar", async () => {
  const { id } = repo.ref
  expect(await projectsCmd(repo.ctx, [])).toMatchObject({
    ok: true,
    data: { projects: [{ id, name: "shop", paths: [repo.dir], hidden: false }] },
  })
  expect(await projectsCmd(repo.ctx, ["rename", "shop", "The shop"])).toMatchObject({
    ok: true,
    data: { id, name: "The shop" },
  })
  expect((await projectsCmd(repo.ctx, ["hide", id])).ok).toBe(true)
  expect((await readLooks(repo.ctx)).projects[id]).toEqual({ label: "The shop", hidden: true })
  expect(text(await projectsCmd(repo.ctx, ["list"]))).toContain("The shop")
  expect(text(await projectsCmd(repo.ctx, ["list"]))).toContain("(hidden)")
  // By its folder, from inside it.
  expect((await projectsCmd(repo.ctx, ["show", "."])).ok).toBe(true)
  expect((await readLooks(repo.ctx)).projects[id]).toEqual({ label: "The shop" })
  for (const wrong of [
    ["hide"],
    ["hide", "nothing"],
    ["rename", "shop"],
    ["list", "--all"],
    ["drop"],
  ])
    expect((await projectsCmd(repo.ctx, wrong)).ok).toBe(false)
})

test("projects add takes a repository, and an empty folder only with --init", async () => {
  const empty = join(w.root, "fresh")
  await mkdir(empty)
  expect(text(await projectsCmd(repo.ctx, ["add", "../fresh"]))).toContain("no Git repository")
  expect(existsSync(join(empty, ".git"))).toBe(false)
  expect(await projectsCmd(repo.ctx, ["add", "../fresh", "--init"])).toMatchObject({
    ok: true,
    data: { name: "fresh", path: empty },
  })
  expect(text(await projectsCmd(repo.ctx, []))).toContain(empty)
  expect((await projectsCmd(repo.ctx, ["add", "../absent"])).ok).toBe(false)
})

test("notifications clear removes the settled ones and keeps what waits", async () => {
  const task = await repo.task("Bell")
  const id = `${task.repoId}~${task.slug}`
  const note = (name: string, state: string) => ({
    id: name,
    project: task.repoId,
    text: `${name} notice`,
    at: 1,
    target: { taskId: id, step: "plan", itemId: name, view: "plan" },
    state,
    settledAt: state === "settled" ? Date.now() : null,
    batch: null,
  })
  await writeFile(
    join(w.home, "interaction-shell-notifications.json"),
    JSON.stringify([note("done", "settled")]),
  )
  expect(text(await notificationsCmd(repo.ctx, ["list"]))).toContain("done notice")
  expect((await notificationsCmd(repo.ctx, ["clear", "--all"])).ok).toBe(false)
  expect(await notificationsCmd(repo.ctx, ["clear", "--project", "another"])).toMatchObject({
    ok: true,
    data: { cleared: 0 },
  })
  expect(await notificationsCmd(repo.ctx, ["clear"])).toMatchObject({
    ok: true,
    data: { cleared: 1 },
  })
  expect(text(await notificationsCmd(repo.ctx, []))).not.toContain("done notice")
})

test("usage reads the agents' own records for a period", async () => {
  const at = new Date().toISOString()
  const file = join(w.root, "home", ".claude", "projects", "-shop", "one.jsonl")
  await mkdir(dirname(file), { recursive: true })
  const message = {
    id: "m1",
    role: "assistant",
    model: "claude-opus-5-5",
    usage: { input_tokens: 1_000_000, output_tokens: 200_000 },
  }
  await writeFile(file, `${JSON.stringify({ type: "assistant", timestamp: at, message })}\n`)
  const read = await usageCmd(repo.ctx, ["--period", "7d"])
  expect(read).toMatchObject({ ok: true, data: { period: 7, complete: true } })
  expect(text(read)).toContain("Claude Code  1.2M tokens  1 session")
  expect((await usageCmd(repo.ctx, [])).ok).toBe(true)
  for (const wrong of [["--period", "90d"], ["--since", "7d"], ["now"]])
    expect((await usageCmd(repo.ctx, wrong)).ok).toBe(false)
})

/** This computer's server, answered in the test's own process, with the key it was asked with. */
async function withServer(
  ctx: Ctx,
  answer: (method: string, path: string, body: unknown) => unknown,
) {
  const asked: string[] = []
  ctx.http.fetch = async (url, init) => {
    const { pathname, search } = new URL(String(url))
    const key = new Headers(init?.headers).get("x-qualitylayer-token")
    if (key !== "key-of-this-server") return new Response("no key", { status: 401 })
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    asked.push(`${init?.method} ${pathname}${search} ${JSON.stringify(body) ?? ""}`.trim())
    return Response.json(answer(init?.method ?? "GET", pathname, body))
  }
  running = { port: 41999, token: "key-of-this-server" }
  return asked
}

test("usage limits and usage resume ask this computer's server, and cancelling needs the person", async () => {
  expect(text(await usageCmd(await agentChat(w.root, repo.dir, ["x"]), ["limits"]))).toContain(
    "qualitylayer app ensure",
  )
  const task = await repo.task("Long build")
  const ctx = await agentChat(w.root, repo.dir, [
    "Do not go on tonight. Cancel the resume of Long build.",
  ])
  const resetsAt = Date.now() + 3_600_000
  let planned = 1
  const asked = await withServer(ctx, (_method, path) =>
    path.endsWith("/cancel-task")
      ? { ok: true, cancelled: planned }
      : {
          ok: true,
          limits: [
            {
              agent: "codex",
              name: "Codex",
              state: "reported",
              cause: null,
              plan: "Pro",
              reason: null,
              windows: [{ label: "5 hours", usedPercent: 42, resetsAt, reached: false }],
            },
          ],
          resumes: [],
          stopped: [{ task: "a~b", run: "r", agent: "codex", resumeAt: resetsAt }],
          resumeAfterReset: true,
        },
  )
  const shown = text(await usageCmd(ctx, ["limits", "--refresh"]))
  expect(shown).toContain("5 hours: 42% used, resets ")
  expect(shown).toContain("a~b stopped at the limit of codex, goes on ")
  expect(asked).toEqual(["GET /api/limits?refresh=1"])

  const cancel = ["resume", "cancel", task.slug]
  expect(text(await usageCmd(ctx, cancel))).toContain("Only the person cancels")
  expect(text(await usageCmd(ctx, ["resume", task.slug]))).toContain("usage")
  expect(asked).toHaveLength(1)
  const words = ["--asked", "cancel the resume of long build"]
  expect((await usageCmd(ctx, [...cancel, ...words])).ok).toBe(true)
  expect(asked[1]).toBe(
    `POST /api/limits/resume/cancel-task {"task":"${task.repoId}~${task.slug}"}`,
  )
  planned = 0
  expect(text(await usageCmd(ctx, [...cancel, ...words]))).toContain("No resume is planned")
})

test("machines update and sessions name one machine and say what its server answered", async () => {
  const ctx = await agentChat(w.root, repo.dir, ["x"])
  let sessions: number | null = 2
  const machine = { id: "m1", name: "studio", target: "me@studio", state: "connected" }
  const asked = await withServer(ctx, (_method, path) => {
    if (path === "/api/machines") return { ok: true, machines: [machine] }
    if (path === "/api/machines/m1/sessions") return { ok: true, running: sessions }
    return { ok: true, from: "15.0.0", version: VERSION }
  })
  expect(text(await machinesCmd(ctx, ["sessions", "studio"]))).toBe(
    "2 agent sessions run on studio.",
  )
  sessions = null
  expect(text(await machinesCmd(ctx, ["sessions", "studio"]))).toContain("did not answer")
  expect(text(await machinesCmd(ctx, ["update", "studio"]))).toBe(
    `studio updated from 15.0.0 to ${VERSION}.`,
  )
  expect(asked.at(-1)).toBe("POST /api/machines/m1/update")
  const before = asked.filter((line) => line.startsWith("POST")).length
  expect(text(await machinesCmd(ctx, ["update", "studio", "--all"]))).toContain("usage")
  expect(text(await machinesCmd(ctx, ["update", "attic"]))).toContain("No machine is called")
  expect(asked.filter((line) => line.startsWith("POST"))).toHaveLength(before)
})

test("update --check says what is newer and installs nothing", async () => {
  const ctx = w.ctxAt(repo.dir)
  const asked: string[] = []
  const offer = (version: string) => {
    ctx.http.fetch = async (url) => {
      asked.push(String(url))
      return Response.json([
        {
          tag_name: `v${version}`,
          published_at: "2026-12-01T00:00:00Z",
          assets: [{ name: assetName() }],
        },
      ])
    }
  }
  offer("99.0.0")
  const newer = await updateCmd(ctx, ["--check"])
  expect(newer).toMatchObject({ ok: true, data: { current: VERSION, available: "99.0.0" } })
  expect(text(newer)).toContain("qualitylayer update")
  offer(VERSION)
  expect(await updateCmd(ctx, ["--check"])).toMatchObject({ ok: true, data: { available: null } })
  expect(asked.every((url) => url.includes("/releases"))).toBe(true)
  expect(asked.some((url) => url.includes("/download/"))).toBe(false)
  for (const wrong of [["--check", "--force"], ["--check=1"], ["--version", "13.0.0", "--check"]])
    expect((await updateCmd(ctx, wrong)).ok).toBe(false)
})

test("retention status reads the disk use and sweeps nothing", async () => {
  const shown = await retentionCmd(repo.ctx, ["status"])
  expect(shown).toMatchObject({ ok: true, data: { partial: false, path: "~/.qualitylayer" } })
  expect(text(shown)).toMatch(/^Disk use: [\d.]+ MB in ~\/\.qualitylayer$/)
  expect((await retentionCmd(repo.ctx, ["status", "--now", "2026-12-23"])).ok).toBe(false)
})
