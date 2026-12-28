// Home's rows as data: which task, who asks, where it is in the three steps and whose move it is.
// The page draws these rows (home-sections.test.tsx and the browser specs check the drawing); here
// the words and the tone of each kind of row are checked without a browser.

import { afterAll, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { doneWords, needsRow, runningRow, sessionRow, stepOf } = await import(
  "../../src/ui/home-rows.ts"
)
const { forYouIn } = await import("../../src/ui/model.ts")

import type { PullRequestLife } from "../../src/core/ship/pr-words.ts"
import type { TaskSummary } from "../../src/ui/api.ts"

afterAll(() => unmountDom(rtl))

const H = 3_600_000
const NOW = 1_000 * H

const session = {
  agent: "claude-code",
  phase: "plan",
  state: "busy",
  heartbeat: NOW - 1_000,
  since: NOW - 3 * H,
  checkout: "/repo",
} as const

const planGate = (patch: Partial<TaskSummary> = {}) =>
  summary({
    id: "p~plan-gate",
    title: "Export audit log",
    stage: "plan",
    action: "review",
    waitingSince: NOW - 12 * 60_000,
    gate: { ...pendingGate("plan"), opened: NOW - 12 * 60_000 },
    session,
    ...patch,
  })

const NOTHING = {
  threads: 0,
  threadIds: [],
  failing: 0,
  changes: false,
  fixReady: false,
  left: false,
  since: null,
}

/** An open pull request with its checks still running; `waiting` is what waits on the person. */
const life = (waiting: PullRequestLife["waiting"]): PullRequestLife => ({
  url: "https://github.com/acme/web/pull/412",
  number: 412,
  state: "open",
  head: "abc",
  base: "main",
  branch: "feature/version",
  checks: [{ name: "CI · Linux", result: "running", detail: "in progress" }],
  threads: [],
  changesRequested: false,
  reviewers: [],
  stats: null,
  readAt: NOW,
  followed: true,
  waiting,
})

function rowsOf(tasks: TaskSummary[]) {
  const { items } = forYouIn({
    tasks,
    project: "",
    agent: "",
    now: NOW,
  })
  return items.map((item) => ({
    item,
    row: needsRow(item, { now: NOW, building: false }),
  }))
}

test("a task waits for your approval at the Plan: the move, the step and the agent beside the wait", () => {
  const [one] = rowsOf([planGate()])
  expect(one?.row).toMatchObject({
    testId: "home-task",
    step: "plan",
    tone: "you",
    move: "Review the Plan",
    work: "Complete · ready to approve",
    note: "12 min",
    agent: { id: "claude-code", name: "Claude Code" },
  })
  expect(one?.row.origin?.project).toBe("proj")
})

test("a saved review waits under Needs you as Review ready; while its agent fixes it, it does not", () => {
  const review = (patch: Partial<TaskSummary> = {}) =>
    summary({
      id: "p~review",
      title: "feat/average",
      type: "review",
      stage: "chat",
      reviewReady: true,
      session,
      ...patch,
    })
  const [one] = rowsOf([review()])
  expect(one?.row).toMatchObject({ tone: "you", move: "Review ready", work: "Saved" })
  const working = review({
    live: {
      signals: {
        agent: "claude-code",
        hook: { at: NOW - 1_000, event: "PreToolUse", words: "bun test started" },
        tool: { at: NOW - 1_000, words: "Running bun test" },
        transcript: NOW - 1_000,
        cli: null,
        question: null,
        process: "alive",
        end: null,
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    } as unknown as TaskSummary["live"],
  })
  expect(rowsOf([working])).toEqual([])
  expect(rowsOf([review({ reviewReady: undefined })])).toEqual([])
})

test("a task whose start time is unknown shows no waiting time", () => {
  const [one] = rowsOf([planGate({ waitingSince: undefined, created: 0 })])
  expect(one?.row.move).toBe("Review the Plan")
  expect(one?.row.note).toBeUndefined()
})

test("a status line begins like a sentence", () => {
  const task = summary({
    id: "p~impl",
    stage: "implement",
    session: { ...session, phase: "implement" },
  })
  const row = runningRow(task, { now: NOW, atWork: true })
  expect(row.work.charAt(0)).toBe(row.work.charAt(0).toUpperCase())
  expect(row.work).toBe("Building")
})

test("a working agent shows its ring, how long it runs and its last report; a quiet one says how long it has been quiet", () => {
  const task = summary({
    id: "p~impl",
    title: "Webhook retries",
    stage: "implement",
    session: { ...session, phase: "implement" },
  })
  const working = runningRow(task, { now: NOW, atWork: true })
  expect(working).toMatchObject({
    testId: "run-line",
    tone: "work",
    step: "implement",
    move: "Working",
    running: true,
  })
  expect(working.note).toBe("3 h")
  const quiet = runningRow(
    { ...task, session: { ...session, phase: "implement", heartbeat: NOW - 12 * 60_000 } },
    { now: NOW, atWork: true },
  )
  expect(quiet).toMatchObject({
    tone: "quiet",
    move: "Quiet",
    note: "No report for 12 min",
  })
  expect(quiet.running).toBeUndefined()
})

test("a task with nothing running says so, and an approved one with its pull request open is a finished row", () => {
  const task = summary({ id: "p~idle", stage: "implement", session: null })
  expect(runningRow(task, { now: NOW, atWork: false })).toMatchObject({
    tone: "wait",
    move: "Nothing running",
  })
  const shipped = summary({
    id: "p~pr",
    stage: "shipped",
    session,
    pullRequest: life(NOTHING),
  })
  // Approved reads as done: the pull request as the chip, what it does beside it.
  expect(doneWords(shipped, "PR #412")).toEqual({
    chip: "Pull request #412",
    state: "Checks running",
  })
  expect(stepOf(shipped)).toBe("verify")
})

test("a finished pull request review reads as reviewed, never as an approved or shipped change", () => {
  const review = summary({
    id: "p~review",
    stage: "shipped",
    factory: { id: "ql/pr-review-triage", name: "Pull request review", kind: "review" },
  } as Parameters<typeof summary>[0])
  expect(doneWords(review, "approved")).toEqual({ chip: null, state: "Reviewed" })
})

test("an approved task that has not landed is a finished row; its changes since the approval are a row of Needs you", () => {
  const landing = {
    state: "landing" as const,
    base: "main",
    branch: "feat/billing",
    approvedHead: "7d2c1e0b",
    since: [] as { sha: string; subject: string; files: number; added: number; removed: number }[],
  }
  const approved = summary({ id: "p~landing", stage: "shipped", session: null, landing })
  expect(doneWords(approved, "approved")).toEqual({
    chip: null,
    state: "Approved · not merged yet",
  })
  const changed = summary({
    id: "p~changed",
    stage: "shipped",
    session: null,
    landing: {
      ...landing,
      since: [{ sha: "3f2a1c0", subject: "Tweak", files: 1, added: 2, removed: 2 }],
    },
  })
  const [one] = rowsOf([changed])
  expect(one?.row).toMatchObject({
    tone: "you",
    move: "Approve change",
    work: "1 change since your approval",
  })
})

test("a pull request that waits on you is a row of Needs you that opens the pull request", () => {
  const task = summary({
    id: "p~pr-waits",
    title: "Add a --version flag",
    stage: "shipped",
    waitingSince: NOW - 25 * 60_000,
    session,
    pullRequest: life({
      threads: 2,
      threadIds: ["T1", "T2"],
      failing: 1,
      changes: false,
      fixReady: false,
      left: false,
      since: NOW - 25 * 60_000,
    }),
  })
  const [one] = rowsOf([task])
  expect(one?.row).toMatchObject({
    step: "verify",
    tone: "you",
    move: "Open the pull request",
    work: "Pull request #412 · 2 threads, 1 check failing",
  })
})

test("an App session's words replace the status line and its start is the run time", () => {
  const task = summary({ id: "p~app", stage: "plan", session: null })
  const row = runningRow(task, {
    now: NOW,
    atWork: true,
    session: { text: "Starting · answer here if it asks", since: NOW - 5 * 60_000 },
  })
  expect(row.work).toBe("Starting · answer here if it asks")
  expect(row.note).toBe("5 min")
})

test("a session open in the App says it has no task activity to report", () => {
  expect(
    sessionRow({
      taskId: "p~old",
      title: "Memory system full potential",
      agent: "codex",
      bound: true,
      status: "Session open in the App",
      tone: "wait",
      step: "implement",
    }),
  ).toMatchObject({
    testId: "managed-run-line",
    agent: { id: "codex", name: "Codex" },
    step: "implement",
    move: "Session open in the App",
    work: "Implement · last recorded task step",
    note: "No current task activity reported",
  })
  const unbound = sessionRow({
    taskId: "run-1",
    title: "Planning a new task",
    agent: "codex",
    bound: false,
    status: "Failed to start",
    tone: "stop",
    step: null,
  })
  expect(unbound).toMatchObject({ step: "plan", work: "Task not created yet", tone: "stop" })
  expect(unbound.note).toBeUndefined()
})

const stoppedTask = (end: { at: number; kind: string } | null) =>
  summary({
    id: "p~stopped",
    title: "Webhook retries",
    stage: "implement",
    waitingSince: NOW - 26 * H,
    live: {
      signals: {
        agent: "codex",
        process: "gone",
        transcript: NOW,
        hook: null,
        tool: null,
        end,
        cli: null,
        question: null,
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    } as never,
  })

test("an agent that stopped early is a red row that says its work is kept and offers to continue", () => {
  const [one] = rowsOf([stoppedTask(null)])
  expect(one?.row).toMatchObject({
    tone: "stop",
    step: "implement",
    move: "Continue",
    work: "Building",
    note: "Stopped early · work kept",
  })
})

test("a session the person ended keeps its Resume words", () => {
  const [one] = rowsOf([stoppedTask({ at: NOW - H, kind: "session-end" })])
  expect(one?.row).toMatchObject({
    tone: "stop",
    move: "Continue Codex",
    work: "Stopped · building",
    note: "26 h",
  })
})

// A Chat by what its hooks report (S7): no steps, the agent's own line, and whose move it is.
const chatSignals = (patch: Record<string, unknown> = {}) =>
  ({
    agent: "claude-code",
    session: "s1",
    process: "alive",
    transcript: NOW - 2_000,
    hook: { at: NOW - 5_000, event: "PostToolUse", words: "" },
    tool: null,
    end: null,
    cli: null,
    question: null,
    agents: [],
    ...patch,
  }) as never
const chatTask = (patch: Record<string, unknown> = {}, id = "c") =>
  summary({
    id,
    type: "chat",
    stage: "chat",
    title: "Usage export skips archived accounts",
    waitingSince: NOW - 4 * 60_000,
    session: { ...session, phase: "chat" },
    live: { signals: chatSignals(patch), progress: null, needs: [], refusal: null, question: null },
  })

test("a Chat that needs you says Answer, with the agent and what it asks, and has no step bar", () => {
  const [one] = rowsOf([
    chatTask({
      end: { at: NOW - 4 * 60_000, kind: "permission" },
      hook: { at: NOW - 4 * 60_000, event: "Notification", words: "" },
      transcript: NOW - 4 * 60_000,
      tool: { at: NOW - 4 * 60_000 - 1_000, words: "Running bun test services/reports" },
    }),
  ])
  expect(one?.row).toMatchObject({
    tone: "you",
    step: "chat",
    move: "Answer Claude Code",
    work: "Needs you · run bun test services/reports?",
    note: "4 min",
    agent: { name: "Claude Code" },
  })
})

test("a Chat that stopped early says Continue; the Stopped one is not a row", () => {
  const [early] = rowsOf([chatTask({ process: "gone" })])
  expect(early?.row).toMatchObject({
    tone: "stop",
    step: "chat",
    move: "Continue",
    note: "Stopped early · work kept",
  })
  expect(
    rowsOf([chatTask({ process: "gone", end: { at: NOW - H, kind: "session-end" } })]),
  ).toEqual([])
})

test("a Chat in the Running list is working or has the turn, and says which in the agent's own line", () => {
  expect(runningRow(chatTask(), { now: NOW, atWork: true })).toMatchObject({
    step: "chat",
    tone: "work",
    move: "Working",
    running: true,
  })
  expect(
    runningRow(
      chatTask({
        end: { at: NOW - 9_000, kind: "turn-end" },
        hook: { at: NOW - 9_000, event: "Stop", words: "" },
        transcript: NOW - 9_000,
      }),
      {
        now: NOW,
        atWork: true,
      },
    ),
  ).toMatchObject({ step: "chat", tone: "done", move: "Your turn", work: "Your turn · now" })
})

test("an approved Plan waiting for its build is drawn at Implement, and its move starts the build", () => {
  const [one] = rowsOf([
    summary({
      id: "p~start",
      title: "Search filters",
      stage: "implement",
      action: "implement",
      waitingSince: NOW - H,
      session,
    }),
  ])
  expect(one?.row).toMatchObject({
    step: "implement",
    move: "Start the build",
    work: "Plan approved · nothing builds until you start it",
  })
  expect(one?.item.action.route).toMatchObject({ view: "task" })
})

for (const compact of [false, true])
  test(`an approved outside ${compact ? "compact" : "keep"} route keeps its shared status on Home`, () => {
    const [one] = rowsOf([
      summary({
        id: "p~outside-start",
        title: "Outside build",
        stage: "implement",
        action: "implement",
        waitingSince: NOW - H,
        session,
        start: {
          where: "here",
          route: true,
          agent: "claude-code",
          ...(compact ? { compact: true } : {}),
        },
      }),
    ])
    expect(one?.row).toMatchObject({ step: "implement", move: "Open the task" })
    expect(one?.row.work).toContain(
      compact ? "building in Claude Code" : "Claude Code builds it next, in its own window",
    )
    expect(one?.item.action.route).toMatchObject({ view: "task" })
  })

test("Home lists the action available now while the lead keeps working", () => {
  const listed = (task: TaskSummary) =>
    forYouIn({ tasks: [task], project: "", agent: "", now: NOW }).items.length
  const question = {
    number: 1,
    text: "Which account should I use?",
    ahead: null,
    gate: null,
    front: false,
    stopped: null,
  }
  const live = { question: null, signals: null, progress: null, needs: [], refusal: null }
  const verify = summary({ stage: "verify", verifyMode: "asked", session, live })
  expect(listed(verify)).toBe(0)
  for (const stage of ["plan", "implement", "verify"] as const) {
    const working = { ...verify, stage, session: { ...session, phase: stage } }
    expect(listed(working)).toBe(0)
    expect(listed({ ...working, live: { ...live, question } })).toBe(1)
  }
  expect(listed(planGate())).toBe(1)
  expect(
    listed(planGate({ action: null, gate: { ...pendingGate("plan"), decision: "approved" } })),
  ).toBe(0)
  expect(
    listed({ ...verify, verifyMode: "yours", action: "final", gate: pendingGate("final") }),
  ).toBe(1)
})

test("an approval without a Plan asks for the Plan, not for the approval", () => {
  const gate = { ...pendingGate("plan"), opened: NOW - 12 * 60_000, unwritten: true as const }
  const [one] = rowsOf([planGate({ gate })])
  expect(one?.row).toMatchObject({ move: "Ask for the Plan", work: "Plan not written yet" })
})

test("an open question or a permission comes before the approval's own words", () => {
  const asked = {
    ...{ number: 1, text: "What happens at the limit?", ahead: 0, gate: null, settles: [] },
    ...{ front: false, stopped: null },
  }
  const live = (patch: object) =>
    ({ signals: null, progress: null, needs: [], refusal: null, question: null, ...patch }) as never
  const answer = { move: "Answer 1 question", work: "The approval waits for your answer" }
  expect(rowsOf([planGate({ live: live({ question: asked }) })])[0]?.row).toMatchObject(answer)
  const built = { stage: "verify", action: "final", verifyMode: "yours" } as const
  const verify = (patch: Partial<TaskSummary>) =>
    rowsOf([planGate({ ...built, gate: { ...pendingGate("final"), opened: NOW }, ...patch })])[0]
  expect(verify({})?.row).toMatchObject({ move: "Review the change", work: "Built and verified" })
  // A change being proven again is the agents' work: the review stays open on its own page. Nobody at
  // work on it, and it waits for the person as before.
  expect(
    verify({ verifyMode: "rechecking", live: live({ signals: chatSignals() }) }),
  ).toBeUndefined()
  expect(verify({ verifyMode: "rechecking" })?.row).toMatchObject({
    move: "Review the change",
    work: "Changed since the review",
  })
  expect(verify({ live: live({ question: asked }) })?.row).toMatchObject(answer)
  const signals = chatSignals({
    tool: { at: NOW - 1_000, words: "Running bun test" },
    end: { at: NOW - 1_000, kind: "permission" },
  })
  const waiting = verify({ live: live({ signals }) })
  expect(waiting?.row).toMatchObject({ move: "Answer Claude Code", work: "Command approval" })
  expect(waiting?.item.action.label).toBe("Open")
})
