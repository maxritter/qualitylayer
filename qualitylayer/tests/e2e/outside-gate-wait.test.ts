// The built binary in a session outside the App (no QUALITYLAYER_RUN): `next` names `gate wait`
// while the Plan's reviewers read and while the person decides in the App, and `gate wait` returns
// as soon as the review is in, without the person typing. An App-run session keeps `next`.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { listTasks, type Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let task: Task

beforeAll(async () => {
  repo = await tmpRepo()
  const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
  expect(left.final.json.left).toBe(true)
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const [found] = await listTasks(ctx, ref.data)
  if (found === undefined) throw new Error("no task")
  task = found
}, 120_000)

afterAll(() => repo?.cleanup())

const writeGate = (fields: Record<string, unknown>) =>
  writeFileSync(
    join(task.runtimeDir, "gate.json"),
    JSON.stringify({ id: "g1", target: "01-plan.md", opened: 1, decision: "pending", ...fields }),
  )
const writeReview = (state: string, pid?: number) =>
  writeFileSync(
    join(task.runtimeDir, "review-plan.json"),
    JSON.stringify({
      point: "plan",
      by: "codex",
      name: "Codex",
      model: "gpt",
      state,
      started: 1,
      pid,
    }),
  )
const commands = (json: Record<string, unknown>) =>
  (json.moves as { command: string }[]).map((move) => move.command)

test("gate wait returns when the Plan's review is in; next names it while it runs", async () => {
  writeGate({ waitsFor: "plan" })
  writeReview("running")
  const next = await repo.run(["next", "--task", task.slug])
  expect(commands(next.json)[0]).toBe("qualitylayer gate wait")
  const waiting = await repo.run(["gate", "wait", "--wait-seconds", "1", "--task", task.slug])
  expect(waiting.json.waiting).toBe(true)
  const started = Date.now()
  setTimeout(() => writeReview("done"), 1500)
  const ready = await repo.run(["gate", "wait", "--wait-seconds", "30", "--task", task.slug])
  expect(ready.json.decision).toBe("review-ready")
  expect(Date.now() - started).toBeLessThan(25_000)
})

test("gate wait returns when the review worker is killed outright", async () => {
  writeGate({ waitsFor: "plan" })
  const worker = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"])
  writeReview("running", worker.pid)
  const waiting = repo.run(["gate", "wait", "--wait-seconds", "30", "--task", task.slug])
  worker.kill("SIGKILL")
  await worker.exited
  expect((await waiting).json.waiting).not.toBe(true)
  const review = JSON.parse(readFileSync(join(task.runtimeDir, "review-plan.json"), "utf8"))
  expect(review).toMatchObject({ state: "failed", reason: "Codex stopped before it answered" })
})

test("the open gate waits with gate wait outside the App and with next in an App run", async () => {
  writeGate({})
  const outside = await repo.run(["next", "--task", task.slug])
  expect(commands(outside.json)[0]).toBe("qualitylayer gate wait")
  expect(String(outside.json.message)).toContain("qualitylayer gate wait")
  const inApp = await repo.run(["next", "--task", task.slug], { env: { QUALITYLAYER_RUN: "r1" } })
  expect(commands(inApp.json)[0]).toBe("qualitylayer next")
})

test("a wait that wakes before the approval has moved the task starts the build all the same", async () => {
  writeGate({ decision: "approved", decided: 2, settled: true, settledAt: 2, by: "cockpit" })
  const env = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "builder" }
  const heard = await repo.run(["gate", "wait", "--task", task.slug], { env })
  expect(heard.json).toMatchObject({ decision: "approved", then_do: "qualitylayer done" })
  const events = readFileSync(join(task.runtimeDir, "events.ndjson"), "utf8")
  expect(events).toContain("implement_started")
})
