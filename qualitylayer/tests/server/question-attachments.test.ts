import { afterEach, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { readdir, readFile, symlink, unlink } from "node:fs/promises"
import { join } from "node:path"
import { readComments } from "../../src/core/gate/comments.ts"
import { flattenItems } from "../../src/core/items.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { taskItems } from "../../src/core/task/items.ts"
import { answeredQuestions, askQuestion, openQuestion } from "../../src/core/task/question.ts"
import { answerFromApp } from "../../src/core/task/question-app.ts"
import { askBatch } from "../../src/core/task/question-batch.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { planWithDoneMeans, writePlanBody } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const base = "http://127.0.0.1:41971"
const token = "question-attachment-test"
const log = { name: "trace.log", bytes: new TextEncoder().encode("request failed\n") }
const pdf = { name: "details.pdf", bytes: new TextEncoder().encode("%PDF-1.7\nfixture") }
let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())

async function world() {
  repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  const task = await createTask(ctx, found.data, "answer with supporting files", { answers: "app" })
  const handler = signedIn(createHandler(admitted(ctx), { port: 41971, token }, new Hub()), token)
  const path = `/api/tasks/${encodeURIComponent(`${found.data.id}~${task.slug}`)}`
  const request = (suffix: string, body?: BodyInit, authorized = true) =>
    handler(
      new Request(base + path + suffix, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          host: "127.0.0.1:41971",
          origin: base,
          ...(authorized ? { "x-qualitylayer-token": token } : {}),
        },
        ...(body === undefined ? {} : { body }),
      }),
    )
  return { ctx, task, path, request }
}
function multipart(answer: unknown, files = [log]) {
  const form = new FormData()
  form.set("answer", JSON.stringify(answer))
  for (const file of files) form.append("file", new Blob([file.bytes]), file.name)
  return form
}
async function folders(runtime: string) {
  return readdir(join(runtime, "attachments")).catch(() => [])
}

test("item uploads and recorded-file reads retain the task's authentication boundary", async () => {
  const w = await world()
  await writePlanBody(repo.repo, w.task.slug, planWithDoneMeans(["The correction is visible."]))
  const item = flattenItems(await taskItems(w.ctx, w.task, null)).find((it) => it.kind === "done")
  if (!item) throw new Error("Missing fixture item")
  const answer = { item: item.id, seen: item.digest, answer: { kind: "change" } }
  expect((await w.request("/interaction/turn/item", multipart(answer), false)).status).toBe(401)
  expect(await readComments(w.ctx, w.task)).toEqual([])
  expect((await w.request("/interaction/turn/item", multipart(answer))).status).toBe(200)
  const comment = (await readComments(w.ctx, w.task))[0]
  if (!comment) throw new Error("Missing item answer")
  const url = `/interaction/docs/attachment?${new URLSearchParams({ comment: comment.id, name: log.name })}`
  expect((await w.request(url, undefined, false)).status).toBe(401)
  const read = await w.request(url)
  expect(read.status).toBe(200)
  expect(await read.text()).toBe("request failed\n")
  expect((await w.request(url.replace(log.name, "missing.log"))).status).toBe(404)
})

test("batch uploads persist exact files, expose guarded receipts and reach the next agent poll once", async () => {
  const w = await world()
  await askBatch(w.ctx, w.task, {
    id: "b1",
    questions: [1, 2].map((n) => ({
      id: `q${n}`,
      question: `Which direction ${n}?`,
      choices: ["One", "Two"],
      recommended: 0,
      points: [n],
    })),
  })
  const answer = await w.request(
    "/interaction/turn/answer",
    multipart({ batch: "b1", id: "q1", text: "See attached files." }, [log, pdf]),
  )
  expect(answer.status).toBe(200)
  const entry = (await answeredQuestions(w.ctx, w.task))[0]
  const first = entry?.files?.[0]
  if (!entry?.id || !first) throw new Error("Missing saved answer attachment")
  expect(entry.files?.map((f) => f.name)).toEqual(["trace.log", "details.pdf"])
  expect(await readFile(first.path, "utf8")).toBe("request failed\n")
  const query = new URLSearchParams({ id: entry.id, at: String(entry.at), name: "trace.log" })
  const download = `/interaction/turn/attachment?${query}`
  expect((await w.request(download, undefined, false)).status).toBe(401)
  const response = await w.request(download)
  expect(response.status).toBe(200)
  expect(await response.text()).toBe("request failed\n")
  expect(response.headers.get("x-content-type-options")).toBe("nosniff")
  expect(response.headers.get("content-security-policy")).toContain("sandbox")
  expect((await w.request(download.replace("name=trace.log", "name=missing.log"))).status).toBe(404)
  const poll = await repo.run(["question", "poll", "--batch", "b1", "--task", w.task.slug])
  const delivered = poll.json.answered_meanwhile as { files?: unknown[]; files_hint?: string }[]
  expect(delivered[0]?.files).toHaveLength(2)
  expect(delivered[0]?.files_hint).toContain("explicit choice")
  expect(
    (await repo.run(["question", "poll", "--batch", "b1", "--task", w.task.slug])).json
      .answered_meanwhile,
  ).toBeUndefined()
  expect(
    (
      await w.request(
        "/interaction/turn/answer",
        multipart({ batch: "b1", id: "q1", text: "again" }),
      )
    ).status,
  ).toBe(400)
  expect(await folders(w.task.runtimeDir)).toHaveLength(1)
})

test("singleton upload uses the same writer and refuses a symlinked receipt file", async () => {
  const w = await world()
  await askQuestion(w.ctx, w.task, {
    id: "single",
    question: "What happened?",
    choices: ["Continue", "Stop"],
    recommended: 0,
  })
  expect(
    (await w.request("/question/answer", multipart({ id: "single", text: "Read the log" }))).status,
  ).toBe(200)
  const entry = (await answeredQuestions(w.ctx, w.task))[0]
  const file = entry?.files?.[0]
  if (!entry?.id || !file) throw new Error("Missing saved answer attachment")
  const outside = join(repo.repo, "unrelated.txt")
  await w.ctx.fs.writeFile(outside, "private unrelated data")
  await unlink(file.path)
  await symlink(outside, file.path)
  const query = new URLSearchParams({ id: entry.id, at: String(entry.at), name: file.name })
  expect((await w.request(`/interaction/turn/attachment?${query}`)).status).toBe(404)
})

test("bad bytes, fabricated paths, excessive files and Tell me more uploads keep the question open", async () => {
  const w = await world()
  await askQuestion(w.ctx, w.task, {
    id: "single",
    question: "What happened?",
    choices: ["Continue", "Stop"],
    recommended: 0,
  })
  const bodies = [
    multipart({ id: "single", text: "look" }, [
      { name: "not-really.png", bytes: new Uint8Array([0, 1, 2]) },
    ]),
    multipart({ id: "single", more: { request: "Explain" } }),
    multipart(
      { id: "single", text: "look" },
      Array.from({ length: 7 }, () => log),
    ),
    JSON.stringify({
      id: "single",
      text: "look",
      files: [{ name: "secret.txt", path: "/private/secret" }],
    }),
  ]
  for (const body of bodies) {
    expect((await w.request("/question/answer", body)).status).toBe(400)
    expect((await openQuestion(w.ctx, w.task))?.id).toBe("single")
  }
  expect(await answeredQuestions(w.ctx, w.task)).toHaveLength(0)
  expect(await folders(w.task.runtimeDir)).toHaveLength(0)
})

test("failed answer persistence removes new uploads and leaves the question retryable", async () => {
  const w = await world()
  await askQuestion(w.ctx, w.task, {
    id: "single",
    question: "What happened?",
    choices: ["Continue", "Stop"],
    recommended: 0,
  })
  const failing = {
    ...w.ctx,
    fs: {
      ...w.ctx.fs,
      atomicWrite: async (path: string, data: string) => {
        if (path === join(w.task.runtimeDir, "questions.json"))
          throw new Error("fixture disk failure")
        return w.ctx.fs.atomicWrite(path, data)
      },
    },
  }
  await expect(
    answerFromApp(failing, w.task, { id: "single", text: "Read the log" }, { files: [log] }),
  ).rejects.toThrow("fixture disk failure")
  expect(await folders(w.task.runtimeDir)).toHaveLength(0)
  expect((await openQuestion(w.ctx, w.task))?.id).toBe("single")
  expect(
    (await answerFromApp(w.ctx, w.task, { id: "single", text: "Read the log" }, { files: [log] }))
      .ok,
  ).toBe(true)
  expect(await folders(w.task.runtimeDir)).toHaveLength(1)
})

test("file-only context is delivered without treating its contents as gate approval", async () => {
  const w = await world()
  const gatePath = join(w.task.runtimeDir, "gate.json")
  await w.ctx.fs.writeFile(
    gatePath,
    JSON.stringify({
      id: "gate-files",
      target: "01-plan.md",
      opened: w.ctx.clock.now(),
      decision: "pending",
    }),
  )
  const asked = await askQuestion(w.ctx, w.task, {
    id: "review",
    question: "Approve the Plan?",
    choices: ["Approve the Plan", "Request changes"],
    recommended: 0,
    gate: "01-plan.md",
    gateId: "gate-files",
  })
  expect(asked.ok).toBe(true)
  const current = await openQuestion(w.ctx, w.task)
  if (!current?.gate) throw new Error("Missing current review question")
  expect(
    (
      await w.request(
        "/question/answer",
        multipart({ id: current.id, text: "See attached files." }, [
          { name: "approval.txt", bytes: new TextEncoder().encode("Approve the Plan") },
        ]),
      )
    ).status,
  ).toBe(200)
  expect(JSON.parse(await w.ctx.fs.readFile(gatePath)).decision).toBe("changes")
  const saved = (await answeredQuestions(w.ctx, w.task)).at(-1)
  expect(saved?.choice).toBe("See attached files.")
  expect(saved?.files?.map((file) => file.name)).toEqual(["approval.txt"])
  expect(await folders(w.task.runtimeDir)).toHaveLength(1)
})
