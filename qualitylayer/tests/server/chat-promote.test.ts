import { expect, test } from "bun:test"
import { startHelpers } from "../../src/core/helpers.ts"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("the paired HTTP promotion route enters the Plan and exposes Reader documents", async () => {
  const repo = await tmpRepo()
  try {
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error(project.error.message)
    const start = await startTask(ctx, project.data, "HTTP Chat", { type: "chat" })
    if (!start.ok) throw new Error(start.error.message)
    const { saveChatPlan } = await import("../../src/core/chat/documents.ts")
    await saveChatPlan(ctx, start.data.task, "# HTTP plan\n")
    const id = encodeURIComponent(`${project.data.id}~${start.data.task.slug}`)
    const origin = "http://127.0.0.1:41976"
    const handle = createHandler(
      admitted(ctx),
      { port: 41976, token: "chat-route-token" },
      new Hub(),
    )
    const call = (path: string, body?: unknown) =>
      handle(
        new Request(`${origin}/api/tasks/${id}/${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            host: "127.0.0.1:41976",
            origin,
            "x-qualitylayer-token": "chat-route-token",
            "content-type": "application/json",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
    expect(await (await call("chat/promote")).json()).toMatchObject({ allowed: true, running: [] })
    expect(await (await call("doc/chat-plan.md")).json()).toMatchObject({
      markdown: "# HTTP plan\n",
    })
    const promoted = await call("chat/promote", { type: "feature" })
    expect(promoted.status).toBe(200)
    expect(await promoted.json()).toMatchObject({
      task: { type: "feature", stage: "plan" },
      then_do: expect.stringContaining("qualitylayer next"),
    })
    expect((await call("chat/promote", { type: "bugfix" })).status).not.toBe(200)
  } finally {
    repo.cleanup()
  }
})

import { resolveRepo } from "../../src/core/paths.ts"
import { startTask } from "../../src/core/task/startup.ts"
import * as api from "../../src/server/api.ts"
import { admitted } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"

test("App promotion uses the same in-place transition and rejects invalid kinds", async () => {
  const { ctx } = memCtx()
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const start = await startTask(ctx, repo.data, "App promotion", { type: "chat" })
  if (!start.ok) throw new Error(start.error.message)
  const promote = (api as Record<string, unknown>).postChatPromote as typeof api.postChatPromote
  expect(promote).toBeFunction()
  if (!promote) return
  const id = `${repo.data.id}~${start.data.task.slug}`
  expect((await promote(ctx, id, { type: "chat" })).ok).toBe(false)
  expect(await api.chatPromotionState(ctx, id)).toMatchObject({
    ok: true,
    data: { allowed: true, running: [] },
  })
  expect(await promote(ctx, id, { type: "bugfix" })).toMatchObject({
    ok: true,
    data: { task: { type: "bugfix", stage: "plan" } },
  })
  expect((await promote(ctx, id, { type: "feature" })).ok).toBe(false)
  expect(await api.chatPromotionState(ctx, id)).toMatchObject({
    ok: true,
    data: { allowed: false },
  })
})

test("App reports the exact active slices and cannot promote a Chat with malformed helper state", async () => {
  const { ctx, fs } = memCtx()
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const start = await startTask(ctx, repo.data, "App active slice", { type: "chat" })
  if (!start.ok) throw new Error(start.error.message)
  const task = start.data.task
  const id = `${repo.data.id}~${task.slug}`
  await startHelpers(
    ctx,
    task,
    [{ role: "slice", id: "cs3-active", when: "start", brief: "Build", fallback: "Build" }],
    { "cs3-active": 3 },
  )
  expect(await api.chatPromotionState(ctx, id)).toMatchObject({
    ok: true,
    data: { allowed: false, running: ["slice 3 (cs3-active)"] },
  })
  expect((await api.postChatPromote(ctx, id, { type: "feature" })).ok).toBe(false)
  await fs.writeFile(`${task.runtimeDir}/helpers.json`, "malformed")
  expect((await api.postChatPromote(ctx, id, { type: "bugfix" })).ok).toBe(false)
})
