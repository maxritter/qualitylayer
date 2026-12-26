// The one list of a stage, per kind of stage: its rows come from QualityLayer's records, several can
// be in work at once, and nothing reads as running, passed or red that no record says.

import { describe, expect, test } from "bun:test"
import type { CheckProgress } from "../../src/core/check-progress.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import type { LaneRow } from "../../src/core/pages/lanes.ts"
import type { PullRequestLife } from "../../src/core/ship/pr-words.ts"
import { RED_ON_BASE } from "../../src/core/stop/facts-words.ts"
import type {
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../src/factory-contracts.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { demoTask } from "../../src/ui/demo/task/index.ts"
import { doneWords, endWords, type StageItem } from "../../src/ui/steps/progress/items.ts"
import type { StagePlace } from "../../src/ui/steps/progress/place.ts"
import { progressMeta } from "../../src/ui/steps/progress/progress-meta.ts"
import { pullRequestItems } from "../../src/ui/steps/progress/pull-request-items.ts"
import { stageItemsOf } from "../../src/ui/steps/progress/stage-items.ts"

const NOW = Date.now()
const MIN = 60_000

const signals = (patch: object = {}) => ({
  sessionId: "s1",
  agent: "claude-code",
  process: "alive",
  hook: { event: "PostToolUse", at: NOW - 1_000, words: "Edited a.ts" },
  transcript: NOW - 1_000,
  cli: null,
  question: null,
  tool: null,
  ask: null,
  end: null,
  agents: [],
  ...patch,
})

/** A task whose agent works now, or has stopped. */
function working(moment: Parameters<typeof demoTask>[0], patch: object = {}): TaskDetail {
  const task = demoTask(moment, NOW)
  return {
    ...task,
    action: null,
    question: null,
    helpers: [],
    checkProgress: [],
    live: { ...task.live, needs: [], question: null, signals: signals() },
    ...patch,
  } as unknown as TaskDetail
}

const place = (surface: StagePlace["surface"], step: StagePlace["step"]): StagePlace => ({
  surface,
  step,
  stage: null,
  run: null,
  attempt: undefined,
  stop: null,
})
const BUILD = place("build", "implement")
const VERIFY = place("verify", "verify")

const states = (items: readonly StageItem[]) =>
  items.map(({ title, state }) => `${title}: ${state}`)
const row = (items: readonly StageItem[], title: string) =>
  items.find((item) => item.title === title) as StageItem

// ---------------------------------------------------------------- the build

const card = (id: string, patch: object = {}) => ({
  id,
  title: `Task ${id} headline`,
  checked: false,
  state: "open",
  objective: "",
  files: [{ path: `src/${id}.ts`, mark: "", note: "" }],
  testFirst: null,
  dod: [],
  proof: null,
  design: [],
  owner: null,
  userAction: null,
  ...patch,
})

const slice = (n: number, tasks: object[], patch: object = {}) => ({
  n,
  title: `Step ${n} takeaway`,
  summary: `What step ${n} does.`,
  validation: "",
  commit: null,
  tasks,
  ...patch,
})

const building = (slices: object[], patch: Record<string, unknown> = {}) => {
  const base = working("now")
  const { builder = null, activeSlices, ...rest } = patch
  return {
    ...base,
    timeline: { ...base.timeline, slices, builder },
    live: { ...base.live, progress: { activeSlices } },
    ...rest,
  } as unknown as TaskDetail
}

describe("the build", () => {
  const done = { checked: true, state: "done" }
  const slices = [
    slice(1, [card("T1", done), card("T2", done)]),
    slice(2, [
      card("T3", { state: "building", started: NOW - 18 * MIN }),
      card("T4", { state: "building", started: NOW - 30 * MIN }),
    ]),
    slice(3, [card("T5", { state: "building", started: NOW - 5 * MIN })]),
    slice(4, [card("T6")]),
  ]

  test("two steps work at once, each since its first open card", () => {
    const { title, items } = stageItemsOf(
      building(slices, {
        activeSlices: [2, 3],
        builder: { task: "T3", line: "the test first", at: NOW },
      }),
      BUILD,
      NOW,
    )
    expect(title).toBe("Steps")
    expect(items.map((item) => item.state)).toEqual(["done", "working", "working", "waiting"])
    expect(items.map((item) => endWords(item, NOW))).toEqual([
      "",
      "working · 30 min",
      "working · 5 min",
      "",
    ])
    expect(doneWords(items)).toBe("1 of 4")
    // The builder's own line stands with the card it named.
    expect(items[1]?.detail?.parts?.map(({ line }) => line)).toEqual(["the test first", undefined])
  })

  test("without fresh reports the step the builder last named is the one in work", () => {
    const task = building(slices, { builder: { task: "T5", line: "", at: NOW } })
    expect(stageItemsOf(task, BUILD, NOW).items.map((item) => item.state)).toEqual([
      "done",
      "waiting",
      "working",
      "waiting",
    ])
  })

  test("a finished step counts the changed files its cards name, before any commit", () => {
    const task = building(slices, { changedFiles: ["src/T1.ts", "src/T2.ts", "src/T5.ts"] })
    const [first, second] = stageItemsOf(task, BUILD, NOW).items
    expect(first?.code).toEqual({ slice: 1, files: 2 })
    expect(second?.code).toBeUndefined()
    const committed = building([slice(1, [card("T1", done)], { filesChanged: 18 })])
    expect(stageItemsOf(committed, BUILD, NOW).items[0]?.code?.files).toBe(18)
  })

  test("a stopped session works on nothing", () => {
    const stopped = signals({ process: "gone", end: { kind: "crash", at: NOW - 60 * MIN } })
    const base = building(slices, { activeSlices: [2, 3] })
    const task = { ...base, live: { ...base.live, signals: stopped } } as unknown as TaskDetail
    const { items } = stageItemsOf(task, BUILD, NOW)
    expect(items.some((item) => item.state === "working")).toBe(false)
    expect(items.flatMap((i) => i.detail?.parts ?? []).some((p) => p.state === "working")).toBe(
      false,
    )
  })

  test("a step without its name yet is not a row, nor is a card", () => {
    const { items } = stageItemsOf(
      building([
        slice(1, [card("T1"), card("T2", { title: "`T2`" })]),
        slice(2, [card("T3")], { title: "Slice 2" }),
      ]),
      BUILD,
      NOW,
    )
    expect(items).toHaveLength(1)
    expect(items[0]?.detail?.parts).toHaveLength(1)
  })
})

// ---------------------------------------------------------------- a factory's checks and reviews

const record = (
  stepId: string,
  patch: Partial<ComponentCheckRecord> = {},
): ComponentCheckRecord => ({
  stepId,
  component: null,
  componentDigest: null,
  point: "suite",
  resultFormat: "ql-check-result/v1",
  outcome: "passed",
  exitCode: 0,
  summary: "",
  durationMs: 1,
  findings: [],
  findingsDropped: 0,
  notChecked: [],
  candidateDigest: "c",
  ...patch,
})

const finding = (id: string) => ({
  id,
  severity: "high" as const,
  classification: "unambiguous" as const,
  message: `Finding ${id}`,
  file: "src/a.ts",
  startLine: 4,
  endLine: 4,
})

function factory(
  stagePatch: Partial<FactoryStageDef>,
  attemptPatch: Partial<StageAttemptRecord> = {},
  runPatch: Partial<ResolvedFactoryRun> = {},
): { place: StagePlace; run: ResolvedFactoryRun } {
  const stage = {
    id: "prove",
    displayName: "Prove",
    surface: "checks",
    worker: "builder",
    gates: {},
    gateOrder: [],
    to: [],
    ...stagePatch,
  } as unknown as FactoryStageDef
  const attempt = {
    attemptId: "a1",
    stageId: "prove",
    surface: stage.surface,
    visit: 1,
    status: "running",
    workerId: "builder",
    startedAt: NOW - 10 * MIN,
    endedAt: null,
    gates: [],
    candidate: null,
    telemetry: { checkOutcomes: {} },
    ...attemptPatch,
  } as unknown as StageAttemptRecord
  const run = {
    factoryId: "acme/delivery",
    status: "running",
    executingStageId: "prove",
    executingAttemptId: "a1",
    bindings: { builder: { resolvedAgent: "codex" } },
    attempts: [attempt],
    pinnedSpec: {
      kind: "task",
      blueprint: { stages: { prove: stage }, stageOrder: ["prove"] },
      reviews: { data: { id: "data", kind: "design", label: "Data review" } },
      suites: {
        all: {
          id: "all",
          steps: [
            { id: "types", kind: "custom", label: "Types" },
            { id: "tests", kind: "builtin", use: "project-checks", label: "Tests" },
            { id: "load", kind: "custom", label: "Load test" },
          ],
        },
      },
    },
    ...runPatch,
  } as unknown as ResolvedFactoryRun
  return { run, place: { surface: stage.surface, step: "verify", stage, run, attempt, stop: null } }
}

describe("a stage of checks", () => {
  const at = (attempt?: Partial<StageAttemptRecord>, runPatch?: Partial<ResolvedFactoryRun>) =>
    factory({ suite: "all" }, attempt, runPatch)

  test("every check stands there from the start and changes one by one", () => {
    const { place: here, run } = at()
    const running = { scope: "all", running: true, files: { done: 12, total: 40 } } as CheckProgress
    const task = working("verify-checking", {
      factoryRun: run,
      checkProgress: [running],
      suiteProgress: {
        attemptId: "a1",
        pid: 1,
        steps: {
          types: { started: NOW - 3 * MIN, ended: NOW, outcome: "passed" },
          tests: { started: NOW - 2 * MIN },
        },
      },
    })
    const { title, items } = stageItemsOf(task, here, NOW)
    expect(title).toBe("Checks")
    expect(states(items)).toEqual(["Types: done", "Tests: working", "Load test: waiting"])
    expect(endWords(row(items, "Tests"), NOW)).toBe("running · 2 min · 12 of 40 test files")
  })

  test("the live file of another round says nothing, and before a suite runs nothing is in work", () => {
    const { place: here, run } = at({ attemptId: "a2" }, { executingAttemptId: "a2" })
    const task = working("verify-checking", {
      factoryRun: run,
      suiteProgress: { attemptId: "a1", pid: 1, steps: { types: { started: NOW } } },
    })
    expect(stageItemsOf(task, here, NOW).items.map((item) => item.state)).toEqual([
      "waiting",
      "waiting",
      "waiting",
    ])
  })

  const failed = {
    checkRecords: [
      record("types"),
      record("tests", { outcome: "failed", findings: [finding("1"), finding("2"), finding("3")] }),
      record("load", { outcome: "unavailable", reason: "k6 is not installed. Install it." }),
    ],
  }

  test("a failure says so on its closed row, and reads as being fixed while agents are on it", () => {
    const { place: here, run } = at({ ...failed, status: "failed" }, { executingStageId: "build" })
    const task = working("now", { factoryRun: run })
    const fixing = stageItemsOf(task, here, NOW).items
    expect(endWords(row(fixing, "Tests"), NOW)).toBe("being fixed · 3 findings")
    expect(row(fixing, "Tests").detail?.findings).toHaveLength(3)
    // Not run is never a pass, and never being fixed.
    expect(endWords(row(fixing, "Load test"), NOW)).toBe("Not run · k6 is not installed")

    const idle = { ...task, session: null, live: undefined } as TaskDetail
    expect(endWords(row(stageItemsOf(idle, here, NOW).items, "Tests"), NOW)).toBe(
      "Failed · 3 findings",
    )
  })

  test("out of rounds, or in an earlier round, a failure is not being fixed", () => {
    const blocked = at(
      { ...failed, status: "blocked-recovery" },
      { status: "waiting-human" as ResolvedFactoryRun["status"] },
    )
    blocked.place.stage = {
      ...(blocked.place.stage as FactoryStageDef),
      to: [{ stage: "build", fact: "suite.failed" }] as never,
    }
    ;(blocked.run.pinnedSpec.blueprint.stages as Record<string, FactoryStageDef>).prove =
      blocked.place.stage
    const task = working("verify-checking", { factoryRun: blocked.run })
    expect(row(stageItemsOf(task, blocked.place, NOW).items, "Tests").state).toBe("failed")

    const early = at({ ...failed, status: "failed" })
    const next = { ...(early.place.attempt as StageAttemptRecord), attemptId: "a2" }
    const run = { ...early.run, attempts: [...early.run.attempts, next], executingAttemptId: "a2" }
    const later = working("verify-checking", { factoryRun: run })
    expect(row(stageItemsOf(later, { ...early.place, run }, NOW).items, "Tests").state).toBe(
      "failed",
    )
  })

  test("a row keeps its key when its result changes, so an open one stays open", () => {
    const before = at()
    const after = at(failed)
    const keys = (from: ReturnType<typeof at>) =>
      stageItemsOf(working("verify-checking", { factoryRun: from.run }), from.place, NOW).items.map(
        (item) => item.key,
      )
    expect(keys(before)).toEqual(keys(after))
  })
})

test("a stage of reviews names each reviewer's agent once it reads or has read", () => {
  const handed = { reviewAssignments: [{ id: "r1", reviewId: "data", at: NOW - 4 * MIN }] as never }
  const read = (attempt: Partial<StageAttemptRecord>) => {
    const { place: here, run } = factory({ surface: "reviews", parallel: ["data"] }, attempt)
    return stageItemsOf(working("verify-checking", { factoryRun: run }), here, NOW)
  }
  expect(read({}).title).toBe("Reviews")
  expect(read({}).items[0]).toMatchObject({ title: "Data review", state: "waiting" })
  expect(read({}).items[0]?.agent).toBeUndefined()
  expect(read(handed).items[0]).toMatchObject({ state: "working", agent: "codex" })
  const said = record("data", { point: "review", reason: "The index is missing. Add it." })
  const item = read({ checkRecords: [said] }).items[0]
  expect(item).toMatchObject({ state: "done", agent: "codex", gist: "The index is missing" })
  expect(item?.detail?.text).toContain("Add it")
})

// ---------------------------------------------------------------- Verify

const entered = NOW - 3 * MIN
const LANES: LaneRow[] = [
  { id: "checks", who: "QualityLayer itself · no agent", state: "waiting", result: "" },
  { id: "security", who: "a fresh agent", state: "done", result: "done · 1 medium fixed" },
  { id: "judge", who: "Claude Code · Opus 5.6", state: "waiting", result: "" },
  { id: "second", who: "Codex · GPT-6.1 Sol", state: "waiting", result: "" },
  { id: "fix", who: "the build session", state: "waiting", result: "" },
]
const checking = (patch: object = {}) => {
  const { verifyActivity: _earlier, ...task } = working("verify-checking")
  return {
    ...task,
    verifyLanes: LANES,
    events: [{ ts: entered, from: "implement", to: "verify" }],
    ...patch,
  } as unknown as TaskDetail
}
const failedAt = (ts: number) => ({ ts, event: "verify_result", passed: false })
const project = (patch: object = {}) =>
  ({
    scope: "all",
    running: true,
    started: entered,
    updated: NOW,
    files: { done: 12, total: 24 },
    command: "bun test",
    i: 1,
    of: 3,
    ...patch,
  }) as unknown as CheckProgress

describe("Verify", () => {
  const items = (task: TaskDetail, at = VERIFY) => stageItemsOf(task, at, NOW).items

  test("lists what runs; the fix round stands there only once there was one", () => {
    expect(states(items(checking()))).toEqual([
      "Project checks: waiting",
      "Security review: done",
      "Independent review: waiting",
      "Second opinion: waiting",
    ])
    expect(endWords(row(items(checking()), "Security review"), NOW)).toBe("1 medium fixed")
  })

  test("a running check reports its files; one that waits for the lock is not running", () => {
    const running = row(items(checking({ checkProgress: [project()] })), "Project checks")
    expect(endWords(running, NOW)).toBe("running · 3 min · 12 of 24 test files")
    const queued = checking({ checkProgress: [project({ queued: true })] })
    expect(row(items(queued), "Project checks").state).toBe("waiting")
  })

  test("a report from the build is not Verify's progress", () => {
    const report = { task: "T1", step: "implement", at: entered - 10, line: "Writing the feature" }
    expect(JSON.stringify(items(checking({ taskProgress: report })))).not.toContain("Writing")
  })

  test("a check red before this change is not being fixed; one of the task's own beside it is", () => {
    const failed = (command: string) => ({ command, exit: 1, outcome: "failed" as const })
    const red = [{ name: "npm run build", why: RED_ON_BASE }]
    const verify = { ...demoTask("verify-red", NOW).stops?.verify, facts: { red } }
    const at = (commands: object[]) =>
      row(
        items(
          checking({
            verifyLanes: LANES.filter(({ id }) => id !== "checks"),
            verifyActivity: { projectChecks: { at: entered, commands } },
            stops: { verify },
          }),
        ),
        "Project checks",
      )
    const known = at([failed("npm run build")])
    expect(known.state).toBe("done")
    expect(endWords(known, NOW)).toBe("1 check red before this change")
    expect(endWords(at([failed("npm run build"), failed("npm test")]), NOW)).toContain(
      "being fixed",
    )
  })

  test("while a question holds the next round, the round is the last that ran", () => {
    const events = [
      { ts: entered, from: "implement", to: "verify" },
      failedAt(entered + 1),
      failedAt(entered + 2),
      { event: "verify_exit", ts: entered + 3 },
    ]
    expect(progressMeta(checking({ events, verifyMode: "asked" }), VERIFY, NOW)).toContain(
      "round 2",
    )
    const more = [...events, { event: "fix_round_asked", ts: entered + 4 }]
    expect(progressMeta(checking({ events: more, verifyMode: "fixing" }), VERIFY, NOW)).toContain(
      "round 3",
    )
  })

  test("while a fix round runs a failed check is being fixed; the recheck is not a row of its own", () => {
    const lanes = LANES.map((lane) =>
      lane.id === "checks"
        ? { ...lane, state: "fail" as const, result: "failed · 3 failed · 369 passed" }
        : lane,
    )
    const task = checking({
      verifyLanes: lanes,
      verifyMode: "fixing",
      events: [{ ts: entered, from: "implement", to: "verify" }, failedAt(entered + 1)],
    })
    const rows = items(task)
    expect(endWords(row(rows, "Project checks"), NOW)).toBe("being fixed · 3 failed · 369 passed")
    expect(row(rows, "Fix round").state).toBe("working")
    expect(progressMeta(task, VERIFY, NOW)).toMatch(
      /^Checking since (\d+ \w+, )?\d\d:\d\d · round 2 · you are not needed$/,
    )
    // The reviewer at work again ends the fix round, whatever the mode still says.
    const judging = checking({
      ...task,
      verifyLanes: lanes.map((lane) =>
        lane.id === "judge" ? { ...lane, state: "running" as const } : lane,
      ),
    })
    expect(row(items(judging), "Fix round").state).toBe("done")
    expect(row(items(judging), "Independent review").state).toBe("working")
  })

  test("scans that did not run are never passed, and nothing works once Verify is over", () => {
    const lanes: LaneRow[] = [
      {
        id: "scans",
        who: "QualityLayer",
        state: "done",
        result: "2 scans not run: not installed",
        notRun: "2 scans not run: not installed",
      },
      { id: "judge", who: "a fresh agent", state: "running", result: "running · point 3 of 12" },
    ]
    const over = checking({ verifyLanes: lanes, verifyMode: "yours" })
    expect(row(items(over), "Security scans").state).toBe("not-run")
    expect(row(items(over), "Security scans").gist).toContain("qualitylayer quality setup")
    expect(row(items(over), "Independent review").state).toBe("done")
  })

  test("what the line above counts as not run is in the list it opens, each once", () => {
    const facts = {
      notRun: [
        { name: "Secrets", why: "not installed" },
        { name: "Code health", why: "Qlty is not installed" },
        { name: "Second opinion", why: "no other coding agent is installed" },
      ],
    }
    const at = { ...VERIFY, stop: { proof: [], facts } as never }
    const lanes: LaneRow[] = [
      {
        id: "scans",
        who: "QualityLayer",
        state: "done",
        result: "1 scan not run: not installed",
        notRun: "1 scan not run: not installed",
      },
    ]
    const listed = items(checking({ verifyLanes: lanes, verifyMode: "yours" }), at)
    expect(listed.filter(({ state }) => state === "not-run").map(({ title }) => title)).toEqual([
      "Security scans",
      "Code health",
      "Second opinion",
    ])
    expect(row(listed, "Code health").gist).toContain("qualitylayer quality setup")
    // Its own lane says it already: no second row.
    const second: LaneRow = { id: "second", who: "Codex", state: "fail", result: "failed" }
    const both = items(checking({ verifyLanes: [...lanes, second], verifyMode: "yours" }), at)
    expect(both.filter(({ title }) => title === "Second opinion")).toHaveLength(1)
  })

  test("the reviewer's row opens to the points it rules on", () => {
    const proof = [
      { point: 1, title: "It counts once", state: "proven" },
      { point: 2, title: "It never counts twice", state: "checking" },
    ] as never
    const lanes = LANES.map((lane) =>
      lane.id === "judge" ? { ...lane, state: "running" as const } : lane,
    )
    const at = { ...VERIFY, stop: { proof } as never }
    const judge = row(items(checking({ verifyLanes: lanes }), at), "Independent review")
    expect(judge.detail?.parts?.map((part) => part.state)).toEqual(["done", "working"])
  })

  test("a factory's own checks and reviews stand in place of the one row for checks and scans", () => {
    const { place: here, run } = factory(
      { surface: "verify", suite: "all", parallel: ["data"] },
      { checkRecords: [record("types")] },
    )
    expect(states(items(checking({ factoryRun: run }), here))).toEqual([
      "Types: done",
      "Tests: waiting",
      "Load test: waiting",
      "Security review: done",
      "Independent review: waiting",
      "Second opinion: waiting",
      "Data review: waiting",
    ])
  })
})

// ---------------------------------------------------------------- the others

test("a Plan being written shows the agent's own list, then its helpers", () => {
  const todo = {
    at: NOW,
    items: [
      { text: "Read the code", state: "done" },
      { text: "Draw the page", state: "now" },
    ],
  }
  const base = working("now", { stage: "plan" })
  const task = {
    ...base,
    live: { ...base.live, signals: signals({ todo }) },
    helpers: [
      {
        id: "h1",
        role: "research",
        state: "running",
        started: NOW - 6 * MIN,
        line: "Reads",
        at: NOW,
        label: null,
      },
    ],
  } as unknown as TaskDetail
  const { title, items } = stageItemsOf(task, place("plan", "plan"), NOW)
  expect(title).toBe("Steps")
  expect(items.map((item) => item.state)).toEqual(["done", "working", "working"])
  expect(endWords(items[2] as StageItem, NOW)).toBe("working · 6 min")
})

test("a review of a change shows how far it is, and checks nobody ran are not passed", () => {
  const review = (progress: object) =>
    stageItemsOf(
      working("now", {
        type: "review",
        stage: "chat",
        reviewOnly: { start: null, record: null, progress },
      }),
      place("review", "verify"),
      NOW,
    ).items
  expect(states(review({ stage: "read", checks: null, points: [] }))).toEqual([
    "Read the change: working",
    "Checks: waiting",
    "Fresh reviewer: waiting",
  ])
  const last = review({
    stage: "reviewer",
    checks: null,
    points: [{ id: "P1", text: "It counts" }],
  })
  expect(last.map((item) => item.state)).toEqual(["done", "not-run", "working"])
  expect(last[2]?.detail?.parts?.[0]?.title).toBe("It counts")
})

test("a saved review keeps its checks, with what did not run", () => {
  const checks = [
    { name: "bun test", result: "passed", detail: "418 tests" },
    { name: "tsc", result: "failed", detail: "2 errors" },
  ]
  const task = working("now", {
    type: "review",
    stage: "chat",
    reviewOnly: { start: null, record: { checks }, progress: null },
  })
  const notRun = [{ name: "Fresh reviewer", why: "none was available" }]
  const at = { ...place("review", "verify"), stop: { facts: { notRun } } } as never
  const { title, items } = stageItemsOf(task, at, NOW)
  expect(title).toBe("Checks")
  expect(items.map((item) => [item.title, item.state, item.gist])).toEqual([
    ["bun test", "done", "418 tests"],
    ["tsc", "failed", "2 errors"],
    ["Fresh reviewer", "not-run", "none was available"],
  ])
})

describe("the open pull request", () => {
  const life = (patch: object = {}) =>
    ({
      state: "open",
      url: "https://github.com/acme/web/pull/412",
      number: 412,
      checks: [
        { name: "lint", result: "passed", detail: "" },
        {
          name: "test",
          result: "failed",
          detail: "https://ci.example/1",
          summary: "2 tests failed",
        },
        { name: "build", result: "running", detail: "" },
      ],
      threads: [],
      reviewers: [{ name: "Anna", state: "approved" }],
      changesRequested: false,
      waiting: {
        threads: 0,
        threadIds: [],
        failing: 1,
        changes: false,
        fixReady: false,
        left: false,
      },
      ...patch,
    }) as unknown as PullRequestLife
  const thread = (id: string, patch: object = {}) => ({
    id,
    path: "src/billing/meter.ts",
    line: 12,
    by: "Ben",
    text: "Why twice?",
    url: "https://github.com/c/1",
    ...patch,
  })

  test("checks that failed come first and open to their log", () => {
    const items = pullRequestItems(life())
    expect(states(items)).toEqual([
      "test: failed",
      "build: working",
      "lint: done",
      "Anna approved: done",
    ])
    expect(items[0]?.detail).toMatchObject({
      text: "2 tests failed",
      link: { label: "Read the log" },
    })
  })

  test("a check the agent's watch is fixing is calm", () => {
    const watch = { state: "fixing", failing: ["test"], attempt: 1, max: 3 }
    const items = pullRequestItems(life({ watch }))
    expect(states(items).slice(0, 2)).toEqual([
      "Fixing test · attempt 1 of 3: working",
      "test: fixing",
    ])
  })

  test("a comment that waits is not listed twice; a held one can be handed over", async () => {
    const threads = [thread("t1"), thread("t2"), thread("t3", { outside: true, heldBy: "Mallory" })]
    const waiting = { ...life().waiting, threads: 1, threadIds: ["t1"] }
    const handed: string[] = []
    const items = pullRequestItems(life({ threads, waiting }), async (id) => {
      handed.push(id)
    })
    expect(items.map((item) => item.key).filter((key) => /t\d$/.test(key))).toEqual([
      "held-t3",
      "thread-t2",
    ])
    const held = items.find((item) => item.key === "held-t3")
    expect(held?.gist).toBe("held for you")
    expect(held?.detail?.text).toContain("Mallory cannot write to this repository")
    await held?.detail?.action?.run()
    expect(handed).toEqual(["t3"])
  })

  test("a merged pull request has no list", () => {
    expect(pullRequestItems(life({ state: "merged" }))).toEqual([])
  })
})

describe("the line under the title", () => {
  test("since when, and that nobody is needed", () => {
    const events = [{ ts: NOW - 40 * MIN, from: "plan", to: "implement" }]
    expect(progressMeta(working("now", { events }), BUILD, NOW)).toMatch(
      /^Building since (\d+ \w+, )?\d\d:\d\d · you are not needed$/,
    )
  })

  test("an App session on its way is an agent that starts, not nobody", () => {
    const events = [{ ts: NOW - MIN, from: "plan", to: "implement" }]
    const task = working("now", { events, session: null, live: undefined, helpers: [] })
    expect(progressMeta(task, BUILD, NOW)).toStartWith("Nobody works on it now")
    expect(progressMeta(task, BUILD, NOW, true)).toBe("The agent is starting")
  })

  test("a question that waits is never beside the words that nobody is needed", () => {
    const events = [{ ts: NOW - 40 * MIN, from: "plan", to: "implement" }]
    const asks = working("now", { events, question: { id: "q" } as TaskDetail["question"] })
    expect(progressMeta(asks, BUILD, NOW)).not.toContain("you are not needed")
  })

  test("an open prerequisite is never beside the words that nobody is needed", () => {
    const events = [{ ts: NOW - 40 * MIN, from: "plan", to: "implement" }]
    const { live } = demoTask("impl-need", NOW)
    const task = working("impl-need", { events, live: { ...live, signals: signals() } })
    expect(resolveTaskAttention(task, NOW)?.kind).toBe("verify-need")
    expect(progressMeta(task, BUILD, NOW)).toMatch(/^Building since (\d+ \w+, )?\d\d:\d\d$/)
  })

  test("a stage that is over says how long it took, and one ahead that it has not started", () => {
    const events = [
      { ts: NOW - 100 * MIN, from: "plan", to: "implement" },
      { ts: NOW - 10 * MIN, from: "implement", to: "verify" },
    ]
    const task = working("verify-checking", { events })
    expect(progressMeta(task, BUILD, NOW)).toBe("Built in 1 h 30 min")
    expect(progressMeta(working("now", { events: events.slice(0, 1) }), VERIFY, NOW)).toBe(
      "Not started yet",
    )
  })
})
