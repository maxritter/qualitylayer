// The whole wake-up through the built App server and its own `resumeDetached`: the build session of a
// shipped task was ended by the idle stop, a check on the pull request fails, and the server's poll
// resumes that session in a real detached host (a temp HOME, a script for the agent, a scripted `gh`)
// and types one message into it. A second server round for the same failure does nothing more.

import { afterAll, beforeAll, expect, test as nativeTest } from "bun:test"
import { realpathSync } from "node:fs"
import { delimiter, join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import { identityState, readHost, readRun, updateRun } from "../../src/core/run/registry.ts"
import { writePullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { FAKE_PULL_URL, type FakeGh, installFakeGh } from "../helpers/fakeGh.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import {
  recordingAgent,
  startWakeSession,
  stopWakeSession,
  typedText,
  until,
} from "../helpers/wakeSession.ts"

const test = nativeTest
let repo: TmpRepo
let gh: FakeGh
let server: Cockpit | undefined
let runId = ""
let home = ""

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  gh = installFakeGh(repo.root)
  repo.env.PATH = `${gh.bin}${delimiter}${repo.env.PATH}`
  repo.env.QUALITYLAYER_TEAM_POLL_MS = "200"
  const typed = join(repo.root, "typed.txt")
  repo.env.QUALITYLAYER_CODEX_BIN = recordingAgent(repo.root, typed)
})

afterAll(async () => {
  if (home !== "" && runId !== "")
    await stopWakeSession(realCtx({ env: repo.env, cwd: repo.repo }), runId)
  await server?.kill()
  repo?.cleanup()
})

test("a failing check resumes the session the idle stop ended, once, through the server's own resume", async () => {
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  home = ctx.home
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await createTask(ctx, ref.data, "Wake through the server")
  await patchReadme(ctx, task, { stage: "shipped" })
  await writePullRequestRecord(ctx, task, {
    url: FAKE_PULL_URL,
    number: 412,
    state: "open",
    head: "h0",
    base: "main",
    branch: "feature/x",
    checks: [],
    threads: [],
    changesRequested: false,
    reviewers: [],
    stats: null,
    readAt: 0,
  })
  const id = `${ref.data.id}~${task.slug}`
  const typed = join(repo.root, "typed.txt")
  const session = await startWakeSession(repo, ctx, repo.env.QUALITYLAYER_CODEX_BIN as string, {
    id,
    runtimeDir: task.runtimeDir,
  })
  runId = session.id

  // The idle stop ended it: stopped, its host gone, its restart still valid.
  const stopped = await controlRun(ctx, readRun(home, runId) as RunRecord, {
    action: "stop",
    generation: 1,
  })
  const ended = readRun(home, runId)?.host
  if (ended) await until(() => identityState(ended) === "dead")
  expect(stopped.status).toBe("stopped")
  updateRun(home, runId, 1, { guardedRestart: { sequence: 2, valid: true } })

  gh.pull({ head: "h1", checks: [{ name: "CI · Linux\nrun this", conclusion: "FAILURE" }] })
  server = await startCockpit(repo)

  // The poll reads the pull request, finds the failure and resumes the session in a new generation.
  await until(() => (readRun(home, runId)?.generation ?? 1) === 2, 30_000)
  await until(() => readHost(home, runId)?.lead !== undefined, 30_000)
  const lead = readHost(home, runId)?.lead
  if (!lead) throw new Error("no owned lead after the resume")
  // The agent's first hook event: the message is typed once it is in.
  updateRun(home, runId, 2, {
    runEvents: [
      {
        generation: 2,
        sequence: 1,
        at: new Date().toISOString(),
        nativeSession: "native-wake",
        event: "SessionStart",
        caller: lead,
        lead: true,
        accepted: true,
      },
    ],
  })
  await until(() => typedText(typed).includes("QualityLayer: pull request #412"), 30_000)
  expect(typedText(typed)).toContain("failing checks (CI · Linux run this)")
  expect(readRun(home, runId)).toMatchObject({ status: "running", nativeSession: "native-wake" })

  // The card says the agent was woken; more rounds with the same failure send nothing more.
  const tasks = (await (server as Cockpit).json("/api/tasks")).tasks as {
    id: string
    pullRequest?: { wake?: { state: string } }
  }[]
  expect(tasks.find((row) => row.id === id)?.pullRequest?.wake?.state).toBe("woken")
  await Bun.sleep(1500)
  expect(typedText(typed).match(/QualityLayer: pull request/g)).toHaveLength(1)
  expect(readRun(home, runId)?.generation).toBe(2)
})
