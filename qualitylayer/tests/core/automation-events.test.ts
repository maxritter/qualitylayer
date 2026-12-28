// The task log's own records become public events with the task named; bookkeeping becomes nothing.

import { describe, expect, test } from "bun:test"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { type Mapped, PUBLIC_EVENTS, publicEventsOf } from "../../src/core/automations/events.ts"
import { eventPayload } from "../../src/core/automations/payload.ts"
import { folderDoc } from "../../src/core/docs/names.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import { answerQuestion } from "../../src/core/task/question.ts"
import { answerBatch, askBatch } from "../../src/core/task/question-batch.ts"
import { appendEvent, createTask, readEvents } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

/** The one public event a record stands for, or null; `verify_ready` stands for two and is read whole. */
const publicEventOf = (record: Record<string, unknown>): Mapped | null => {
  const mapped = publicEventsOf(record)
  if (mapped.length > 1) throw new Error(`${String(record.event)} stands for ${mapped.length}`)
  return mapped[0] ?? null
}

async function seeded(options: { type?: "feature" | "bugfix" | "chat" } = {}) {
  const mem = memCtx()
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  const task = await createTask(mem.ctx, repo.data, "Add CSV export", {
    title: "CSV export",
    ...(options.type !== undefined ? { type: options.type } : {}),
  })
  return { mem, task, repo: repo.data }
}

describe("the mapping", () => {
  test("task_created is task.created; a step change names where it came from and went", async () => {
    const { mem, task } = await seeded()
    expect((await advance(mem.ctx, task, "gate_approved")).ok).toBe(true)
    const records = await readEvents(mem.ctx, task)
    const created = records.find((r) => r.event === "task_created")
    const moved = records.find((r) => r.event === "gate_approved")
    expect(created && publicEventOf(created)).toEqual({ event: "task.created", data: {} })
    expect(moved && publicEventOf(moved)).toEqual({
      event: "task.step_changed",
      data: { from: "plan", to: "implement" },
    })
  })

  test("every transition of the stage table is a step change, whatever it is called", () => {
    for (const event of ["handed_back", "plan_adopted", "gate_approved", "follow_up"])
      expect(publicEventOf({ event, from: "verify", to: "shipped" })?.event).toBe(
        "task.step_changed",
      )
  })

  test("workflow bookkeeping maps to nothing", () => {
    for (const record of [
      { event: "next_circling", stage: "plan", count: 3 },
      { event: "task_classified", type: "feature" },
      { event: "plan_amended", by: "agent", changed: [] },
      { event: "implement_started", agent: "codex" },
      { event: "doctor_repaired", from: "plan", to: "implement" },
      { event: "verify_reopened" },
      {},
      { event: 7 },
    ])
      expect(publicEventOf(record)).toBeNull()
  })
})

describe("moments the task log lacked", () => {
  async function asking() {
    const mem = memCtx({
      env: {
        HOME: "/home/test",
        CLAUDE_CODE_SESSION_ID: "session-a",
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("repo resolution failed")
    const task = await createTask(mem.ctx, repo.data, "Add CSV export")
    await bindSession(mem.ctx, task)
    return { mem, task }
  }
  const member = (id: string, question: string) => ({
    id,
    question,
    choices: [{ label: "Yes" }, { label: "No" }],
    recommended: 0,
    points: [1],
  })

  test("a batch asked, a question answered and an archive each write one record", async () => {
    const { mem, task } = await asking()
    const asked = await askBatch(mem.ctx, task, {
      id: "scope",
      questions: [member("q1", "Which formats?"), member("q2", "Which columns?")],
    })
    expect(asked.ok).toBe(true)
    const answered = await answerBatch(mem.ctx, task, { batch: "scope", id: "q1", choice: 0 })
    expect(answered.ok).toBe(true)
    await setArchived(mem.ctx, task, true)
    const records = await readEvents(mem.ctx, task)
    expect(records.filter((r) => r.event === "question_asked")).toEqual([
      expect.objectContaining({ batch: "scope", ids: ["q1", "q2"] }),
    ])
    expect(records.filter((r) => r.event === "question_answered")).toEqual([
      expect.objectContaining({ id: "q1" }),
    ])
    expect(records.filter((r) => r.event === "archived")).toHaveLength(1)
  })

  test("the answered record names the question's id and holds nothing the person said", async () => {
    const { mem, task } = await asking()
    await askBatch(mem.ctx, task, { id: "scope", questions: [member("q1", "Which formats?")] })
    await answerBatch(mem.ctx, task, {
      batch: "scope",
      id: "q1",
      text: "MARKER-ANSWER my own words",
    })
    const record = (await readEvents(mem.ctx, task)).find((r) => r.event === "question_answered")
    expect(Object.keys(record ?? {}).sort()).toEqual(["event", "id", "ts"])
    expect(JSON.stringify(record)).not.toContain("MARKER")
  })

  test("a question that is refused or not open writes no record", async () => {
    const { mem, task } = await asking()
    await askBatch(mem.ctx, task, { id: "scope", questions: [member("q1", "Which formats?")] })
    expect((await answerBatch(mem.ctx, task, { batch: "scope", id: "nope", choice: 0 })).ok).toBe(
      false,
    )
    expect(
      (await readEvents(mem.ctx, task)).filter((r) => r.event === "question_answered"),
    ).toHaveLength(0)
  })
})

describe("an approval gate's own question", () => {
  // The approval is told by approval.requested and approval.decided; its question, asked when
  // approvals are in the agent's chat, is not a question event.
  const approval = {
    id: "review-approve-plan",
    question: "Approve the Plan?",
    gate: folderDoc("plan"),
    gateId: "g1",
    choices: [{ label: "Approve Plan" }, { label: "Give feedback", words: true }],
    recommended: 0,
  }

  async function terminalApprovals() {
    const mem = memCtx({
      env: {
        HOME: "/home/test",
        CLAUDE_CODE_SESSION_ID: "session-a",
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("repo resolution failed")
    const task = await createTask(mem.ctx, repo.data, "Add CSV export", {
      approvals: "terminal",
    })
    await bindSession(mem.ctx, task)
    await mem.ctx.fs.writeFile(
      `${task.runtimeDir}/gate.json`,
      JSON.stringify({ id: "g1", target: folderDoc("plan"), opened: 1, decision: "pending" }),
    )
    return { mem, task }
  }
  const told = async (mem: ReturnType<typeof memCtx>, task: { runtimeDir: string }) =>
    (await readEvents(mem.ctx, task))
      .map((record) => publicEventOf(record)?.event)
      .filter((event) => event?.startsWith("question."))

  test("asked and answered in the agent's chat, the approval question sends nothing", async () => {
    const { mem, task } = await terminalApprovals()
    const asked = await questionCmd(mem.ctx, ["ask", JSON.stringify(approval)])
    expect(asked.ok ? "ok" : asked.error.message).toBe("ok")
    const answered = await answerQuestion(mem.ctx, task, "Approve Plan")
    expect(answered.ok).toBe(true)
    expect(await told(mem, task)).toEqual([])
  })
})

describe("all ten events", () => {
  const plan = folderDoc("plan")
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["task.created", { event: "task_created", type: "feature" }, {}],
    ["task.created", { event: "workflow_started", from: "chat", to: "plan" }, {}],
    ["task.created", { event: "plan_adopted", from: "chat", to: "plan" }, {}],
    [
      "task.step_changed",
      { event: "tasks_complete", from: "implement", to: "verify" },
      { from: "implement", to: "verify" },
    ],
    [
      "task.step_changed",
      { event: "gate_approved", from: "verify", to: "shipped" },
      { from: "verify", to: "shipped" },
    ],
    [
      "task.step_changed",
      { event: "follow_up", from: "shipped", to: "implement" },
      { from: "shipped", to: "implement" },
    ],
    ["approval.requested", { event: "gate_opened", target: plan }, { for: "plan" }],
    ["approval.requested", { event: "gate_opened", target: "final" }, { for: "verify" }],
    [
      "approval.decided",
      { event: "gate_decided", target: plan, decision: "approved", by: "cockpit" },
      { for: "plan", decision: "approved" },
    ],
    [
      "approval.decided",
      { event: "gate_decided", target: "final", decision: "changes", by: "chat", comments: ["x"] },
      { for: "verify", decision: "changes" },
    ],
    ["task.shipped", { event: "task_shipped", iterations: 2, slices: 3 }, { slices: 3 }],
    [
      "task.merged",
      { event: "task_merged", url: "https://github.com/o/r/pull/7", number: 7, base: "main" },
      { url: "https://github.com/o/r/pull/7", number: 7 },
    ],
    ["task.archived", { event: "archived" }, {}],
  ]

  test("each record stands for one public event, with the data the Plan lists", () => {
    for (const [event, record, data] of cases)
      expect(publicEventOf(record)).toMatchObject({ event, data })
    // Verify turned to the person: the final gate opens without `gate open`, so its one record
    // stands for the verified task and the approval asked.
    expect(publicEventsOf({ event: "verify_ready", round: 2 })).toEqual([
      { event: "task.verified", data: { round: 2 } },
      { event: "approval.requested", data: { for: "verify" } },
    ])
    expect(new Set([...cases.map(([event]) => event), "task.verified"])).toEqual(
      new Set(PUBLIC_EVENTS.filter((e) => !e.startsWith("question."))),
    )
  })

  test("a question asked or answered names the questions whose words the payload reads", () => {
    expect(publicEventOf({ event: "question_asked", id: "q1", number: 1, front: false })).toEqual({
      event: "question.asked",
      data: {},
      questionIds: ["q1"],
    })
    expect(publicEventOf({ event: "question_asked", batch: "scope", ids: ["q1", "q2"] })).toEqual({
      event: "question.asked",
      data: {},
      questionIds: ["q1", "q2"],
    })
    expect(publicEventOf({ event: "question_answered", id: "q1" })).toEqual({
      event: "question.answered",
      data: {},
      questionIds: ["q1"],
    })
    for (const record of [
      { event: "question_asked" },
      { event: "question_asked", ids: [] },
      { event: "question_answered" },
      { event: "question_answered", id: 4 },
    ])
      expect(publicEventOf(record)).toBeNull()
  })

  test("what is not a public moment stays out", () => {
    for (const record of [
      { event: "gate_decided", target: "stop", decision: "approved" },
      { event: "gate_opened", target: "amend" },
      { event: "gate_decided", target: "final", decision: "maybe" },
      { event: "gate_settled", target: "final", decision: "approved" },
      { event: "verify_result", passed: false, iteration: 1 },
      // A judgement is the agents' record: the task is verified when Verify turns to the person.
      { event: "verify_result", passed: true, iteration: 1 },
      { event: "user_abandoned", from: "implement", to: "abandoned" },
      { event: "handed_back", from: "plan", to: "abandoned" },
      { event: "workflow_started", from: "plan", to: "chat" },
    ])
      expect(publicEventOf(record)).toBeNull()
  })

  async function story() {
    const mem = memCtx({
      env: {
        HOME: "/home/test",
        CLAUDE_CODE_SESSION_ID: "session-a",
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error("repo resolution failed")
    let task = await createTask(mem.ctx, repo.data, "Add CSV export", {
      title: "CSV export",
    })
    await bindSession(mem.ctx, task)
    const choice = (id: string, question: string) => ({
      id,
      question,
      choices: [{ label: "Yes" }, { label: "No" }],
      recommended: 0,
      points: [1],
    })
    await askBatch(mem.ctx, task, {
      id: "scope",
      questions: [choice("q1", "Which formats?"), choice("q2", "Which columns?")],
    })
    await answerBatch(mem.ctx, task, { batch: "scope", id: "q1", text: "MARKER-ANSWER words" })
    await answerBatch(mem.ctx, task, { batch: "scope", id: "q2", choice: 1 })
    const move = async (event: Parameters<typeof advance>[2]) => {
      const moved = await advance(mem.ctx, task, event)
      if (!moved.ok) throw new Error(moved.error.message)
      task = moved.data
    }
    const log = (record: Record<string, unknown>) => appendEvent(mem.ctx, task, record)
    await log({ event: "gate_opened", target: folderDoc("plan") })
    await log({
      event: "gate_decided",
      target: folderDoc("plan"),
      decision: "approved",
      by: "cockpit",
      comments: [{ remark: "MARKER-COMMENT" }],
    })
    await log({ event: "gate_settled", target: folderDoc("plan"), decision: "approved" })
    await move("gate_approved")
    await move("tasks_complete")
    await log({ event: "verify_result", passed: true, budgeted: true, iteration: 1, judge: "j" })
    // Verify turns to the person: the final gate opens with this record, without `gate open`.
    await log({ event: "verify_ready", round: 1 })
    await log({ event: "gate_decided", target: "final", decision: "approved", by: "cockpit" })
    await move("gate_approved")
    await log({ event: "task_shipped", iterations: 1, slices: 2 })
    await log({
      event: "task_merged",
      url: "https://github.com/o/r/pull/7",
      number: 7,
      base: "main",
    })
    await setArchived(mem.ctx, task, true)
    return { mem, task }
  }

  async function sent(mem: Awaited<ReturnType<typeof story>>["mem"], task: { runtimeDir: string }) {
    const payloads = []
    for (const record of await readEvents(mem.ctx, task)) {
      for (const mapped of publicEventsOf(record))
        payloads.push(await eventPayload(mem.ctx, task, record, mapped))
    }
    return payloads
  }

  test("a task taken to shipped tells its story in order, each moment once", async () => {
    const { mem, task } = await story()
    const payloads = await sent(mem, task)
    expect(payloads.map((p) => [p.event, p.data])).toEqual([
      ["task.created", {}],
      ["question.asked", { count: 2, questions: ["Which formats?", "Which columns?"] }],
      ["question.answered", { question: "Which formats?" }],
      ["question.answered", { question: "Which columns?" }],
      ["approval.requested", { for: "plan" }],
      ["approval.decided", { for: "plan", decision: "approved" }],
      ["task.step_changed", { from: "plan", to: "implement" }],
      ["task.step_changed", { from: "implement", to: "verify" }],
      ["task.verified", { round: 1 }],
      ["approval.requested", { for: "verify" }],
      ["approval.decided", { for: "verify", decision: "approved" }],
      ["task.step_changed", { from: "verify", to: "shipped" }],
      ["task.shipped", { slices: 2 }],
      ["task.merged", { url: "https://github.com/o/r/pull/7", number: 7 }],
      ["task.archived", {}],
    ])
    expect(payloads.filter((p) => p.event === "task.shipped")).toHaveLength(1)
    expect(new Set(payloads.map((p) => p.id)).size).toBe(payloads.length)
    expect(new Set(payloads.map((p) => p.event))).toEqual(new Set(PUBLIC_EVENTS))
  })

  test("no payload holds an answer, a comment or the person's words", async () => {
    const { mem, task } = await story()
    const text = JSON.stringify(await sent(mem, task))
    expect(text).not.toContain("MARKER")
    // The answer is on the computer, in the question's own record, and nowhere else.
    expect(await mem.fs.readFile(`${task.runtimeDir}/questions.json`)).toContain("MARKER-ANSWER")
  })

  test("a question asked in the terminal is told by its words, found where it is kept", async () => {
    const { mem, task } = await seeded()
    await mem.ctx.fs.writeFile(
      `${task.runtimeDir}/question.json`,
      JSON.stringify({ id: "s1", question: "Ship it on Friday?", choices: [] }),
    )
    const record = { ts: 1, event: "question_asked", id: "s1", number: 1, front: false }
    const mapped = publicEventOf(record)
    if (!mapped) throw new Error("not mapped")
    const payload = await eventPayload(mem.ctx, task, record, mapped)
    expect(payload.data).toEqual({ count: 1, questions: ["Ship it on Friday?"] })
    const lost = { ts: 1, event: "question_answered", id: "gone" }
    const unknown = await eventPayload(mem.ctx, task, lost, {
      event: "question.answered",
      data: {},
      questionIds: ["gone"],
    })
    expect(unknown.data).toEqual({ question: "gone" })
  })
})

describe("the payload", () => {
  test("a step change carries the step the task moved to, and each event its own id", async () => {
    const { mem, task } = await seeded()
    await advance(mem.ctx, task, "gate_approved")
    const moved = (await readEvents(mem.ctx, task)).find((r) => r.event === "gate_approved")
    if (!moved) throw new Error("no gate_approved record")
    const mapped = publicEventOf(moved)
    if (!mapped) throw new Error("not mapped")
    const first = await eventPayload(mem.ctx, task, moved, mapped)
    const second = await eventPayload(mem.ctx, task, moved, mapped)
    expect(first.event).toBe("task.step_changed")
    expect(first.task.step).toBe("implement")
    expect(first.data).toEqual({ from: "plan", to: "implement" })
    expect(first.id).not.toBe(second.id)
  })
})
