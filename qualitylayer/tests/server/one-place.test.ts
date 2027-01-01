// One place asks (Max, 28 December 2026): the App, or the agent's own window. While an agent asks, the App
// takes neither an answer nor an approval, whichever page or panel sends it; once that agent is gone, it does.

import { afterEach, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { answeredQuestions, openQuestion, showQuestion } from "../../src/core/task/question.ts"
import { askBatch } from "../../src/core/task/question-batch.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { herdrView } from "../../src/server/herdr-view.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const BASE = "http://127.0.0.1:41979"
const TOKEN = "one-place-test"
let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())

async function world(answers: "app" | "terminal", approvals = answers) {
  repo = await tmpRepo()
  const made = await repo.run(["task", "start", "Export the invoices"])
  const slug = String(made.json.task)
  expect(
    (await repo.run(["task", "set", `answers=${answers}`, `approvals=${approvals}`])).json.ok,
  ).toBe(true)
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const found = await resolveRepo(ctx)
  const task = found.ok ? await loadTask(ctx, found.data, slug) : null
  if (task === null || !found.ok) throw new Error("no task")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: 41979, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const post = async (path: string, body: unknown) => {
    const response = await handle(
      new Request(`${BASE}/api/tasks/${encodeURIComponent(`${found.data.id}~${slug}`)}/${path}`, {
        method: "POST",
        headers: { host: "127.0.0.1:41979", origin: BASE, "x-qualitylayer-token": TOKEN },
        body: JSON.stringify(body),
      }),
    )
    return (await response.json()) as { ok: boolean; error?: { code: string; message: string } }
  }
  return { ctx, task, post }
}

const CSV = { label: "CSV", facts: ["Opens in a spreadsheet", "Loses nested lines"] }
const Q = { question: "Which format?", choices: [CSV, "JSON"], recommended: 0 }
const APPROVE = { decision: "approved" }

test("the panel beside the agent's terminal does not ask a second time either", async () => {
  for (const answers of ["terminal", "app"] as const) {
    const { ctx, task } = await world(answers)
    expect((await showQuestion(ctx, task, { id: "one", ...Q }, { agent: "codex" })).ok).toBe(true)
    const view = await herdrView(ctx, null, `${task.repoId}~${task.slug}`)
    if (!view.ok || view.data.kind !== "task") throw new Error("no task view")
    expect(view.data.turn).toBe(answers === "app" ? "question" : "agents")
    expect(view.data.question?.question).toBe(answers === "app" ? Q.question : undefined)
    // The reasons a choice carries stand under it.
    if (answers === "app")
      expect(view.data.question?.choices).toEqual([
        { label: "CSV", detail: "Opens in a spreadsheet. Loses nested lines." },
        { label: "JSON", detail: null },
      ])
    repo.cleanup()
  }
})

test("a question the agent asks is not answered in the App, alone or in a batch", async () => {
  const { ctx, task, post } = await world("terminal")
  expect((await showQuestion(ctx, task, { id: "one", ...Q }, { agent: "codex" })).ok).toBe(true)
  const alone = await post("question/answer", { id: "one", choice: 1 })
  expect(alone).toMatchObject({ ok: false, error: { code: "held" } })
  expect(alone.error?.message).toContain("Answer questions in")
  expect((await openQuestion(ctx, task))?.id).toBe("one")

  const batch = await askBatch(
    ctx,
    task,
    { id: "b", title: "Two", questions: [{ id: "two", ...Q, points: [] }] },
    { agent: "codex" },
  )
  expect(batch.ok).toBe(true)
  const inBatch = await post("interaction/turn/answer", { batch: "b", id: "two", choice: 1 })
  expect(inBatch).toMatchObject({ ok: false, error: { code: "held" } })
  expect(await answeredQuestions(ctx, task)).toEqual([])

  // Moving the questions moves them at once, and leaves the approvals where they were.
  expect((await repo.run(["task", "set", "answers=app"])).json.ok).toBe(true)
  expect(await post("question/answer", { id: "one", choice: 1 })).toMatchObject({ ok: true })
  expect(await post("gate", APPROVE)).toMatchObject({ ok: false })
})

test("the App answers its own questions, and approvals follow their own side", async () => {
  const { ctx, task, post } = await world("app", "terminal")
  expect((await showQuestion(ctx, task, { id: "one", ...Q }, { agent: "codex" })).ok).toBe(true)
  expect(await post("question/answer", { id: "one", choice: 1 })).toMatchObject({ ok: true })
  const approval = await post("gate", APPROVE)
  expect(approval).toMatchObject({ ok: false, error: { code: "held" } })
  expect(approval.error?.message).toContain("Approve in")
  // Asked in the App, the same approval gets as far as the gate, which nobody has opened yet.
  repo.cleanup()
  const app = await world("app")
  expect((await app.post("gate", APPROVE)).error?.code).not.toBe("held")
})

test("once the agent's session has ended, the App takes the answer", async () => {
  const { ctx, task, post } = await world("terminal")
  expect((await showQuestion(ctx, task, { id: "one", ...Q }, { agent: "codex" })).ok).toBe(true)
  const answer = { id: "one", choice: 1 }
  const session = join(task.runtimeDir, "live", "codex-gone")
  await ctx.fs.mkdir(session)
  /** The session's latest hook. */
  const heard = (event: string, end?: string) =>
    ctx.fs.writeFile(
      join(session, "hook.json"),
      JSON.stringify({ agent: "codex", event, at: ctx.clock.now() + 60_000, words: "", end }),
    )
  // The person pressed Escape in the agent: its window is still there, and so is the question.
  await heard("Stop", "interrupted")
  expect(await post("question/answer", answer)).toMatchObject({ error: { code: "held" } })
  await heard("SessionEnd", "session-end")
  expect(await post("question/answer", answer)).toMatchObject({ ok: true })
})
