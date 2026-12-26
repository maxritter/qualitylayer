import { expect, test } from "bun:test"
import {
  agentAtWork,
  agentIdOf,
  backgroundAgents,
  doingWords,
  shellStatus,
} from "../../src/core/interaction-shell/status.ts"
import type { LiveSignals } from "../../src/core/live/liveness.ts"
import { present } from "../helpers/present.ts"
import { summary } from "../helpers/uiFixtures.ts"

const now = 1_800_000_000_000
const signals = (patch: Partial<LiveSignals> = {}): LiveSignals => ({
  agent: "codex",
  hook: null,
  tool: null,
  transcript: now - 1000,
  cli: null,
  question: null,
  process: "alive",
  end: null,
  agents: [],
  ...patch,
})
const task = (s: LiveSignals) =>
  summary({ live: { signals: s, progress: null, needs: [], refusal: null, question: null } })

test("a four-minute Verify helper keeps the ended lead's task working until completion", () => {
  const t = task(
    signals({ transcript: now - 240_000, end: { at: now - 240_000, kind: "turn-end" } }),
  )
  t.stage = "verify"
  t.helpers = [
    {
      id: "judge",
      kind: "helper",
      state: "running",
      started: now - 240_000,
      at: now - 240_000,
      line: "Checking the implementation",
    },
  ]
  expect(shellStatus(t, now)).toMatchObject({
    state: "working",
    doing: "checking the change · 1 lane running",
  })
  expect(backgroundAgents(t, now)[0]?.state).toBe("running")
  expect(backgroundAgents(t, now + 4 * 3_600_000)[0]?.state).toBe("quiet")
  present(t.helpers[0], "t.helpers[0]").state = "done"
  expect(backgroundAgents(t, now)[0]?.state).toBe("done")
})

test("the current outside lead owns its identity even when the old planner left live signals", () => {
  const current = {
    ...task(signals({ agent: "claude-code" })),
    outside: {
      agent: "codex",
      session: "fixture",
      sessionId: "fixture",
      since: now,
      folder: "/repo",
      phase: "building" as const,
      events: [],
    },
  }
  expect(agentIdOf(current)).toBe("codex")
  expect(shellStatus(current, now).agent).toBe("codex")
  expect(agentIdOf({ ...current, outside: { ...current.outside, agent: null } })).toBeNull()
  expect(agentIdOf(task(signals({ agent: "claude-code" })))).toBe("claude-code")
})

test("a finished outside Chat turn is quiet unless the agent actually needs the person", () => {
  const outside = {
    agent: "codex",
    session: "fixture",
    sessionId: "fixture",
    since: now - 5000,
    folder: "/repo",
    phase: "planning" as const,
    events: [],
  }
  const chat = (patch: Partial<LiveSignals>) => ({
    ...task(signals(patch)),
    stage: "chat" as const,
    type: "chat" as const,
    action: null,
    question: null,
    outside,
  })
  const ended = { at: now, kind: "turn-end" as const }
  expect(shellStatus(chat({ end: ended }), now)).toMatchObject({
    state: "quiet",
    doing: "No active turn",
    blocked: false,
  })
  expect(
    shellStatus(chat({ end: ended, ask: { at: now, waiting: true, alive: true } }), now).state,
  ).toBe("waits-for-you")
  expect(shellStatus(chat({ end: { at: now, kind: "permission" } }), now).state).toBe(
    "waits-for-you",
  )
})

test("a Chat or a review in the App shows no work once the agent's turn is over", () => {
  const ended = signals({ end: { at: now, kind: "turn-end" } })
  const one = (type: "chat" | "review") => ({
    ...task(ended),
    stage: "chat" as const,
    type,
    action: null,
    question: null,
  })
  expect(shellStatus(one("chat"), now)).toMatchObject({ state: "quiet", doing: "No active turn" })
  expect(shellStatus({ ...one("review"), reviewReady: true }, now)).toMatchObject({
    state: "quiet",
    doing: "Reviewed",
  })
})

test("waiting status does not call every open review item an unanswered question", () => {
  const t = task(signals({ ask: { at: now, waiting: true, alive: true } }))
  t.openItems = 12
  expect(shellStatus(t, now)).toMatchObject({
    state: "waits-for-you",
    openItems: 12,
    doing: "waits for you",
  })
})

test("a lingering ask heartbeat cannot keep an answered task waiting for the person", () => {
  const t = task(signals({ ask: { at: now, waiting: true, alive: true } }))
  t.stage = "plan"
  t.openItems = 0
  t.needs = []
  t.session = {
    agent: "codex",
    phase: "plan",
    state: "waiting",
    heartbeat: now,
    since: now - 1000,
    checkout: "/repo",
  }
  expect(shellStatus(t, now).state).toBe("working")
  expect(agentAtWork(t, now)).toBe(true)
})

test("a current native permission prompt waits even with no workflow question or item", () => {
  const live = signals({ end: { at: now, kind: "permission" } })
  const t = task(live)
  t.openItems = 0
  expect(shellStatus(t, now)).toMatchObject({ state: "waits-for-you", blocked: true, openItems: 0 })
  live.hook = { at: now + 1, event: "PostToolUse", words: "Approved tool finished" }
  expect(shellStatus(t, now + 1).state).toBe("working")
})

test("an archived task has no turn to answer even when it retains open records", () => {
  const t = { ...task(signals()), archived: true, openItems: 3, action: "review" as const }
  expect(shellStatus(t, now)).toMatchObject({
    state: "step-done",
    doing: "Archived",
    openItems: 0,
    blocked: false,
  })
})

test("recorded SessionEnd stops; fresh activity resumes and silence stays quiet", () => {
  const t = task(signals({ end: { at: now, kind: "session-end" } }))
  expect(shellStatus(t, now).state).toBe("stopped")
  present(present(t.live, "t.live").signals, "t.live.signals").hook = {
    at: now + 1,
    event: "PreToolUse",
    words: "Reading the Plan",
  }
  expect(shellStatus(t, now + 1).state).toBe("working")
  expect(shellStatus(t, now + 120_001).state).toBe("quiet")
  present(present(t.live, "t.live").signals, "t.live.signals").process = "gone"
  expect(shellStatus(t, now).state).toBe("stopped")
  expect(shellStatus(t, now).resume).toBe(`Using QualityLayer, continue planning task ${t.slug}`)
})
test("open questions can coexist with independent work; a live blocked ask waits", () => {
  const liveSignals = signals()
  const t = task(liveSignals)
  const live = t.live
  if (!live) throw new Error("fixture has no live state")
  live.question = {
    number: 1,
    text: "Where should the export go?",
    ahead: null,
    gate: null,
    front: false,
    stopped: null,
  }
  t.openItems = 4
  expect(shellStatus(t, now)).toMatchObject({ state: "working", openItems: 4, blocked: false })
  liveSignals.ask = { at: now, waiting: true, alive: true }
  expect(shellStatus(t, now)).toMatchObject({ state: "waits-for-you", blocked: true })
  liveSignals.process = "gone"
  expect(shellStatus(t, now).state).toBe("stopped")
})
test("a new independent tool call supersedes an old waiting session line", () => {
  const t = task(signals({ tool: { at: now, words: "reading notify.ts" } }))
  t.openItems = 4
  t.session = {
    agent: "codex",
    phase: "plan",
    state: "waiting",
    heartbeat: now - 1000,
    since: now - 2000,
    checkout: "/repo",
  }
  expect(shellStatus(t, now)).toMatchObject({
    state: "working",
    blocked: false,
    doing: "writing the Plan",
  })
})
test("long tools stay working up to QUIET_TOOL_MS and turn quiet afterwards without claiming they stopped; recorded completion is step done", () => {
  expect(
    shellStatus(
      task(
        signals({ transcript: now - 360_000, tool: { at: now - 360_000, words: "running tests" } }),
      ),
      now,
    ),
  ).toMatchObject({ state: "working", doing: "writing the Plan" })
  expect(
    shellStatus(
      task(
        signals({
          transcript: now - 16 * 60_000,
          tool: { at: now - 16 * 60_000, words: "running tests" },
        }),
      ),
      now,
    ),
  ).toMatchObject({ state: "quiet", doing: "writing the Plan" })
  expect(shellStatus(summary({ stage: "shipped" }), now).state).toBe("step-done")
})

test("recorded build progress overrides raw tool commands in the compact summary", () => {
  const command =
    "Running bun test tests/ui/approval-reader.test.tsx > /tmp/check.log 2>&1 | tee /tmp/result"
  const t = task(signals({ tool: { at: now, words: command } }))
  t.stage = "implement"
  if (t.live === undefined) throw new Error("missing live fixture")
  t.live.progress = {
    slices: 3,
    slice: { n: 2, at: 2 },
    task: { id: "T2", at: 1, of: 2 },
    done: 1,
    total: 4,
    underWay: 0,
    words: { place: "step 2 of 3 · task 1 of 2" },
  }
  // The totals the Implement page counts (1 of 4 tasks), not the slice's own and no internal id.
  expect(shellStatus(t, now).doing).toBe("step 2 of 3 · 1 of 4 tasks done")
  expect(shellStatus(t, now).doing).not.toContain("T2")
  expect(shellStatus(t, now).signals?.tool?.words).toBe(command)
  // The cards under way join the count the way the slice does, and only while there are some.
  t.live.progress = { ...t.live.progress, underWay: 3 }
  expect(shellStatus(t, now).doing).toBe("step 2 of 3 · 1 of 4 tasks done · 3 under way")
  expect(doingWords(t, now)).toBe("step 2 of 3 · 1 of 4 tasks done · 3 under way")
  // An older server sends no count, and another step has none.
  const { underWay: _omitted, ...older } = t.live.progress
  t.live.progress = older as typeof t.live.progress
  expect(shellStatus(t, now).doing).toBe("step 2 of 3 · 1 of 4 tasks done")
  t.live.progress = { ...older, underWay: 2 } as typeof t.live.progress
  t.stage = "verify"
  expect(shellStatus(t, now).doing).not.toContain("under way")
})

test("an agent at work is one answer: answering a comment while the Plan waits counts, an open pull request does not", () => {
  // The planner waits for the person in the background and applies a comment they left meanwhile.
  const planning = task(
    signals({
      cli: { at: now, command: "wait --until-event" },
      hook: { at: now - 5_000, event: "PostToolUse", words: "Edit 03-plan.md" },
      transcript: now - 4_000,
    }),
  )
  Object.assign(planning, {
    stage: "plan",
    action: "review",
    session: {
      agent: "codex",
      phase: "plan",
      state: "waiting",
      heartbeat: now,
      since: now - 600_000,
      checkout: "/repo",
    },
  })
  expect(shellStatus(planning, now).state).toBe("waits-for-you")
  expect(agentAtWork(planning, now)).toBe(true)
  expect(doingWords(planning, now)).toBe("writing the Plan")
  // Its hooks and transcript fell silent: it only waits.
  expect(agentAtWork(planning, now + 5 * 60_000)).toBe(false)
  // A question it waits on in the foreground is no work either.
  const waits = planning.live?.signals
  if (waits === null || waits === undefined) throw new Error("missing signals fixture")
  waits.ask = { at: now, waiting: true, alive: true }
  expect(agentAtWork(planning, now)).toBe(false)
  // A helper at work while the lead waits is.
  planning.helpers = [
    { id: "plan-review", kind: "helper", line: "Reading", at: now, state: "running" },
  ]
  expect(agentAtWork(planning, now)).toBe(true)

  const shipped = task(signals())
  Object.assign(shipped, { stage: "shipped", pullRequest: { state: "open" } })
  expect(agentAtWork(shipped, now)).toBe(false)
  expect(agentAtWork(summary({ stage: "plan" }), now)).toBe(false)
})

test("the Plan and Verify say what runs in the step, not one line for the whole step", () => {
  const t = task(signals())
  t.stage = "plan"
  expect(shellStatus(t, now).doing).toBe("writing the Plan")
  t.helpers = [
    { id: "r1", kind: "helper", line: "Reading the store", at: now, state: "running" },
    { id: "r2", kind: "helper", line: "Reading the API", at: now, state: "running" },
  ]
  expect(shellStatus(t, now).doing).toBe("reading the code · 2 helpers at work")
  t.stage = "verify"
  t.helpers = [{ id: "judge", kind: "helper", line: "Scenario 2", at: now, state: "running" }]
  expect(shellStatus(t, now).doing).toBe("checking the change · 1 lane running")
  t.helpers = [{ id: "judge", kind: "helper", line: "Scenario 2", at: now, state: "done" }]
  expect(shellStatus(t, now).doing).toBe("checking the change")
})

test.each([
  ["plan", null, "writing the Plan"],
  ["implement", null, "building"],
  ["verify", "checking", "checking the change"],
  ["verify", "fixing", "fixing the gaps"],
  ["verify", "yours", "preparing your review"],
] as const)(
  "%s (%s) compact activity uses the current step while shell details remain recorded",
  (stage, verifyMode, doing) => {
    const command = "Running bun test > /tmp/check.log 2>&1"
    const live = signals({ tool: { at: now, words: command } })
    const t = task(live)
    t.stage = stage
    t.verifyMode = verifyMode
    expect(shellStatus(t, now)).toMatchObject({ state: "working", doing })
    expect(shellStatus(t, now).signals?.tool?.words).toBe(command)
    live.tool = null
    live.hook = {
      at: now,
      event: "PostToolUse",
      words: "bun test > /tmp/check.log ran",
    }
    expect(shellStatus(t, now)).toMatchObject({ state: "working", doing })
    expect(shellStatus(t, now).signals?.hook?.words).toBe("bun test > /tmp/check.log ran")
  },
)
test.each(["shipped", "abandoned"] as const)(
  "%s status does not count historical open answers",
  (stage) => {
    const t = task(signals({ ask: { at: now, waiting: true, alive: true } }))
    t.stage = stage
    t.openItems = 21
    t.action = "final"
    expect(shellStatus(t, now)).toMatchObject({
      state: "step-done",
      openItems: 0,
      blocked: false,
      resume: null,
    })
  },
)
test("an archived task has no current work or waiting answers", () => {
  const t = task(signals({ ask: { at: now, waiting: true, alive: true } }))
  t.archived = true
  t.openItems = 21
  expect(shellStatus(t, now)).toMatchObject({
    state: "step-done",
    openItems: 0,
    blocked: false,
    resume: null,
  })
})
test("an empty review still waits on its final approval, counted as the person's turn", () => {
  const t = task(signals())
  t.stage = "verify"
  t.verifyMode = "yours"
  t.action = "final"
  t.session = {
    agent: "codex",
    phase: "verify",
    state: "waiting",
    heartbeat: now,
    since: now - 1000,
    checkout: "/repo",
  }
  expect(shellStatus(t, now)).toMatchObject({ state: "waits-for-you", openItems: 1, blocked: true })
})
test("a recorded Plan approval is step done even while its planning process remains alive", () => {
  const t = task(signals())
  t.stage = "implement"
  t.action = "implement"
  expect(shellStatus(t, now)).toMatchObject({
    state: "step-done",
    doing: "Plan approved · choose how to implement",
    openItems: 1,
  })
})
test("helper roles, subjects and end times come from recorded work", () => {
  const t = task(
    signals({
      agents: [{ id: "a", words: "Artifact · Teams settings", started: now - 1000, stopped: now }],
    }),
  )
  t.helpers = [
    {
      id: "r1-docs",
      kind: "helper",
      role: "research",
      line: "Microsoft docs",
      at: now,
      started: now - 2000,
      state: "running",
    },
  ]
  expect(backgroundAgents(t)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "a",
        role: "artifact",
        subject: "Teams settings",
        ended: now,
        state: "done",
      }),
      expect.objectContaining({
        id: "r1-docs",
        role: "research",
        subject: "Microsoft docs",
        started: now - 2000,
      }),
    ]),
  )
})

test("native default is a helper type, and unknown work remains unreported", () => {
  const t = task(
    signals({ agents: [{ id: "native", words: "default", started: now - 1000, stopped: null }] }),
  )
  t.helpers = [
    {
      id: "reserved",
      kind: "helper",
      role: "slice",
      line: null,
      at: null,
      started: null,
      state: "queued",
      budget: { name: "The building helper for slice 2", began: now - 10000, ms: 60000 },
    },
  ]
  expect(backgroundAgents(t)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "native",
        subject: "Work not reported",
        state: "running",
        started: now - 1000,
      }),
      expect.objectContaining({
        id: "reserved",
        subject: "The building helper for slice 2",
        state: "queued",
        started: null,
      }),
    ]),
  )
})

test("silence makes reported helper work quiet without declaring it stopped or completed", () => {
  const t = task(
    signals({
      agents: [{ id: "native", words: "Research", started: now - 300000, stopped: null }],
    }),
  )
  t.helpers = [
    {
      id: "reported",
      kind: "helper",
      role: "research",
      line: "Reading docs",
      at: now - 180000,
      started: null,
      state: "running",
    },
  ]
  expect(backgroundAgents(t, now)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "reported", state: "quiet", started: null, ended: null }),
      expect.objectContaining({ id: "native", state: "running", started: now - 300000 }),
    ]),
  )
  const helper = t.helpers[0]
  if (helper === undefined) throw new Error("missing reported helper")
  helper.at = now
  expect(backgroundAgents(t, now).find((row) => row.id === "reported")?.state).toBe("running")
})

test("a session in the person's own terminal that ended its turn waits for them, however long ago", () => {
  const ended = signals({
    hook: { at: now - 5 * 60_000, event: "Stop", words: "its turn ended" },
    transcript: now - 5 * 60_000,
    end: { at: now - 5 * 60_000, kind: "turn-end" },
  })
  const t = task(ended)
  // Outside the App the turn's end is the person's move; inside, the App's own session says it.
  expect(shellStatus(t, now).state).toBe("quiet")
  const outside = {
    ...t,
    outside: {
      agent: "codex",
      session: "c0dexb0115e55109",
      sessionId: "019a",
      since: now - 60_000,
      folder: "/repo",
      phase: "building" as const,
      events: [],
    },
  }
  expect(shellStatus(outside, now)).toMatchObject({ state: "waits-for-you", blocked: true })
})
test("the resume command is the agent's own invoke, not a Claude or Codex guess", () => {
  for (const [agent, invoke] of [
    ["claude-code", "/ql"],
    ["codex", "$ql"],
    ["pi", "/skill:ql"],
    ["copilot", "/ql-workflow"],
  ] as const) {
    const t = task(signals({ agent }))
    t.stage = "implement"
    t.action = "implement"
    expect(shellStatus(t, now).resume).toBe(`${invoke} implement ${t.slug}`)
  }
})
