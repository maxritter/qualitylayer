// What the running build raises, as TaskDetail.items: nothing. The choices it made on its own are
// plain lines of the build log, and the states a comment on the running build goes through are
// sent, picked up and answered.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import type { Comment } from "../../src/core/gate/comments.ts"
import type { Item } from "../../src/core/items.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { admitted } from "../helpers/admission.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41997
const BASE = `http://127.0.0.1:${PORT}`

type Detail = {
  id: string
  slug: string
  stage: string
  action: string | null
  items: Item[]
  openItems: number
  gate: { kind?: string; decision: string; id?: string; target: string } | null
  comments: Comment[]
  timeline: { checkpoints: { state: string }[] } | null
}

type World = {
  repo: TmpRepo
  ctx: Ctx
  id: string
  folder: string
  call: (path: string, init?: RequestInit) => Promise<Response>
}

async function world(): Promise<World> {
  const repo = await tmpRepo()
  // The build is started (`build start`) and its cards are written: the build log exists.
  const trace = await runAgent(repo, "add a --version flag to the cli", {
    build: true,
    stopAt: "implement",
  })
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(`${BASE}${path}`, {
        ...init,
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
  const listed = (await (await call("/api/tasks")).json()) as { tasks: { id: string }[] }
  return {
    repo,
    ctx,
    call,
    id: encodeURIComponent(listed.tasks[0]?.id ?? ""),
    folder: taskFolder(repo.repo, trace.taskSlug),
  }
}

const detail = async (w: World): Promise<Detail> =>
  ((await (await w.call(`/api/tasks/${w.id}`)).json()) as { task: Detail }).task

const answer = (w: World, body: Record<string, unknown>) =>
  w.call(`/api/tasks/${w.id}/items/answer`, { method: "POST", body: JSON.stringify(body) })

beforeAll(async () => {
  await ensureBuilt()
}, 120_000)

describe("the choices the build made on its own", () => {
  let w: World
  beforeAll(async () => {
    w = await world()
    const log = join(w.folder, "agents", "02-implement.md")
    let text = await Bun.file(log).text()
    text = appendToSection(text, "Notes", "- T1 (tactical): removed the app prop of the page")
    text = appendToSection(text, "Notes", "- T2 (tactical): printed through the existing writer")
    text = appendToSection(text, "Notes", "- T2 (agreed): the user wanted the commit printed too")
    await Bun.write(log, text)
  }, 180_000)
  afterAll(() => w?.repo.cleanup())

  test("the agent's decisions raise no item: the task and the Implement tab ask for nothing", async () => {
    const task = await detail(w)
    expect(task.items.filter((i) => i.step === "implement")).toEqual([])
    // "Nothing needs you": the build goes on, so a task whose only lines are decisions counts 0.
    expect(task.openItems).toBe(0)
  })

  test("the decisions are the build log's lines, and nothing answers one as an item", async () => {
    const refused = await answer(w, { item: "implement:deviation:abc", kind: "fine" })
    expect(refused.status).toBeGreaterThanOrEqual(400)
  })

  test("a comment on a running slice states sent, then picked up, then answered", async () => {
    const posted = await w.call(`/api/tasks/${w.id}/comments/build`, {
      method: "POST",
      body: JSON.stringify({ kind: "slice", id: "1", remark: "keep the old test file name" }),
    })
    expect(posted.status).toBe(200)
    const state = async () => {
      const found = (await detail(w)).comments.find(
        (c) => c.remark === "keep the old test file name",
      )
      return found
    }
    expect((await state())?.delivered).not.toBe(true)
    await w.repo.run(["progress", "writing the failing test", "--for", "T1"])
    const taken = await w.repo.run(["comments", "take"])
    const comment = (taken.json.comments as Comment[]).find(
      (c) => c.remark === "keep the old test file name",
    )
    expect(comment).toMatchObject({ pickedAfter: "T1" })
    expect(typeof comment?.pickedAt).toBe("number")
    await w.repo.run(["comments", "resolve", comment?.id ?? "", "--answer", "kept the file name"])
    expect(await state()).toMatchObject({ delivered: true, answer: "kept the file name" })
  })

  test("an answered Plan passage comment posted during the build does not reopen Plan decisions", async () => {
    const plan = (await detail(w)).gate?.target
    if (plan === undefined) throw new Error("The approved Plan gate must be retained")
    const remark = "Keep the disconnect test after stored state is reloaded"
    const posted = await w.call(`/api/tasks/${w.id}/interaction/docs/thread`, {
      method: "POST",
      body: JSON.stringify({ doc: plan, quote: "The version flag", remark }),
    })
    expect(posted.status).toBe(200)
    const taken = await w.repo.run(["comments", "take"])
    const comment = (taken.json.comments as Comment[]).find((c) => c.remark === remark)
    if (comment === undefined) throw new Error("The agent must receive the passage comment")
    await w.repo.run(["comments", "resolve", comment.id, "--answer", "Added the stored-state test"])
    const task = await detail(w)
    expect(task.comments.find((c) => c.id === comment.id)).toMatchObject({
      delivered: true,
      answer: "Added the stored-state test",
    })
    expect(task.items.find((i) => i.id === `plan:note:${comment.id}`)).toBeUndefined()
    expect(task.openItems).toBe(0)
  })
})
