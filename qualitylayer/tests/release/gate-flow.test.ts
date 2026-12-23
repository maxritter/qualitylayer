import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { collect } from "../../scripts/transcript-cost.ts"
import type { GateFile } from "../../src/core/gate/gate.ts"
import type { Item } from "../../src/core/items.ts"
import {
  answerAll,
  BUILD_NOT_READY,
  buildProgressProblems,
  type FolderEntry,
  finalGateTurn,
  LockWatch,
  planApprovalDue,
  planBeingRead,
  plannerStopProblem,
  stageReport,
  TASK_FILES,
  taskFilesCheck,
  taskVerdict,
  yourCallResponder,
} from "./gate-flow.ts"
import { assertFixtureApiApproval, fixtureApiApproval } from "./run-agent.ts"

const file = (name: string): FolderEntry => ({ name, dir: false })
const dir = (name: string): FolderEntry => ({ name, dir: true })

test("fixture approvals retain the exact owned gate and durable revision authority", () => {
  for (const target of ["01-plan.md", "final"]) {
    const final = target === "final"
    const gate: GateFile = {
      id: "owned-gate",
      revision: "reviewed-code",
      target,
      opened: 500,
      decision: "pending",
      settled: false,
      ...(final ? { finalReview: { schema: 1 as const } } : {}),
    }
    const task = {
      id: "owned~task",
      slug: "task",
      stage: final ? "verify" : "plan",
      action: final ? "final" : "review",
      gate: { ...gate },
    }
    const request = fixtureApiApproval("owned", task, gate, 600, "only")
    expect(request.target).toBe(target)
    expect(request.body).toMatchObject({ decision: "approved", gateId: gate.id })
    if (final) expect(request.body).toMatchObject({ revision: "reviewed-code", ship: "only" })
    expect(() => fixtureApiApproval("other", task, gate, 600, "only")).toThrow()
    expect(() =>
      fixtureApiApproval(
        "owned",
        { ...task, gate: { ...gate, revision: "moved" } },
        gate,
        600,
        "only",
      ),
    ).toThrow()
    expect(() =>
      fixtureApiApproval("owned", task, { ...gate, id: "stale-gate" }, 600, "only"),
    ).toThrow()
    if (final)
      expect(() =>
        fixtureApiApproval("owned", task, { ...gate, finalReview: undefined }, 600, "only"),
      ).toThrow()
    const decided: GateFile = {
      ...gate,
      decision: "approved",
      by: "cockpit",
      decided: 700,
      settled: final,
    }
    const after = { ...task, stage: final ? "shipped" : "implement", gate: { ...decided } }
    const reply = { status: 200, body: { ok: true, target, decision: "approved" }, at: 800 }
    expect(assertFixtureApiApproval(request, reply, after, decided)).toMatchObject({
      mode: "fixture-api",
      revision: "reviewed-code",
      target,
    })
    expect(() =>
      assertFixtureApiApproval(
        request,
        reply,
        { ...after, gate: { ...decided, revision: "moved" } },
        decided,
      ),
    ).toThrow()
  }
})

test("qualification refuses the retired seven-file task layout", () => {
  const names = [
    "01-discuss.md",
    "02-research.md",
    "03-plan.md",
    "04-outline.md",
    "05-implement.md",
    "06-verify.md",
    "07-review.md",
  ]
  const stages = [
    "discuss",
    "research",
    "plan",
    "outline",
    "implement",
    "verify",
    "review",
    "shipped",
  ]
  const input = {
    stage: "shipped",
    entries: names.map(file),
    events: stages.map((to, index) => ({
      event: index === 0 ? "task_created" : "stage_changed",
      to,
      ts: index * 60_000,
    })),
  }
  expect(
    taskVerdict({ stage: input.stage, entries: input.entries, events: input.events }).taskFiles,
  ).toBe(false)
  const checked = taskVerdict(input)
  expect(checked.taskFiles).toBe(false)
  expect(checked.problems).toContain("task files: unexpected document 01-discuss.md")
})

// ---------------------------------------------------------------------------- the three files

test("a shipped task holds the three Markdown files and the approved side folders", () => {
  const entries = [
    ...TASK_FILES.map(file),
    dir("artifacts"),
    dir("reviews"),
    dir("records"),
    dir("evidence"),
    dir("agents"),
    dir("assets"),
    dir("research"),
  ]
  expect(taskFilesCheck(entries, "shipped")).toEqual({ ok: true, problems: [] })
  // The side folders are optional: a task that drew nothing has no artifacts/.
  expect(taskFilesCheck(TASK_FILES.map(file), "shipped").ok).toBe(true)
})

test("an extra document, a stray file or an extra folder fails the oracle by name", () => {
  const base = TASK_FILES.map(file)
  const check = taskFilesCheck(
    [
      ...base,
      file("02-implement-notes.md"),
      file("notes.txt"),
      dir("drafts"),
      dir("evidence"),
      file(".DS_Store"),
    ],
    "shipped",
  )
  expect(check.ok).toBe(false)
  expect(check.problems).toEqual([
    "unexpected document 02-implement-notes.md",
    "unexpected file notes.txt",
    "unexpected folder drafts/",
  ])
})

test("a task is missing a file its stage has reached, and a document the flow does not have is unexpected", () => {
  const upToImplement = TASK_FILES.slice(0, 2).map(file)
  // At the Implement stop only the Plan is required; at Verify the Implement file is.
  expect(taskFilesCheck([file("01-plan.md")], "implement")).toEqual({ ok: true, problems: [] })
  expect(taskFilesCheck([file("01-plan.md")], "verify")).toEqual({
    ok: false,
    problems: ["missing 02-implement.md"],
  })
  expect(taskFilesCheck(upToImplement, "verify")).toEqual({ ok: true, problems: [] })
  const shipped = taskFilesCheck(upToImplement, "shipped")
  expect(shipped.problems).toEqual(["missing 03-verify.md"])
  const stray = taskFilesCheck([file("01-plan.md"), file("04-extra.md")], "verify")
  expect(stray.problems).toEqual(["unexpected document 04-extra.md", "missing 02-implement.md"])
  // A task that never got past Plan only needs its own file; a closed one only has to be tidy.
  expect(taskFilesCheck([file("01-plan.md")], "plan").ok).toBe(true)
  expect(taskFilesCheck([file("01-plan.md")], "abandoned").ok).toBe(true)
})

// ---------------------------------------------------------------------------- stage times

const T0 = Date.parse("2026-10-09T10:00:00.000Z")
const minute = 60_000
const event = (at: number, name: string, from?: string, to?: string, more = {}) => ({
  ts: T0 + at * minute,
  event: name,
  ...(from !== undefined ? { from } : {}),
  ...(to !== undefined ? { to } : {}),
  ...more,
})

// A failed judgement stays in Verify: it is a record (`verify_result`), not a stage change.
const TASK_EVENTS = [
  event(0, "task_created"),
  event(7, "plan_drafted"),
  event(8, "gate_opened", undefined, undefined, { target: "01-plan.md" }),
  event(11, "gate_decided", undefined, undefined, {
    target: "01-plan.md",
    decision: "approved",
    by: "cockpit",
  }),
  event(11.5, "gate_approved", "plan", "implement"),
  event(13.1, "implement_stop_shown"),
  event(14, "implement_started"),
  event(20, "tasks_complete", "implement", "verify"),
  event(26, "verify_result", undefined, undefined, { passed: false }),
  event(33, "verify_result", undefined, undefined, { passed: true }),
  event(36, "gate_approved", "verify", "shipped"),
]

test("the report records when each of the three steps started and how long it took", () => {
  const report = stageReport(TASK_EVENTS)
  expect(report.stageTimes).toEqual({
    plan: "2026-10-09T10:00:00.000Z",
    implement: "2026-10-09T10:11:30.000Z",
    verify: "2026-10-09T10:20:00.000Z",
    shipped: "2026-10-09T10:36:00.000Z",
  })
  // Time in a step runs to the next step's first entry; a fix round stays in Verify's time.
  expect(report.stageMinutes).toEqual({ plan: 11.5, implement: 8.5, verify: 16 })
  expect(report.stageVisits).toMatchObject({ implement: 1, verify: 1, shipped: 1 })
  expect(report.inOrder).toBe(true)
  expect(report.missing).toEqual([])
  expect(report.milestones.map((m) => m.event)).toEqual([
    "plan_drafted",
    "gate_opened",
    "gate_decided",
    "implement_stop_shown",
    "implement_started",
  ])
  expect(report.milestones[2]).toMatchObject({
    target: "01-plan.md",
    decision: "approved",
    at: "2026-10-09T10:11:00.000Z",
  })
})

test("a run that skipped a step, or entered one out of order, is told so", () => {
  const skipped = TASK_EVENTS.filter((e) => e.to !== "implement")
  const report = stageReport(skipped)
  expect(report.missing).toEqual(["implement"])
  expect(report.stageTimes.implement).toBeUndefined()
  const swapped = TASK_EVENTS.map((e) =>
    e.to === "implement" ? { ...e, ts: T0 + 40 * minute } : e,
  )
  expect(stageReport(swapped).inOrder).toBe(false)
})

test("a task that stopped at the Implement stop reports only the steps it reached", () => {
  const report = stageReport(TASK_EVENTS.slice(0, 7))
  expect(Object.keys(report.stageTimes)).toEqual(["plan", "implement"])
  expect(report.missing).toEqual([])
  expect(report.stageMinutes.implement).toBeUndefined()
})

// ---------------------------------------------------------------------------- the Plan's gate

test("the person reads the Plan for a while before Approve is due", () => {
  const row = (over: object) => ({
    action: "review",
    gate: { opened: 1000 },
    ...over,
  })
  expect(planApprovalDue(row({}), 1000 + 29_000, 30_000)).toBe(false)
  expect(planApprovalDue(row({}), 1000 + 30_000, 30_000)).toBe(true)
  // Not approvable (locked, decided, another gate): never due, however long it has been open.
  expect(planApprovalDue(row({ action: null }), 10 ** 9, 0)).toBe(false)
  expect(planApprovalDue(row({ gate: null }), 5, 30_000)).toBe(false)
})

test("a planner that ended its turn is not prompted again while the person reads the open Plan", () => {
  const row = (gate: object | null, action: string | null = "review") => ({ action, gate })
  // The task list says an open gate is `pending`: that is the person reading, not a decision.
  expect(planBeingRead(row({ opened: 1000, decision: "pending", settled: false }))).toBe(true)
  expect(planBeingRead(row({ opened: 1000 }))).toBe(true)
  expect(planBeingRead(row({ opened: 1000, decision: "approved", settled: true }))).toBe(false)
  expect(planBeingRead(row({ opened: 1000, decision: "pending", settled: true }))).toBe(false)
  expect(planBeingRead(row(null))).toBe(false)
  expect(planBeingRead(row({ decision: "pending" }, null))).toBe(false)
})

test("a locked Approve is waited for, noted once per reason, and fails only after a very long lock", () => {
  const watch = new LockWatch(10 * minute)
  const locked = (text: string) => [
    { id: "p~t", gate: { decision: "pending", settled: false, locked: text } },
  ]
  expect(
    watch.observe(locked("Approve unlocks when the Sonnet review is in (running 1 min)"), 0),
  ).toBeNull()
  expect(
    watch.observe(
      locked("Approve unlocks when the Sonnet review is in (running 4 min)"),
      3 * minute,
    ),
  ).toBeNull()
  expect(watch.list()).toEqual([
    {
      reason: "Approve unlocks when the Sonnet review is in (running 1 min)",
      firstSeen: new Date(0).toISOString(),
      lastSeen: new Date(3 * minute).toISOString(),
      seconds: 180,
    },
  ])
  // Unlocked: the clock for that lock stops.
  expect(
    watch.observe([{ id: "p~t", gate: { decision: "pending", locked: null } }], 4 * minute),
  ).toBeNull()
  expect(
    watch.observe(
      locked("Approve unlocks when the Sonnet review is in (running 9 min)"),
      9 * minute,
    ),
  ).toBeNull()
  // The same lock held past the limit is a failure with its reason.
  expect(watch.observe(locked("Approve waits for an answer from Ana"), 20 * minute)).toBeNull()
  expect(watch.observe(locked("Approve waits for an answer from Ana"), 31 * minute)).toContain(
    "Approve waits for an answer from Ana",
  )
  // A decided gate's old lock text is no lock.
  expect(
    watch.observe([{ id: "p~t", gate: { decision: "approved", locked: "stale" } }], 40 * minute),
  ).toBeNull()
})

test("the planner may not end its turn before the person decided (strict-stop)", () => {
  expect(plannerStopProblem({ stage: "plan" })).toContain("Plan")
  expect(plannerStopProblem({ stage: "implement" })).toBeNull()
  expect(plannerStopProblem({ stage: "shipped" })).toBeNull()
})

// ---------------------------------------------------------------------------- the final approval

const finalOpened = 1794047649072
const finalRow = (over: { opened?: number; decision?: string; settled?: boolean } = {}) => ({
  action: "final" as string | null,
  gate: {
    decision: over.decision ?? "pending",
    settled: over.settled ?? false,
    opened: over.opened ?? finalOpened,
  },
})
const refusedAt = (opened: number, message = "The code changed after the passing review.") => ({
  message,
  opened,
})

test("the build agent is not woken while the final approval waits for the App's decision", () => {
  const limit = 120_000
  // The approval is on its way: wait for it, as the person does, and fail only when it never comes.
  expect(finalGateTurn(finalRow(), 0, limit, null, null)).toEqual({ kind: "wait" })
  expect(finalGateTurn(finalRow(), limit - 3000, limit, null, null)).toEqual({ kind: "wait" })
  const stuck = finalGateTurn(finalRow(), limit, limit, null, null)
  expect(stuck).toMatchObject({ kind: "stuck" })
  expect(JSON.stringify(stuck)).toContain("no approval was tried")
  // Decided (approved, or changes asked for), settled, or another step: the next turn is the agent's.
  expect(finalGateTurn(finalRow({ decision: "approved" }), 0, limit, null, null)).toEqual({
    kind: "wake",
  })
  expect(finalGateTurn(finalRow({ decision: "changes" }), 0, limit, null, null)).toEqual({
    kind: "wake",
  })
  expect(finalGateTurn(finalRow({ settled: true }), 0, limit, null, null)).toEqual({ kind: "wake" })
  expect(finalGateTurn({ action: "review", gate: finalRow().gate }, 0, limit, null, null)).toEqual({
    kind: "wake",
  })
  expect(finalGateTurn({ action: null, gate: null }, 0, limit, null, null)).toEqual({
    kind: "wake",
  })
})

test("a final approval the App refused is passed on once; the same refusal after the wake fails the run", () => {
  const limit = 120_000
  const refusal = refusedAt(finalOpened)
  const relay = finalGateTurn(finalRow(), 0, limit, refusal, null)
  expect(relay).toEqual({
    kind: "relay",
    words: expect.stringContaining("The code changed after the passing review."),
  })
  // The wake changed nothing: the gate is the same opening and the same words refuse it.
  const again = finalGateTurn(finalRow(), 0, limit, refusal, refusal)
  expect(again).toMatchObject({ kind: "stuck" })
  expect(JSON.stringify(again)).toContain("The code changed after the passing review.")
  // The agent rechecked and the gate came back: an old refusal is not this gate's answer.
  const reopened = finalRow({ opened: finalOpened + 60_000 })
  expect(finalGateTurn(reopened, 0, limit, refusal, refusal)).toEqual({ kind: "wait" })
  // A different reason is news the agent may act on.
  const other = refusedAt(finalOpened, "Security review: not checked.")
  expect(finalGateTurn(finalRow(), 0, limit, other, refusal)).toMatchObject({ kind: "relay" })
})

test("a final approval that is never decided wakes the agent at most once, not five times", () => {
  // The kept release-gate run: verify passed, the final gate opened, the App refused Approve, and the
  // loop woke the build agent for every turn it had left. Each wake was one more refused approval
  // and 1.5 million input tokens. Play that loop against the person's rule.
  const refusal = refusedAt(finalOpened)
  let relayed: ReturnType<typeof refusedAt> | null = null
  let wakes = 0
  let failure: string | null = null
  for (let turn = 2; turn <= 6 && failure === null; turn++) {
    const next = finalGateTurn(finalRow(), 0, 120_000, refusal, relayed)
    if (next.kind === "stuck") failure = next.reason
    else if (next.kind === "relay") {
      wakes++
      relayed = refusal
    } else if (next.kind === "wake") wakes++
  }
  expect(wakes).toBe(1)
  expect(failure).toContain("The code changed after the passing review.")
})

// ---------------------------------------------------------------------------- a Your call

const callItem = (over: Partial<Item> = {}): Item =>
  ({
    id: "plan:decision:one-constant",
    step: "plan",
    family: "decision",
    kind: "decision",
    kindLabel: "Engineering decision",
    what: "One constant or a build step",
    answers: { options: ["agree", "change"] },
    blocking: true,
    state: "open",
    digest: "d1",
    call: { options: ["A thing", "B thing"], recommended: 0 },
    ...over,
  }) as Item

function planApi(initial: { stage?: string; gate?: object | null; items: Item[] }) {
  const state = { stage: "plan", gate: { decision: "pending", settled: false }, ...initial }
  const calls: { path: string; method: string; body?: unknown }[] = []
  let status = 200
  return {
    calls,
    state,
    refuse: (code: number) => {
      status = code
    },
    api: async (path: string, init?: RequestInit) => {
      calls.push({
        path,
        method: init?.method ?? "GET",
        ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
      })
      return init?.method === "POST"
        ? Response.json({ ok: status === 200 }, { status })
        : Response.json({ task: state })
    },
  }
}

test("the responder answers a Your call on an open Plan gate with its recommendation, once", async () => {
  const fake = planApi({ items: [callItem()] })
  const answer = yourCallResponder("fixture", fake.api)
  expect(await answer("real~task")).toEqual([])
  expect(fake.calls).toHaveLength(0)
  expect(await answer("fixture~ref task")).toEqual([
    { taskId: "fixture~ref task", item: "plan:decision:one-constant", letter: "A", kind: "agree" },
  ])
  expect(fake.calls.filter((c) => c.method === "POST")).toEqual([
    {
      path: "/api/tasks/fixture~ref%20task/interaction/turn/item",
      method: "POST",
      body: {
        item: "plan:decision:one-constant",
        seen: "d1",
        answer: { kind: "agree", note: "A" },
      },
    },
  ])
  expect(await answer("fixture~ref task")).toEqual([])
  // A reworded call is a new call.
  fake.state.items = [callItem({ digest: "d2", call: { options: ["x", "y"], recommended: 1 } })]
  expect(await answer("fixture~ref task")).toEqual([
    { taskId: "fixture~ref task", item: "plan:decision:one-constant", letter: "B", kind: "change" },
  ])
})

test("a Your call is found in a group and left alone when it is not the person's to answer now", async () => {
  const grouped = callItem({ id: "plan:decision:inner" })
  const fake = planApi({
    items: [
      {
        ...callItem({ id: "plan:group", call: undefined }),
        children: [grouped, callItem({ id: "plan:decision:done", state: "sent" })],
        count: 2,
      } as Item,
      callItem({ id: "plan:decision:plain", call: undefined }),
    ],
  })
  const answer = yourCallResponder("fixture", fake.api)
  expect((await answer("fixture~t")).map((a) => a.item)).toEqual(["plan:decision:inner"])

  for (const [stage, gate] of [
    ["discuss", { decision: "pending" }],
    ["plan", null],
    ["plan", { decision: "approved", settled: false }],
    ["plan", { decision: "pending", settled: true }],
  ] as const) {
    const quiet = planApi({ stage, gate, items: [callItem()] })
    expect(await yourCallResponder("fixture", quiet.api)("fixture~t")).toEqual([])
    expect(quiet.calls.some((c) => c.method === "POST")).toBe(false)
  }
})

test("a refused Your call answer is surfaced and retried, not recorded as delivered", async () => {
  const fake = planApi({ items: [callItem()] })
  const answer = yourCallResponder("fixture", fake.api)
  fake.refuse(400)
  await expect(answer("fixture~t")).rejects.toThrow("HTTP 400")
  fake.refuse(200)
  expect(await answer("fixture~t")).toHaveLength(1)
})

// ---------------------------------------------------------------------------- the verdict

test("the verdict of a shipped task: the oracle, the stage record, nothing to report", () => {
  const verdict = taskVerdict({
    stage: "shipped",
    entries: [...TASK_FILES.map(file), dir("reviews"), dir("records")],
    events: TASK_EVENTS,
  })
  expect(verdict).toMatchObject({
    taskFiles: true,
    taskFilesProblems: [],
    problems: [],
  })
  expect(verdict.stages.stageTimes.shipped).toBe("2026-10-09T10:36:00.000Z")
})

test("the verdict names an extra folder, a skipped step and a mis-ordered one", () => {
  const verdict = taskVerdict({
    stage: "shipped",
    entries: [...TASK_FILES.map(file), dir("drafts")],
    events: TASK_EVENTS.filter((e) => e.to !== "implement"),
  })
  expect(verdict.taskFiles).toBe(false)
  expect(verdict.problems).toEqual([
    "task files: unexpected folder drafts/",
    "steps never entered: implement",
  ])
  const swapped = taskVerdict({
    stage: "shipped",
    entries: TASK_FILES.map(file),
    events: TASK_EVENTS.map((e) => (e.to === "verify" ? { ...e, ts: T0 + 5 * minute } : e)),
  })
  expect(swapped.problems).toEqual(["stages entered out of order"])
})

test("a batch is answered focus after focus in one pass, and a pass has a limit", async () => {
  let left = 5
  const one = async () => (left > 0 ? { n: left-- } : null)
  expect(await answerAll(one, "t")).toEqual([{ n: 5 }, { n: 4 }, { n: 3 }, { n: 2 }, { n: 1 }])
  expect(await answerAll(one, "t")).toEqual([])
  let endless = 0
  expect(await answerAll(async () => ({ n: endless++ }), "t", 3)).toHaveLength(3)
})

// ---------------------------------------------------------------------------- the cost report

test("the cost report still reads a gate's logs folder holding the run's extra files", () => {
  const root = mkdtempSync(join(tmpdir(), "ql-gate-logs-"))
  try {
    const logs = join(root, "logs")
    mkdirSync(logs)
    // No session id in the streams: the lookup never leaves this folder (no real transcripts read).
    for (const name of ["plan-1.jsonl", "plan-10.jsonl", "plan-2.jsonl", "build-1.jsonl"])
      writeFileSync(join(logs, name), '{"type":"system"}\n')
    for (const name of ["events.ndjson", "stages.json", "cockpit.log"])
      writeFileSync(join(logs, name), "{}\n")
    expect(collect([], logs)).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("the gate fails a build whose `build done` was refused, or whose final review shows no files", async () => {
  const { readFileSync } = await import("node:fs")
  // The oracle matches the refusal the CLI really prints.
  expect(readFileSync(join(import.meta.dir, "../../src/core/next/implement.ts"), "utf8")).toContain(
    BUILD_NOT_READY,
  )
  const refused = `{"ok":false,"error":{"message":"${BUILD_NOT_READY}: 1 card(s) open, 0 Done means step(s) never ran green."}}`
  expect(
    buildProgressProblems({ sessionLogs: ["build start", refused], finalReviewFiles: 2 }),
  ).toEqual([JSON.parse(refused).error.message])
  // Every card ticked, one check still to run: the gate named it, and nothing on the checklist was late.
  const oneStep = refused.replace("1 card(s) open, 0 Done", "0 card(s) open, 1 Done")
  expect(buildProgressProblems({ sessionLogs: [oneStep], finalReviewFiles: 2 })).toEqual([])
  expect(buildProgressProblems({ sessionLogs: ["build done ok"], finalReviewFiles: 0 })).toEqual([
    "the final review's Code view listed no changed files",
  ])
  expect(buildProgressProblems({ sessionLogs: ["build done ok"], finalReviewFiles: 3 })).toEqual([])
  // A run that never reached the final review is not judged on its Code view.
  expect(buildProgressProblems({ sessionLogs: [], finalReviewFiles: null })).toEqual([])
})
