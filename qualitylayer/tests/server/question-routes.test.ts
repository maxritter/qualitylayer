// The question card's routes, in process, over a real task: answer, cancel (Tell me more) and
// change. Each is refused without the token and with a body that names no open question; an
// answer goes through the core that closes the question, and the detail carries the heartbeat.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { askQuestion, openQuestion, showQuestion } from "../../src/core/task/question.ts"
import { homeQuestionDir } from "../../src/core/task/question-app.ts"
import { loadTask, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { taskSummary } from "../../src/server/api.ts"
import { admitted } from "../helpers/admission.ts"
import { seedLegacyHomeBatch } from "../helpers/legacyHomeBatch.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`

let repo: TmpRepo
let ctx: Ctx
let handle: (request: Request) => Promise<Response>
let taskId = ""
let slug = ""

function call(path: string, body: unknown, token: string | null = TOKEN, origin = BASE) {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${PORT}`,
    origin,
    "content-type": "application/json",
  }
  if (token !== null) headers["x-qualitylayer-token"] = token
  return handle(
    new Request(`${BASE}${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
  )
}

async function post(path: string, body: unknown) {
  const response = await call(path, body)
  return (await response.json()) as Record<string, unknown>
}

async function task(): Promise<Task> {
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error("no repo")
  const loaded = await loadTask(ctx, found.data, slug)
  if (loaded === null) throw new Error("no task")
  return loaded
}

const Q = (id: string) => ({
  id,
  question: `Keep open sessions across a restart (${id})?`,
  choices: ["No, keep them in memory", "Yes, store them in Postgres"],
  recommended: 0,
})

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  const made = await repo.run(["task", "start", "keep sessions across a restart"])
  slug = made.json.task as string
  ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  handle = signedIn(createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()), TOKEN)
  const listed = await handle(
    new Request(`${BASE}/api/tasks`, {
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
    }),
  )
  const tasks = ((await listed.json()) as { tasks: { id: string }[] }).tasks
  taskId = encodeURIComponent(tasks[0]?.id ?? "")
}, 120_000)

afterAll(() => repo?.cleanup())

test("compact live summaries preserve gate-item routing without an explicit gate", async () => {
  const saved = await askQuestion(ctx, await task(), {
    ...Q("split-side-summary"),
    choices: [
      { label: "Keep it", kind: "agree" },
      { label: "Change it", kind: "change" },
    ],
    settles: ["plan:decision:d1"],
  })
  if (!saved.ok) throw new Error(saved.error.message)
  const result = await taskSummary(ctx, decodeURIComponent(taskId))
  if (!result.ok) throw new Error(result.error.message)
  expect(result.data.live?.question).toMatchObject({ gate: null, settles: ["plan:decision:d1"] })
})

test("the server follows q1 to q2 for Codex with a missing anchor; an unrelated session's prompt stays out", async () => {
  const isolated = await tmpRepo()
  try {
    const made = await isolated.run(["task", "start", "Teams integration"])
    const local = realCtx({ env: isolated.env, cwd: realpathSync(isolated.repo) })
    const found = await resolveRepo(local)
    if (!found.ok) throw new Error("no repo")
    const runtime = await loadTask(local, found.data, made.json.task as string)
    if (runtime === null) throw new Error("no task")
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const handler = signedIn(
      createHandler(admitted(local), { port: PORT, token: TOKEN }, new Hub()),
      TOKEN,
    )
    const id = encodeURIComponent(`${found.data.id}~${runtime.slug}`)
    const answer = async (qid: string) =>
      handler(
        new Request(`${BASE}/api/tasks/${id}/question/answer`, {
          method: "POST",
          headers: {
            host: `127.0.0.1:${PORT}`,
            origin: BASE,
            "x-qualitylayer-token": TOKEN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ id: qid, choice: 0 }),
        }),
      )
    const get = async () => {
      const response = await handler(
        new Request(`${BASE}/api/tasks/${id}`, {
          headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
        }),
      )
      return (
        (await response.json()) as {
          task: {
            question: { id: string; number: number } | null
            live: { question: { number: number }; signals: { agent: string; cli: { at: number } } }
            answeredQuestions: { id: string }[]
          }
        }
      ).task
    }
    await local.fs.writeFile(
      join(runtime.runtimeDir, "session.json"),
      JSON.stringify({
        agent: "codex",
        phase: "discuss",
        state: "busy",
        heartbeat: local.clock.now(),
        since: local.clock.now(),
        checkout: isolated.repo,
      }),
    )
    await askQuestion(local, runtime, Q("first"))
    const first = await get()
    await answer("first")
    for (const grade of [1, 2, 3]) {
      const id = `launch-${grade}`
      await askQuestion(local, runtime, {
        ...Q(id),
        grade,
        why: "Company launch",
        about: {
          doc: "01-discuss.md",
          section: "Launch",
          quote: "Each company must allow the Teams app.",
        },
      })
      const next = await get()
      expect(next.question?.id).toBe(id)
      expect(next.question?.number).toBe((first.question?.number ?? 0) + grade)
      expect(next.live.question.number).toBe(next.question?.number ?? 0)
      expect(next.live.signals.agent).toBe("codex")
      expect(next.live.signals.cli.at).toBeNumber()
      expect(next.answeredQuestions.some((q) => q.id === "first")).toBe(true)
      await answer(id)
    }
    await isolated.run(["hook", "prompt"], {
      input: JSON.stringify({
        session_id: "unrelated-session",
        cwd: isolated.repo,
        prompt: "Work on the other project",
      }),
    })
    expect(await local.fs.exists(join(runtime.runtimeDir, "prompt-unrelated-session.json"))).toBe(
      false,
    )
  } finally {
    isolated.cleanup()
  }
})

describe("POST …/question/answer", () => {
  test("is refused without the token, or from another origin", async () => {
    await askQuestion(ctx, await task(), Q("q1"))
    expect(
      (await call(`/api/tasks/${taskId}/question/answer`, { id: "q1", choice: 0 }, null)).status,
    ).toBe(401)
    const foreign = await call(
      `/api/tasks/${taskId}/question/answer`,
      { id: "q1", choice: 0 },
      TOKEN,
      "https://evil.example",
    )
    expect(foreign.status).toBeGreaterThanOrEqual(400)
    expect((await openQuestion(ctx, await task()))?.id).toBe("q1")
  })

  test("is refused for a question that is not the one waiting, and for a body that is no answer", async () => {
    const wrong = await post(`/api/tasks/${taskId}/question/answer`, { id: "q0", choice: 0 })
    expect(wrong.ok).toBe(false)
    expect(JSON.stringify(wrong)).toContain("not the one waiting")
    const empty = await post(`/api/tasks/${taskId}/question/answer`, { id: "q1" })
    expect(empty.ok).toBe(false)
  })

  test("takes Tell me more and leaves the question open; then a choice closes it", async () => {
    const more = await post(`/api/tasks/${taskId}/question/answer`, {
      id: "q1",
      more: { request: "How often?" },
    })
    expect(more.ok).toBe(true)
    expect((await openQuestion(ctx, await task()))?.more).toMatchObject({ request: "How often?" })
    const answered = await post(`/api/tasks/${taskId}/question/answer`, { id: "q1", choice: 1 })
    expect(answered).toMatchObject({
      ok: true,
      answered: { id: "q1", choice: "Yes, store them in Postgres", via: "app" },
    })
    expect(await openQuestion(ctx, await task())).toBeNull()
  })

  test("takes Not sure as the recommendation", async () => {
    await askQuestion(ctx, await task(), Q("q2"))
    const unsure = await post(`/api/tasks/${taskId}/question/answer`, { id: "q2", unsure: true })
    expect(unsure).toMatchObject({
      ok: true,
      answered: { choice: "No, keep them in memory", kind: "unsure" },
    })
  })
})

describe("POST …/question/cancel", () => {
  test("is refused with nothing looked into, and cancels Tell me more", async () => {
    await askQuestion(ctx, await task(), Q("q3"))
    expect((await post(`/api/tasks/${taskId}/question/cancel`, {})).ok).toBe(false)
    await post(`/api/tasks/${taskId}/question/answer`, { id: "q3", more: { request: "" } })
    expect((await post(`/api/tasks/${taskId}/question/cancel`, {})).ok).toBe(true)
    expect((await openQuestion(ctx, await task()))?.more?.cancelled).toBeNumber()
  })
})

describe("retained Home questions", () => {
  test("a legacy singleton is listed and answered through its project's route without creating Home intake", async () => {
    await seedLegacyHomeBatch(repo, {
      id: "retained-home-batch",
      questions: [
        {
          id: "retained-setting",
          question: "Keep the old setting?",
          choices: ["Yes", "No"],
          points: [],
        },
      ],
    })
    const found = await resolveRepo(ctx)
    if (!found.ok) throw new Error("fixture repository missing")
    expect(
      (
        await showQuestion(
          ctx,
          { runtimeDir: homeQuestionDir(projectRuntimeDir(ctx, found.data.id)) },
          { id: "intake-1", question: "Is this a task?", choices: ["Yes", "No"] },
        )
      ).ok,
    ).toBe(true)
    const get = async () =>
      (
        (await (
          await handle(
            new Request(`${BASE}/api/home-questions`, {
              headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
            }),
          )
        ).json()) as { questions: { project: { id: string }; question: { id: string } | null }[] }
      ).questions
    let listed = await get()
    for (let i = 0; i < 100 && listed[0]?.question?.id !== "intake-1"; i++) {
      await Bun.sleep(50)
      listed = await get()
    }
    const project = listed[0]?.project.id ?? ""
    expect(listed[0]?.question?.id).toBe("intake-1")
    const wrong = await post(`/api/projects/${project}/question/answer`, { id: "x", choice: 0 })
    expect(wrong.ok).toBe(false)
    const answered = await post(`/api/projects/${project}/question/answer`, {
      id: "intake-1",
      choice: 0,
    })
    expect(answered.ok).toBe(true)
    const polled = await repo.run(["question", "poll", "--home"])
    expect(polled.json).toMatchObject({
      ok: true,
      answered_meanwhile: [{ id: "intake-1", choice: "Yes" }],
    })
    // The task's own card never shows it.
    expect((await openQuestion(ctx, await task()))?.id).not.toBe("intake-1")
  })
})

describe("POST …/question/change", () => {
  test("records a correction, refused for a question with no answer or a body with no number", async () => {
    const changed = await post(`/api/tasks/${taskId}/question/change`, { number: 1, choice: 0 })
    expect(changed).toMatchObject({ ok: true, answered: { choice: "No, keep them in memory" } })
    expect((await post(`/api/tasks/${taskId}/question/change`, { number: 99, text: "x" })).ok).toBe(
      false,
    )
    expect((await post(`/api/tasks/${taskId}/question/change`, { choice: 0 })).ok).toBe(false)
  })

  test("the task's detail carries the question, the answers and the last heartbeat", async () => {
    const response = await handle(
      new Request(`${BASE}/api/tasks/${taskId}`, {
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
    const detail = ((await response.json()) as { task: Record<string, unknown> }).task
    expect((detail.question as { id: string }).id).toBe("q3")
    expect((detail.answeredQuestions as unknown[]).length).toBe(2)
    expect("questionWait" in detail).toBe(true)
  })

  test("a several-answer question takes the whole set of picks, and refuses a malformed one", async () => {
    await showQuestion(ctx, await task(), {
      ...Q("multi-change"),
      choices: ["A", "B", "C"],
      multi: true,
    })
    const answered = await post(`/api/tasks/${taskId}/question/answer`, {
      id: "multi-change",
      choices: [0, 1],
    })
    const number = (answered.answered as { number: number }).number
    const url = `/api/tasks/${taskId}/question/change`
    expect(await post(url, { number, choices: [2, 0] })).toMatchObject({
      ok: true,
      answered: { choice: "A + C", picked: [0, 2], pickedLabels: ["A", "C"] },
    })
    expect((await post(url, { number, choices: "A" })).ok).toBe(false)
    expect((await post(url, { number, choices: [0, "x"] })).ok).toBe(false)
    expect((await post(url, { number, choices: [] })).ok).toBe(false)
    // The files sent with a change are all the answer carries from then on.
    const form = new FormData()
    form.set("answer", JSON.stringify({ number, choices: [0, 2] }))
    form.append("file", new File(["bill"], "bill.txt", { type: "text/plain" }))
    const response = await handle(
      new Request(`${BASE}${url}`, {
        method: "POST",
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
        body: form,
      }),
    )
    expect(await response.json()).toMatchObject({
      ok: true,
      answered: { choice: "A + C", files: [{ name: "bill.txt" }] },
    })
    const without = await post(url, { number, choices: [0, 2] })
    expect((without.answered as { files?: unknown }).files).toBeUndefined()
  })
})

test("a multi Not sure answer carries every recommended label through the real route", async () => {
  await showQuestion(ctx, await task(), {
    ...Q("multi-rec"),
    choices: ["A", "B", "C", "D"],
    multi: true,
    recommended: [0, 1, 2, 3],
  })
  const unsure = await post(`/api/tasks/${taskId}/question/answer`, {
    id: "multi-rec",
    unsure: true,
  })
  expect(unsure).toMatchObject({
    ok: true,
    answered: {
      choice: "A + B + C + D",
      kind: "unsure",
      picked: [0, 1, 2, 3],
      pickedLabels: ["A", "B", "C", "D"],
    },
  })
})
