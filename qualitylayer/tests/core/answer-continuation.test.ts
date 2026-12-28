import { afterEach, expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as conversation from "../../src/core/conversation/service.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { continueAnsweredBatch } from "../../src/core/run/answer-continuation.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import * as messages from "../../src/core/run/send-message.ts"
import {
  answerBatch,
  askBatch,
  batchReceipts,
  pollBatch,
  readBatch,
} from "../../src/core/task/question-batch.ts"
import { createTask } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose()
})

async function world() {
  const home = mkdtempSync(join(tmpdir(), "ql-answer-continuation-"))
  cleanup.push(() => rmSync(home, { recursive: true, force: true }))
  const w = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "planner-session" } })
  w.ctx.home = home
  const repo = await resolveRepo(w.ctx)
  if (!repo.ok) throw new Error("missing fixture repository")
  const made = await createTask(w.ctx, repo.data, "Answer continuation")
  const task = { ...made, stage: "plan" as const, answers: "app" as const }
  const run = createRun(home, {
    agent: "claude-code",
    cwd: "/repo",
    purpose: { kind: "task", task: `${task.repoId}~${task.slug}`, phase: "planning" },
    idempotencyKey: "planner",
    nativeSession: "planner-session",
  })
  const caller = {
    pid: process.pid,
    processStart: "fixture",
    pidDomain: "posix",
    knownBy: "lead" as const,
  }
  updateRun(home, run.id, run.generation, {
    status: "running",
    task: `${task.repoId}~${task.slug}`,
    taskRuntimeDir: task.runtimeDir,
    lastPrompt: { generation: run.generation, sequence: 1 },
    eventSequence: 2,
    runEvents: [
      {
        generation: run.generation,
        sequence: 2,
        at: new Date(w.clock.now()).toISOString(),
        nativeSession: "planner-session",
        event: "Stop",
        lead: true,
        accepted: true,
        caller,
      },
    ],
  })
  const view = spyOn(conversation, "readConversation").mockReturnValue({
    agent: "claude-code",
    source: "transcript",
    state: "idle",
    question: null,
    checklist: null,
    cursor: "idle-fixture",
    events: [],
    truncated: false,
    workers: [],
  })
  cleanup.push(() => view.mockRestore())
  const sent: string[] = []
  const send = spyOn(messages, "sendToRun").mockImplementation(
    async (_ctx, _run, text, options) => {
      await options?.beforeSend?.()
      sent.push(text)
    },
  )
  cleanup.push(() => send.mockRestore())
  const ask = async (batch: string, ids = ["q1", "q2"]) => {
    const result = await askBatch(w.ctx, task, {
      id: batch,
      questions: ids.map((id) => ({
        id,
        question: `Choose ${id}?`,
        choices: [{ label: "Yes" }, { label: "No" }],
        recommended: 0,
        points: [],
      })),
    })
    if (!result.ok) throw new Error(result.error.message)
    return result.data
  }
  const answer = async (batch: string, id: string) => {
    const result = await answerBatch(w.ctx, task, { batch, id, choice: 0 })
    if (!result.ok) throw new Error(result.error.message)
    return result.data
  }
  const change = (patch: Partial<RunRecord>) => updateRun(home, run.id, run.generation, patch)
  return { ...w, task, run, view, send, sent, ask, answer, change }
}

test("only the final App answer sends once, with honest saved receipts until pickup", async () => {
  const w = await world()
  const batch = await w.ask("scope")
  expect(batch.planner).toMatchObject({ run: w.run.id, generation: w.run.generation })
  await w.answer("scope", "q1")
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.sent).toEqual([])
  await w.answer("scope", "q2")
  await Promise.all([
    continueAnsweredBatch(w.ctx, w.task, "q2"),
    continueAnsweredBatch(w.ctx, w.task, "q2"),
  ])
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]).toContain("question poll --batch scope --json")
  expect((await readBatch(w.ctx, w.task, "scope"))?.continuation?.state).toBe("sent")
  expect((await batchReceipts(w.ctx, w.task)).every((receipt) => receipt.state === "saved")).toBe(
    true,
  )
  expect((await pollBatch(w.ctx, w.task, "scope")).answered_meanwhile).toHaveLength(2)
  expect(
    (await batchReceipts(w.ctx, w.task)).every((receipt) => receipt.state === "picked-up"),
  ).toBe(true)
})

test("another open batch prevents a wake; the last older batch can complete the roundtrip", async () => {
  const w = await world()
  await w.ask("older", ["q1"])
  await w.ask("newer", ["q2"])
  await w.answer("newer", "q2")
  await continueAnsweredBatch(w.ctx, w.task, "q2")
  expect(w.sent).toEqual([])
  await w.answer("newer", "q1")
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]).toContain("--batch older")
})

test("the last App answer uses the original accepted Stop through informational lifecycle events", async () => {
  const w = await world()
  await w.ask("scope")
  const run = readRun(w.ctx.home, w.run.id) as RunRecord
  const stop = run.runEvents?.at(-1)
  if (!stop) throw new Error("missing Stop")
  w.change({
    eventSequence: 5,
    runEvents: [
      stop,
      { ...stop, sequence: 3, event: "SubagentStop" },
      { ...stop, sequence: 4, event: "Notification", notificationType: "idle_prompt" },
      { ...stop, sequence: 5, event: "SessionStart", accepted: undefined },
    ],
  })
  await w.answer("scope", "q1")
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.sent).toHaveLength(0)
  await w.answer("scope", "q2")
  await continueAnsweredBatch(w.ctx, w.task, "q2")
  expect(w.sent).toHaveLength(1)
  expect(w.send.mock.calls[0]?.[3]?.boundary).toMatchObject({
    sequence: stop.sequence,
    nativeSession: "planner-session",
  })
  expect((await batchReceipts(w.ctx, w.task)).every((r) => r.state === "saved")).toBe(true)
})

for (const event of [
  "TerminalInput",
  "PermissionRequest",
  "UserPromptSubmit",
  "PreToolUse",
  "unknown",
])
  test(`${event} still prevents an answer wake behind informational notices`, async () => {
    const w = await world()
    await w.ask("scope", ["q1"])
    const run = readRun(w.ctx.home, w.run.id) as RunRecord
    const stop = run.runEvents?.at(-1)
    if (!stop) throw new Error("missing Stop")
    w.change({
      eventSequence: 4,
      runEvents: [
        stop,
        { ...stop, sequence: 3, event },
        { ...stop, sequence: 4, event: "SubagentStop" },
      ],
    })
    await w.answer("scope", "q1")
    await continueAnsweredBatch(w.ctx, w.task, "q1")
    expect(w.sent).toHaveLength(0)
  })

test("a visiting session's batch has no authority over the native planner", async () => {
  const w = await world()
  w.ctx.env = {
    ...w.ctx.env,
    get: (name) => (name === "CLAUDE_CODE_SESSION_ID" ? "visitor" : undefined),
  }
  expect((await w.ask("scope", ["q1"])).planner).toBeUndefined()
  await w.answer("scope", "q1")
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.sent).toEqual([])
})

for (const reason of [
  "paused",
  "stopped",
  "interrupted",
  "session",
  "generation",
  "permission",
  "working",
])
  test(`${reason} prevents answer-triggered input`, async () => {
    const w = await world()
    await w.ask("scope", ["q1"])
    const current = readRun(w.ctx.home, w.run.id) as RunRecord
    if (reason === "paused" || reason === "stopped")
      w.change({
        recovery: {
          generation: w.run.generation,
          state: "cancelled",
          at: new Date().toISOString(),
        },
      })
    if (reason === "stopped") w.change({ status: "stopped" })
    if (reason === "session") w.change({ nativeSession: "replacement-session" })
    if (reason === "generation") {
      const file = join(w.task.runtimeDir, "question-batches.json")
      const batches = JSON.parse(await w.fs.readFile(file))
      batches[0].planner.generation++
      await w.fs.atomicWrite(file, JSON.stringify(batches))
    }
    if (reason === "permission") w.change({ terminalPrompt: "permission" })
    if (reason === "interrupted")
      w.change({ runEvents: current.runEvents?.map((row) => ({ ...row, interrupted: true })) })
    if (reason === "working")
      w.change({ runEvents: current.runEvents?.map((row) => ({ ...row, event: "PreToolUse" })) })
    await w.answer("scope", "q1")
    await continueAnsweredBatch(w.ctx, w.task, "q1")
    expect(w.sent).toEqual([])
  })

test("a blocked Plan gate permits incorporating the last ordinary answer", async () => {
  const w = await world()
  await w.ask("scope", ["q1"])
  await w.fs.atomicWrite(
    join(w.task.runtimeDir, "gate.json"),
    JSON.stringify({ target: "01-plan.md", opened: w.clock.now(), decision: "pending" }),
  )
  await w.answer("scope", "q1")
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.sent).toHaveLength(1)
})

test("an already approved Plan receives no continuation attempt", async () => {
  const w = await world()
  await w.ask("scope", ["q1"])
  await w.answer("scope", "q1")
  await w.fs.atomicWrite(
    join(w.task.runtimeDir, "gate.json"),
    JSON.stringify({ target: "01-plan.md", decision: "approved" }),
  )
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.send).not.toHaveBeenCalled()
  expect((await readBatch(w.ctx, w.task, "scope"))?.continuation).toBeUndefined()
})

test("Plan approval while connecting cancels the attempted handoff", async () => {
  const w = await world()
  await w.ask("scope", ["q1"])
  await w.answer("scope", "q1")
  let connecting!: () => void
  let connected!: () => void
  const connectionStarted = new Promise<void>((resolve) => {
    connecting = resolve
  })
  const connectionReady = new Promise<void>((resolve) => {
    connected = resolve
  })
  w.send.mockImplementation(async (_ctx, _run, text, options) => {
    connecting()
    await connectionReady
    await options?.beforeSend?.()
    w.sent.push(text)
  })
  const handoff = continueAnsweredBatch(w.ctx, w.task, "q1")
  await connectionStarted
  await w.fs.atomicWrite(
    join(w.task.runtimeDir, "gate.json"),
    JSON.stringify({ target: "01-plan.md", decision: "approved" }),
  )
  connected()
  await handoff
  expect(w.sent).toEqual([])
  expect((await readBatch(w.ctx, w.task, "scope"))?.continuation?.state).toBe("uncertain")
  expect((await batchReceipts(w.ctx, w.task))[0]?.state).toBe("saved")
})

test("an uncertain attempt is durable and is never retried automatically", async () => {
  const w = await world()
  await w.ask("scope", ["q1"])
  await w.answer("scope", "q1")
  w.send.mockImplementation(async () => {
    throw new Error("lost native input acknowledgement")
  })
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  await continueAnsweredBatch(w.ctx, w.task, "q1")
  expect(w.send).toHaveBeenCalledTimes(1)
  expect((await readBatch(w.ctx, w.task, "scope"))?.continuation?.state).toBe("uncertain")
  expect((await batchReceipts(w.ctx, w.task))[0]?.state).toBe("saved")
})
