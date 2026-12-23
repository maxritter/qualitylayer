// `qualitylayer sessions` against a real agent host: the server's own route for the command line
// takes its key alone, holds each request to one generation, never lets a session act on itself, and
// types the person's words once, when the session's turn has ended.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import {
  createRun,
  readHost,
  readRun,
  startHost,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { wordsId } from "../../src/core/run/session-words.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import type { createHandler } from "../../src/server/serve.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { admitted } from "../helpers/admission.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { recordingAgent, stopWakeSession, typedText, until } from "../helpers/wakeSession.ts"
import { budget } from "../helpers/windowsBudget.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41997
const BASE = `http://127.0.0.1:${PORT}`

let repo: TmpRepo
let ctx: Ctx
let typed: string
let handler: ReturnType<typeof createHandler>
let sessions: Sessions
const started: string[] = []

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  ctx = admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) }))
  typed = join(repo.root, "typed.txt")
  sessions = new Sessions(ctx)
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  handler = createHandler(ctx, { port: PORT, token: TOKEN, sessions }, new Hub())
}, budget(240_000))

afterAll(async () => {
  await handler?.close()
  for (const id of started) await stopWakeSession(ctx, id)
  repo?.cleanup()
}, budget(60_000))

/** A session that is up; `idle` once it has ended a turn. */
async function startSession(name: string): Promise<RunRecord> {
  const made = createRun(ctx.home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: name,
  })
  started.push(made.id)
  writeLaunch(ctx.home, made.id, {
    argv: [recordingAgent(repo.root, typed)],
    cwd: repo.repo,
    env: repo.env,
    cols: 40,
    rows: 10,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  await startHost(ctx.home, made.id, [BINARY, "agent-host", "--run", made.id])
  await until(() => readRun(ctx.home, made.id)?.status === "running")
  updateRun(ctx.home, made.id, made.generation, { nativeSession: `native-${name}` })
  return turn(made.id, "Stop")
}

/** The session's own hook reports that a turn began or ended. */
function turn(id: string, event: "Stop" | "UserPromptSubmit"): RunRecord {
  const run = readRun(ctx.home, id)
  const caller = readHost(ctx.home, id)?.lead
  if (!run || !caller) throw new Error("no owned lead")
  const sequence = (run.eventSequence ?? 0) + 1
  return updateRun(ctx.home, id, run.generation, {
    eventSequence: sequence,
    lastPrompt: {
      generation: run.generation,
      sequence: event === "Stop" ? sequence - 1 : sequence,
    },
    runEvents: [
      ...(run.runEvents ?? []),
      {
        generation: run.generation,
        sequence,
        at: new Date().toISOString(),
        nativeSession: run.nativeSession ?? "",
        event,
        caller,
        lead: true,
        accepted: true,
      },
    ],
  })
}

const call = async (
  action: string,
  body: object,
  headers: Record<string, string> = { "x-qualitylayer-token": TOKEN },
) => {
  const response = await handler(
    new Request(`${BASE}/api/agent-sessions/command/${action}`, {
      method: "POST",
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, ...headers },
      body: JSON.stringify(body),
    }),
  )
  const text = await response.text()
  return { status: response.status, text }
}
const words = (run: RunRecord, said: string, at = 1) => ({
  run: run.id,
  generation: run.generation,
  by: { session: "the-chat", run: null },
  words: said,
  id: wordsId("the-chat", at, said),
})
const times = (said: string) => typedText(typed).split(said).length - 1

test(
  "the person's words reach an idle session once, however often they are sent",
  async () => {
    const run = await startSession("idle")
    const first = await call("send", words(run, "Use tabs, not spaces."))
    expect(first).toMatchObject({ status: 200, text: expect.stringContaining('"delivered"') })
    await until(() => times("Use tabs, not spaces.") === 1)
    // Nothing was added to them: one paste, then Enter.
    expect(typedText(typed)).toContain("\x1b[200~Use tabs, not spaces.\x1b[201~")
    turn(run.id, "Stop")
    expect((await call("send", words(run, "Use tabs, not spaces."))).text).toContain('"delivered"')
    expect(times("Use tabs, not spaces.")).toBe(1)
  },
  budget(90_000),
)

test(
  "a busy session gets them when its turn ends, one message each turn",
  async () => {
    const run = await startSession("busy")
    turn(run.id, "UserPromptSubmit")
    for (const said of ["First: rename it", "Second: run the tests"])
      expect((await call("send", words(run, said))).text).toContain('"queued"')
    await handler.runs.processTurnBoundary(join(ctx.home, "runs", run.id, "run.json"))
    expect(times("First: rename it")).toBe(0)
    // A model change would restart the session under the words that wait for it.
    const set = { run: run.id, generation: run.generation, model: "gpt-6.1-sol" }
    expect((await call("set", set)).text).toContain("still wait for this session")

    turn(run.id, "Stop")
    await handler.runs.processTurnBoundary(join(ctx.home, "runs", run.id, "run.json"))
    await until(() => times("First: rename it") === 1)
    expect(times("Second: run the tests")).toBe(0)
    turn(run.id, "Stop")
    await handler.runs.processTurnBoundary(join(ctx.home, "runs", run.id, "run.json"))
    await until(() => times("Second: run the tests") === 1)
  },
  budget(90_000),
)

test(
  "only the key opens the route; a stale generation, the asking session and anything unlisted are refused",
  async () => {
    const run = await startSession("guarded")
    const ask = words(run, "Stop there please")
    const paired = `${sessionCookieName(TOKEN)}=${await sessions.start(true)}`
    expect((await call("send", ask, {})).status).toBe(401)
    expect((await call("send", ask, { cookie: paired })).status).toBe(403)

    const refused: [action: string, body: object, why: string][] = [
      ["send", { ...ask, generation: run.generation + 1 }, "started again since"],
      ["stop", { run: run.id, generation: 0 }, "started again since"],
      ["stop", { run: run.id }, "started again since"],
      [
        "send",
        { ...ask, by: { session: "x", run: run.id } },
        "cannot stop, resume or write to itself",
      ],
      ["send", { ...ask, by: { session: run.nativeSession, run: null } }, "to itself"],
      [
        "stop",
        { run: run.id, generation: run.generation, by: { session: "x", run: run.id } },
        "to itself",
      ],
      ["send", { ...ask, force: true }, "Unknown session command"],
      [
        "set",
        { run: run.id, generation: run.generation, perm: "bypass" },
        "Unknown session command",
      ],
      ["take-control", { run: run.id, generation: run.generation }, "Unknown session command"],
      ["send", { ...ask, words: "/clear" }, "a command to the agent"],
      ["send", { ...ask, words: "ok\u001b[201~\u0003" }, "control character"],
      ["send", { ...ask, id: "x" }, "Name the person's words"],
      ["stop", { run: "../idle", generation: 1 }, ""],
    ]
    for (const [action, body, why] of refused) {
      const answer = await call(action, body)
      expect([action, why, answer.status]).toEqual([action, why, 400])
      expect(answer.text).toContain(why)
    }
    expect(times("Stop there please")).toBe(0)
    expect(readRun(ctx.home, run.id)?.status).toBe("running")

    const stopped = await call("stop", { run: run.id, generation: run.generation })
    expect(stopped).toMatchObject({ status: 200, text: expect.stringContaining('"stopped"') })
    expect((await call("send", ask)).text).toContain("resume it first")
  },
  budget(90_000),
)
