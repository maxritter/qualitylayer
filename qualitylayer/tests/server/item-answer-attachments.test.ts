import { afterEach, expect, test } from "bun:test"
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { putItemAnswer, readComments, takeImmediate } from "../../src/core/gate/comments.ts"
import { threadsOf } from "../../src/core/interaction-docs/threads.ts"
import { flattenItems, resolveItem } from "../../src/core/items.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { taskItems } from "../../src/core/task/items.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { docsRoute } from "../../src/server/interaction-docs.ts"
import { turnRoute } from "../../src/server/interaction-turn.ts"
import { planWithDoneMeans, writePlanBody } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())
const log = { name: "failure.log", bytes: new TextEncoder().encode("request failed\n") }
const base = "http://127.0.0.1:41973"

async function world() {
  repo = await tmpRepo()
  // A computer with a screen, on Linux too: without one, a new task asks in the terminal only.
  repo.env.DISPLAY = ":0"
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  const task = await createTask(ctx, found.data, "item attachment fixture")
  await writePlanBody(
    repo.repo,
    task.slug,
    planWithDoneMeans(["The correction is visible.", "Other work stays intact."]),
  )
  const item = flattenItems(await taskItems(ctx, task, null)).find(
    (it) => it.kind === "done" && !it.children,
  )
  if (!item) throw new Error("Missing fixture item")
  const id = `${found.data.id}~${task.slug}`
  const send = async (answer: unknown, files = [log]) => {
    const form = new FormData()
    form.set("answer", JSON.stringify(answer))
    for (const file of files) form.append("file", new Blob([file.bytes]), file.name)
    const response = await turnRoute(
      ctx,
      id,
      ["turn", "item"],
      new Request(base, { method: "POST", body: form }),
    )
    if (!response) throw new Error("Missing item response")
    return response
  }
  const body = { item: item.id, seen: item.digest, answer: { kind: "change" } }
  return { ctx, task, item, id, send, body }
}

test("file-only item answers retain their bytes and reach the agent once", async () => {
  const w = await world()
  expect((await w.send(w.body)).status).toBe(200)
  const comments = await readComments(w.ctx, w.task)
  const saved = comments[0]
  if (!saved?.files?.[0]) throw new Error("Missing recorded file")
  expect(saved?.files).toHaveLength(1)
  expect(await readFile(saved.files[0].path, "utf8")).toBe("request failed\n")
  expect(threadsOf(comments)[0]?.comments[0]?.files).toHaveLength(1)
  const projected = resolveItem(w.item, { comments, decided: [] }).answer
  expect(projected?.files).toEqual([
    { name: "failure.log", type: "text/plain", size: log.bytes.length },
  ])
  expect(projected?.attachmentComment).toBe(saved?.id)
  expect(JSON.stringify(projected)).not.toContain(repo.home)
  expect((await takeImmediate(w.ctx, w.task))[0]?.files?.[0]?.path).toBe(saved?.files?.[0]?.path)
  expect(await takeImmediate(w.ctx, w.task)).toEqual([])
})

test("stale, missing and foreign item uploads create no files or answers", async () => {
  const w = await world()
  for (const body of [
    { ...w.body, seen: "stale" },
    { ...w.body, item: "other:done:1" },
    { ...w.body, item: "" },
  ]) {
    expect((await w.send(body)).status).toBe(400)
  }
  expect(await readComments(w.ctx, w.task)).toEqual([])
  expect(await readdir(join(w.task.runtimeDir, "attachments")).catch(() => [])).toEqual([])
})

test("bad bytes and caller-supplied paths cannot become item attachments", async () => {
  const w = await world()
  expect(
    (await w.send(w.body, [{ name: "fake.png", bytes: new TextEncoder().encode("not an image") }]))
      .status,
  ).toBe(400)
  expect((await w.send({ ...w.body, files: [{ path: "/etc/passwd" }] })).status).toBe(400)
  expect((await w.send({ ...w.body, answer: null })).status).toBe(400)
  expect(await readComments(w.ctx, w.task)).toEqual([])
  expect(await readdir(join(w.task.runtimeDir, "attachments")).catch(() => [])).toEqual([])
})

test("a recorded item file uses the existing task-bound guarded attachment reader", async () => {
  const w = await world()
  await w.send(w.body)
  const saved = (await readComments(w.ctx, w.task))[0]
  if (!saved) throw new Error("Missing recorded answer")
  const path = `/api/tasks/${encodeURIComponent(w.id)}/interaction/docs/attachment?${new URLSearchParams({ comment: saved.id, name: "failure.log" })}`
  const read = await docsRoute(w.ctx, w.id, ["docs", "attachment"], new Request(base + path))
  expect(read?.status).toBe(200)
  expect(await read?.text()).toBe("request failed\n")
  expect(read?.headers.get("x-content-type-options")).toBe("nosniff")
  const missing = await docsRoute(
    w.ctx,
    w.id,
    ["docs", "attachment"],
    new Request(base + path.replace("failure.log", "other.log")),
  )
  expect(missing?.status).toBe(404)
})

test("nested caller file metadata is not trusted as an upload", async () => {
  const w = await world()
  const response = await w.send(
    {
      ...w.body,
      answer: {
        kind: "change",
        files: [{ name: "secret.txt", type: "text/plain", size: 20, path: "/etc/passwd" }],
        attachmentComment: "foreign",
      },
    },
    [],
  )
  expect(response.status).toBe(200)
  const comments = await readComments(w.ctx, w.task)
  expect(comments[0]?.files).toBeUndefined()
  expect(resolveItem(w.item, { comments, decided: [] }).answer?.files).toBeUndefined()
  expect(await readdir(join(w.task.runtimeDir, "attachments")).catch(() => [])).toEqual([])
})

test("failed comment persistence cleans only its new upload directory", async () => {
  const w = await world()
  const before = await putItemAnswer(
    w.ctx,
    w.task,
    w.item,
    { kind: "change", note: "Earlier", at: 1 },
    { files: [log] },
  )
  if (!before?.files?.[0]) throw new Error("Missing earlier file")
  const fs = {
    ...w.ctx.fs,
    atomicWrite: async (path: string, text: string) => {
      if (path.endsWith("comments.json")) throw new Error("fixture write refused")
      return w.ctx.fs.atomicWrite(path, text)
    },
  }
  await expect(
    putItemAnswer({ ...w.ctx, fs }, w.task, w.item, { kind: "change", at: 2 }, { files: [log] }),
  ).rejects.toThrow("fixture write refused")
  expect(await readdir(join(w.task.runtimeDir, "attachments"))).toEqual([before.id])
  expect(await readFile(before.files[0].path, "utf8")).toBe("request failed\n")
  expect((await readComments(w.ctx, w.task))[0]?.id).toBe(before.id)
})

test("a later agreement-record failure does not delete an already recorded file", async () => {
  const w = await world()
  const ctx = {
    ...w.ctx,
    fs: {
      ...w.ctx.fs,
      atomicWrite: async (path: string, text: string) => {
        if (!path.endsWith("comments.json")) throw new Error("fixture agreement refused")
        return w.ctx.fs.atomicWrite(path, text)
      },
    },
  }
  await expect(
    putItemAnswer(ctx, w.task, w.item, { kind: "agree", at: 1 }, { files: [log] }),
  ).rejects.toThrow("fixture agreement refused")
  const saved = (await readComments(w.ctx, w.task))[0]
  if (!saved?.files?.[0]) throw new Error("Missing accepted comment file")
  expect(await readFile(saved.files[0].path, "utf8")).toBe("request failed\n")
})
