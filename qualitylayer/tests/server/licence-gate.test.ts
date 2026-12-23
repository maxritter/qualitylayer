// The App without a licence: every page can be read, factories and settings stay in use, a running
// agent can be stopped, and nothing starts, neither by a request nor by itself.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { RunRecord, StartRequest } from "../../src/core/run/contracts.ts"
import { listRuns } from "../../src/core/run/registry.ts"
import type { WakeDeps } from "../../src/core/ship/pr-wake.ts"
import { type Ctx, err, ok, realCtx } from "../../src/ctx.ts"
import { watchBoards } from "../../src/server/board-watch.ts"
import { requestNeedsLicence } from "../../src/server/licence-gate.ts"
import { limitResume } from "../../src/server/limit-resume.ts"
import { wakeDeps } from "../../src/server/pull-request-wake.ts"
import { prepareRunResume } from "../../src/server/runs-resume.ts"
import { startAgentRun } from "../../src/server/runs-start.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Hub } from "../../src/server/watch.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`

let root: string
let ctx: Ctx
let licensed = false
let asked = 0
let handler: ReturnType<typeof createHandler>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ql-licence-gate-"))
  licensed = false
  asked = 0
  ctx = realCtx({
    env: {
      HOME: root,
      USERPROFILE: root,
      QUALITYLAYER_HOME: join(root, ".qualitylayer"),
      QUALITYLAYER_NO_BROWSER: "1",
      PATH: process.env.PATH,
    },
    cwd: root,
  })
  ctx.admission = {
    check: async () => {
      asked++
      return licensed
        ? ok(null)
        : err({
            code: "licence_required",
            message: "Your updates ended.",
            url: "https://qualitylayer.dev/billing?add=updates",
            reason: "updates_ended",
            until: 5,
            coveredVersion: "16.2.0",
          })
    },
    invalidate: () => {},
  }
  handler = createHandler(ctx, { port: PORT, token: TOKEN }, new Hub())
})
afterEach(async () => {
  await handler.close()
  rmSync(root, { recursive: true, force: true })
})

const call = (method: string, path: string, headers: Record<string, string> = {}) =>
  handler(
    new Request(`${BASE}${path}`, {
      method,
      headers: {
        host: `127.0.0.1:${PORT}`,
        origin: BASE,
        "x-qualitylayer-token": TOKEN,
        ...headers,
      },
      ...(method === "GET" ? {} : { body: "{}" }),
    }),
  )

describe("without a licence", () => {
  test("a refusal carries the reason and the way back, whatever the page wants to show", async () => {
    const response = await call("POST", "/api/tasks")
    expect(response.status).toBe(402)
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        code: "licence_required",
        message: "Your updates ended.",
        url: "https://qualitylayer.dev/billing?add=updates",
        reason: "updates_ended",
        until: 5,
        coveredVersion: "16.2.0",
      },
      upgrade_url: "https://qualitylayer.dev/billing?add=updates",
    })
  })

  test("no read ever asks about the licence", async () => {
    for (const path of [
      "/api/tasks",
      "/api/projects",
      "/api/boards",
      "/api/artifacts",
      "/api/config",
      "/api/usage",
      "/api/factories",
      "/api/components",
      "/api/machines",
      "/api/automations",
      "/api/home-questions",
      "/api/tasks/none/anything",
    ])
      expect([path, (await call("GET", path)).status]).not.toEqual([path, 402])
    expect(asked).toBe(0)
  })

  test("settings, factories, exports and stopping stay open; starting and deciding do not", () => {
    const open = [
      ["PUT", "/api/config"],
      ["PUT", "/api/instructions"],
      ["POST", "/api/export"],
      ["POST", "/api/interaction/shell/notifications/clear"],
      ["POST", "/api/factories/validate"],
      ["POST", "/api/factories/commit"],
      ["POST", "/api/components/preview"],
      ["DELETE", "/api/machines/mac"],
      ["POST", "/api/projects/folders"],
      ["POST", "/api/projects/p/artifacts/page.html/open"],
      ["POST", "/api/tasks/t/open"],
      ["POST", "/api/agent-runs/abc/control"],
      ["POST", "/api/schedules/cancel"],
    ]
    const work = [
      ["POST", "/api/tasks"],
      ["POST", "/api/tasks/t/gate"],
      ["POST", "/api/tasks/t/question/answer"],
      ["PUT", "/api/tasks/t/comments"],
      ["POST", "/api/tasks/t/start"],
      ["POST", "/api/tasks/t/push"],
      ["POST", "/api/agent-runs"],
      ["POST", "/api/agent-history/resume"],
      ["POST", "/api/projects/p/board"],
      ["POST", "/api/projects/p/board/ask"],
      ["POST", "/api/projects/p/artifacts/page.html/workspace"],
      ["POST", "/api/schedules"],
      ["POST", "/api/schedules/start-now"],
      ["POST", "/api/board/remote-dispatch"],
      ["POST", "/api/a-route-nobody-decided-about"],
    ]
    const needs = ([method, path]: string[]) => requestNeedsLicence(method ?? "", path ?? "")
    expect(open.filter(needs)).toEqual([])
    expect(work.filter((row) => !needs(row))).toEqual([])
  })

  test("nothing starts or resumes an agent, and nothing is left behind", async () => {
    const guard = { port: PORT, token: TOKEN }
    const request = {
      agent: "claude-code",
      cwd: root,
      purpose: { kind: "new-task", request: "x" },
      idempotencyKey: "scheduled:x",
    } as unknown as StartRequest
    await expect(startAgentRun(ctx, guard, request, { session: null })).rejects.toThrow(
      "Your updates ended.",
    )
    const run = { id: "r", agent: "claude-code" } as Parameters<typeof prepareRunResume>[1]
    const input = {} as Parameters<typeof prepareRunResume>[2]
    await expect(prepareRunResume(ctx, run, input)).rejects.toThrow("Your updates ended.")
    expect(listRuns(ctx.home)).toEqual([])
  })
})

test("nothing wakes a session that is up either: no pull request, no limit that was reset", async () => {
  const run = { id: "r", generation: 1 } as RunRecord
  const limits = limitResume(ctx, () => {}) as unknown as { deps: Pick<WakeDeps, "send"> }
  const wakes = wakeDeps(ctx, async () => run)
  for (const send of [wakes.send, limits.deps.send])
    await expect(send(run, "Go on")).rejects.toThrow("Your updates ended.")
})

describe("a board", () => {
  test("keeps its started card waiting without a licence, and goes on once there is one", async () => {
    const repo = await tmpRepo()
    const launched: string[] = []
    let entitled = false
    let stop = () => {}
    try {
      expect((await repo.run(["board", "create", "--title", "Add a flag"])).code).toBe(0)
      expect((await repo.run(["board", "start", "B-1"])).code).toBe(0)
      const card = async () =>
        ((await repo.run(["board", "show", "B-1"])).stdout.match(/"state": ?"(\w+)"/) ?? [])[1]
      const board = realCtx({ env: repo.env, cwd: repo.repo })
      let checks = 0
      board.admission = {
        check: async () => {
          checks++
          return entitled ? ok(null) : err({ code: "licence_required", message: "", url: "" })
        },
        invalidate: () => {},
      }
      const hub = new Hub()
      stop = watchBoards(board, hub, async (request) => {
        launched.push(request.agent)
        throw new Error("no agent in this test")
      })
      const until = async (done: () => boolean) => {
        for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(25)
        expect(done()).toBe(true)
      }
      await until(() => checks > 0)
      expect(launched).toEqual([])
      expect(await card()).toBe("scheduled")
      entitled = true
      hub.publish({ type: "licence-changed" })
      await until(() => launched.length > 0)
    } finally {
      stop()
      repo.cleanup()
    }
  }, 60_000)
})

describe("the licence routes", () => {
  test("another website can neither activate a key nor ask for a check", async () => {
    for (const path of ["/api/setup/licence", "/api/licence/refresh"]) {
      const foreign = await call("POST", path, { origin: "https://evil.example" })
      expect([path, foreign.status]).toEqual([path, 403])
      const stranger = await call("POST", path, { "x-qualitylayer-token": "" })
      expect([path, [401, 403].includes(stranger.status)]).toEqual([path, true])
    }
  })
})
