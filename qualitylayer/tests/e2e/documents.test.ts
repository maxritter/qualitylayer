// One task, one path through the App's own API. The scripted agent brings a new task to the Plan gate
// with an unconfirmed assumption in the Plan; the test then does what the App does with
// that task: lists its files and the assumption, opens a file with the system opener, comments on the
// agent's version and sends the Plan back. The agent hears the comment, answers it in its thread, and
// the answer shows in the App. Only the opener is faked: a recorder takes its place, so no test
// starts a real program. It fails if any layer still uses a fixed name or refuses the agent's file,
// even when every unit test passes.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { realpath } from "node:fs/promises"
import { join } from "node:path"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import type { Opener } from "../../src/server/open-file.ts"
import { admitted } from "../helpers/admission.ts"
import { runAgent, SCRIPTED_PLAN, taskFolder } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`
const PROBLEM = "add a --version flag to the cli"
const ASSUMPTION = "The weekly backup goes to R2"
const REMARK = "Is R2 the right place for the backup?"
const ANSWER = "Kept R2: the plan names it only for the weekly job"

let repo: TmpRepo
let ctx: Ctx
let handle: (request: Request) => Promise<Response>

/** Every argv the opener was asked to run. */
const calls: string[][] = []
const opener: Opener = {
  platform: "darwin",
  run: async (argv) => {
    calls.push(argv)
    return 0
  },
}

/** What the App reads of a task here: its files, the Plan's lists and the comments with their answers. */
type Detail = {
  files: { name: string; path: string; exists: boolean }[]
  parts: { plan?: { assumptions: { text: string; task: string | null; unconfirmed?: boolean }[] } }
  comments: { doc: string; remark: string; answer?: string }[]
}

type Body = { ok?: boolean; error?: { code: string }; task?: Detail; tasks?: Row[] }

/** One call as the App makes it: the launch token, a loopback Host and its own origin. */
async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await handle(
    new Request(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: {
        host: `127.0.0.1:${PORT}`,
        origin: BASE,
        "x-qualitylayer-token": TOKEN,
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
  )
  const text = await response.text()
  return { status: response.status, json: JSON.parse(text) as Body }
}

/** The task as the App reads it. */
async function detailOf(id: string): Promise<Detail> {
  const { task } = (await call(`/api/tasks/${id}`)).json
  if (task === undefined) throw new Error("the App got no task")
  return task
}

type Row = { id: string; slug: string; action: string | null }

/** Poll until the task is waiting for a review: the gate is open and nobody has decided. */
async function untilReview(): Promise<Row> {
  for (let i = 0; i < 100; i++) {
    const tasks = (await call("/api/tasks")).json.tasks ?? []
    const waiting = tasks.find((t) => t.action === "review")
    if (waiting !== undefined) return waiting
    await Bun.sleep(50)
  }
  throw new Error("no task reached a review gate")
}

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), { opener }),
    TOKEN,
  )
}, 120_000)

afterAll(() => repo?.cleanup())

test("a task: its files, an unconfirmed assumption, Open, a comment on the agent's version that reaches the agent, and the agent's answer in the App", async () => {
  let id = ""
  let slug = ""
  let planPath = ""

  const trace = await runAgent(repo, PROBLEM, {
    // Assumptions are the Plan's last section, where its section order puts them.
    plan: `${SCRIPTED_PLAN}\n## Assumptions\n\n- ${ASSUMPTION} (unconfirmed)\n`,
    gate: (target, nth) => (target === "01-plan.md" && nth === 0 ? "external" : "approve"),
    // The agent answers the person's comment before it asks for the approval again.
    commentAnswer: ANSWER,
    onExternalGate: async () => {
      const row = await untilReview()
      id = encodeURIComponent(row.id)
      slug = row.slug
      const dir = taskFolder(repo.repo, slug)
      planPath = await realpath(join(dir, "01-plan.md"))

      // The task lists its files with their paths, and the assumption the person did not know.
      const detail = await detailOf(id)
      for (const name of ["01-plan.md"]) {
        const file = detail.files.find((f) => f.name === name)
        expect(file?.exists).toBe(true)
        expect(file?.path).toEndWith(`/docs/plans/${slug}/${name}`)
      }
      expect(detail.parts.plan?.assumptions).toContainEqual({
        text: ASSUMPTION,
        task: null,
        unconfirmed: true,
      })

      // Open starts the system opener on a file of the folder, and refuses one outside it.
      expect(
        await call(`/api/tasks/${id}/open`, {
          method: "POST",
          body: { file: "01-plan.md", how: "open" },
        }),
      ).toMatchObject({
        status: 200,
        json: { ok: true },
      })
      expect(calls).toEqual([["/usr/bin/open", "-t", planPath]])
      const outside = await call(`/api/tasks/${id}/open`, {
        method: "POST",
        body: { file: "../x", how: "open" },
      })
      expect(outside.status).toBe(400)
      expect(outside.json.error?.code).toBe("bad_args")
      expect(calls).toHaveLength(1)

      // A comment on the agent's version, then Request changes.
      const put = await call(`/api/tasks/${id}/comments`, {
        method: "PUT",
        body: {
          doc: "01-plan.md",
          comments: [{ quote: ASSUMPTION, remark: REMARK }],
        },
      })
      expect(put.status).toBe(200)
      const decided = await call(`/api/tasks/${id}/gate`, {
        method: "POST",
        body: { decision: "changes" },
      })
      expect(decided.status).toBe(200)
    },
  })

  // `comments take` handed the comment to the agent, with the file it is on.
  const taken = trace.steps.find((s) => s.command[0] === "comments" && s.command[1] === "take")
  const heard = taken?.result.json.comments as { doc: string; quote: string; remark: string }[]
  expect(heard).toHaveLength(1)
  expect(heard[0]).toMatchObject({ doc: "01-plan.md", quote: ASSUMPTION, remark: REMARK })

  // The agent resolved it with an answer, and the App shows that answer in the comment's thread.
  const resolved = trace.steps.find(
    (s) => s.command[0] === "comments" && s.command[1] === "resolve",
  )
  expect(resolved?.result.json.ok).toBe(true)
  const mine = (await detailOf(id)).comments.find((c) => c.remark === REMARK)
  expect(mine).toMatchObject({ doc: "01-plan.md", answer: ANSWER })
  expect(trace.phases).toContain("stop:implement")
})
