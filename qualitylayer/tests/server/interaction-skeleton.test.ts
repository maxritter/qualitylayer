import { afterAll, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { realCtx } from "../../src/ctx.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const base = "http://127.0.0.1:41979"
const token = "interaction-skeleton-test-token"
let repo: TmpRepo
let handle: ReturnType<typeof signedIn>
let id: string

function request(path: string, method = "GET", authenticated = true) {
  return handle(
    new Request(`${base}${path}`, {
      method,
      headers: {
        host: "127.0.0.1:41979",
        origin: base,
        ...(authenticated ? { "x-qualitylayer-token": token } : {}),
      },
    }),
  )
}

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  expect((await repo.run(["task", "start", "show a shared interaction frame"])).json.ok).toBe(true)
  handle = signedIn(
    createHandler(
      admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })),
      { port: 41979, token },
      new Hub(),
    ),
    token,
  )
  const list = await request("/api/tasks")
  id = ((await list.json()) as { tasks: { id: string }[] }).tasks[0]?.id ?? ""
  expect(id).not.toBe("")
})

afterAll(() => repo?.cleanup())

test("the skeleton projects real task data and declares unfinished capabilities", async () => {
  const response = await request(`/api/tasks/${encodeURIComponent(id)}/interaction`)
  expect(response.status).toBe(200)
  const data = (await response.json()) as {
    interaction: {
      version: number
      taskId: string
      turn: { questions: unknown[] }
      capabilities: { batches: boolean }
    }
  }
  expect(data.interaction.version).toBe(1)
  expect(data.interaction.taskId).toBe(id)
  expect(data.interaction.turn.questions).toEqual([])
  expect(data.interaction.capabilities.batches).toBe(true)
})

test("turn mutations validate input, and authentication still applies", async () => {
  const path = `/api/tasks/${encodeURIComponent(id)}/interaction/turn/batch`
  expect((await request(path, "POST", false)).status).toBe(401)
  const response = await request(path, "POST")
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({
    ok: false,
    error: { code: "bad_args" },
  })
})

test("the accepted unused Grok App route is gone", async () => {
  expect((await request("/api/team/asks/unused/grok", "POST")).status).toBe(404)
})
