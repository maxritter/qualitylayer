// The sidebar's live row (S6): the state a Chat or task shows from its agent's hooks, the line under
// its name, and the task list and helpers it reports. Nothing is guessed: an agent that reports no
// list shows its state only.

import { expect, test } from "bun:test"
import {
  doingNow,
  liveRow,
  shellStatus,
  TURN_HOLD_MS,
} from "../../src/core/interaction-shell/status.ts"
import type { LiveSignals } from "../../src/core/live/liveness.ts"
import { summary } from "../helpers/uiFixtures.ts"

const now = 1_800_000_000_000
const signals = (patch: Partial<LiveSignals> = {}): LiveSignals => ({
  agent: "claude-code",
  hook: { at: now - 1000, event: "PostToolUse", words: "edited usage-export.ts" },
  tool: null,
  transcript: now - 1000,
  cli: null,
  question: null,
  process: "alive",
  end: null,
  agents: [],
  ...patch,
})
const chat = (s: LiveSignals | null, patch: Record<string, unknown> = {}) =>
  summary({
    type: "chat",
    stage: "chat",
    live:
      s === null
        ? undefined
        : { signals: s, progress: null, needs: [], refusal: null, question: null },
    ...patch,
  })
const work = (s: LiveSignals, patch: Record<string, unknown> = {}) =>
  summary({
    stage: "implement",
    live: { signals: s, progress: null, needs: [], refusal: null, question: null },
    ...patch,
  })

test("a task without signals has no live row", () => {
  expect(liveRow(chat(null), now)).toBeNull()
  expect(liveRow(summary(), now)).toBeNull()
})

test("working navigation names the task phase instead of exposing shell code", () => {
  const running = chat(signals({ tool: { at: now - 40_000, words: "Running bun test" } }))
  expect(liveRow(running, now)).toMatchObject({ state: "working", line: "Working" })
  const edit = chat(signals({ tool: { at: now - 2_000, words: "Editing usage-export.ts" } }))
  expect(liveRow(edit, now)).toMatchObject({ state: "working", line: "Working" })
  expect(doingNow(edit, now)).toBe("Working")
  const loop = 'Running for file in *.ts; do bun test "$file"; done'
  const build = work(signals({ tool: { at: now - 40_000, words: loop } }))
  expect(liveRow(build, now)).toMatchObject({ state: "working", line: "building" })
  expect(shellStatus(build, now).signals?.tool?.words).toBe(loop)
})

test("between tools a Chat says Working and a task keeps its step's words", () => {
  expect(liveRow(chat(signals()), now)).toMatchObject({ state: "working", line: "Working" })
  expect(liveRow(work(signals()), now)?.line).toBe("building")
})

test("Starting: the process runs and no hook has arrived", () => {
  const s = signals({ hook: null, transcript: null, cli: { at: now - 3000, command: "chat" } })
  expect(liveRow(chat(s), now)).toMatchObject({ state: "starting", line: "Starting" })
  // An agent that never reports hooks is not Starting for ever.
  expect(liveRow(chat(s), now + 2 * 60_000)?.state).not.toBe("starting")
  // A process that is not known to run is not Starting.
  expect(liveRow(chat({ ...s, process: "unknown" }), now)?.state).not.toBe("starting")
})

test("Needs you: a permission prompt names what it asks to run", () => {
  const s = signals({
    end: { at: now - 500, kind: "permission" },
    tool: { at: now - 600, words: "Running bun test" },
  })
  expect(liveRow(chat(s), now)).toMatchObject({ state: "needs", line: "Needs you · run bun test?" })
  const bare = signals({ end: { at: now - 500, kind: "permission" } })
  expect(liveRow(chat(bare), now)).toMatchObject({ state: "needs", line: "Needs you · permission" })
})

test("Needs you: a question that waits, counted", () => {
  const s = signals({ ask: { at: now, waiting: true, alive: true } })
  expect(liveRow(chat(s), now)).toMatchObject({ state: "needs", line: "Needs you · a question" })
  expect(liveRow(chat(s, { openItems: 2 }), now)?.line).toBe("Needs you · 2 questions")
})

test("Needs you: the agent's own start-up question", () => {
  const t = Object.assign(chat(signals()), { startupPrompt: "login" as const })
  expect(liveRow(t, now)).toMatchObject({ state: "needs", line: "Needs you · sign in" })
})

test("Your turn: a turn end holds 2 s before it shows, then counts up", () => {
  const s = signals({ end: { at: now, kind: "turn-end" } })
  const t = chat(s)
  expect(TURN_HOLD_MS).toBe(2000)
  expect(liveRow(t, now + 1000)?.state).toBe("working")
  expect(liveRow(t, now + 2000)).toMatchObject({ state: "turn", line: "Your turn · now" })
  expect(liveRow(t, now + 4 * 60_000 + 2000)?.line).toBe("Your turn · 4 min")
  // The next hook ends the turn's wait: the agent works again.
  s.hook = { at: now + 500, event: "PreToolUse", words: "reading client.ts" }
  expect(liveRow(t, now + 5000)?.state).toBe("working")
})

test("Your turn after Esc: the agent runs and waits for the next message", () => {
  const s = signals({ end: { at: now, kind: "interrupted" } })
  expect(liveRow(chat(s), now + 5000)).toMatchObject({ state: "turn" })
})

test("Quiet keeps its words", () => {
  const s = signals({
    hook: { at: now - 12 * 60_000, event: "PostToolUse", words: "x" },
    transcript: null,
  })
  expect(liveRow(chat(s), now)).toMatchObject({ state: "quiet", line: "Quiet 12 min" })
})

test("a process that dies while working is Stopped early, never Ready", () => {
  const died = signals({ process: "gone", stoppedAt: now - 5000 })
  expect(liveRow(work(died), now)).toMatchObject({
    state: "stopped-early",
    line: "Stopped early · Continue",
  })
  expect(liveRow(chat(died), now)).toMatchObject({
    state: "stopped-early",
    line: "Stopped early · Continue",
  })
  // Nothing is live under it: its list and helpers do not show.
  const listed = signals({
    process: "gone",
    todo: { at: now, items: [{ text: "Run the suite", state: "now" }] },
    agents: [{ id: "a", words: "Explore", started: now - 9000, stopped: null }],
  })
  expect(liveRow(work(listed), now)).toMatchObject({ todo: null, helpers: [] })
  // Its last turn end was followed by more work: it died in the middle of that.
  const later = signals({
    process: "gone",
    end: { at: now - 60_000, kind: "turn-end" },
    hook: { at: now - 10_000, event: "PreToolUse", words: "x" },
  })
  expect(liveRow(chat(later), now)?.state).toBe("stopped-early")
  expect(shellStatus(chat(later), now).state).toBe("stopped")
})

test("an agent that ended while the approval is open has not stopped: the person's turn wins", () => {
  const gate = { target: "final", opened: now, decision: "pending", settled: false }
  const factory = { id: "ql/bugfix", name: "Bugfix", runId: "r", stageLabel: "Reproduce" }
  const waiting: Record<string, unknown>[] = [
    { stage: "plan", action: "review", gate: { ...gate, target: "01-plan.md" } },
    { stage: "verify", action: "final", verifyMode: "yours", gate },
    { stage: "verify", action: "final", verifyMode: "yours", gate, factory },
    { stage: "plan", factory: { ...factory, gate: { id: "g", kind: "approve", prompt: "" } } },
  ]
  const ends: Partial<LiveSignals>[] = [
    { process: "gone", stoppedAt: now - 5000 },
    { process: "gone", end: { at: now - 5000, kind: "turn-end" } },
    { end: { at: now, kind: "session-end" }, hook: null, transcript: null },
  ]
  for (const task of waiting)
    for (const end of ends) {
      // The row keeps the workflow's own words, Home and the task head say it waits.
      expect(liveRow(work(signals(end), task), now)).toBeNull()
      expect(shellStatus(work(signals(end), task), now)).toMatchObject({
        state: "waits-for-you",
        blocked: true,
        resume: null,
      })
    }
})

test("an agent that ended with work left is still Stopped early", () => {
  const died = signals({ process: "gone", stoppedAt: now - 5000 })
  const gate = { target: "01-plan.md", opened: now, decision: "pending", settled: false }
  const working: Record<string, unknown>[] = [
    { stage: "implement" },
    { stage: "verify", verifyMode: "fixing" },
    // Its review rechecks a fix, its findings are still being folded in, or no Plan is written.
    { stage: "verify", action: "final", verifyMode: "rechecking" },
    { stage: "plan", action: null, gate: { ...gate, locked: "review" } },
    { stage: "plan", action: "review", gate: { ...gate, unwritten: true } },
  ]
  for (const task of working) expect(liveRow(work(died, task), now)?.state).toBe("stopped-early")
})

test("a Chat that ended on its own is Stopped, and Resume continues it", () => {
  const ended = signals({ process: "gone", end: { at: now - 60_000, kind: "session-end" } })
  expect(liveRow(chat(ended), now)).toMatchObject({ state: "stopped", line: "Stopped · Continue" })
  expect(liveRow(work(ended), now)).toMatchObject({ state: "stopped", line: "Stopped · Continue" })
  const idle = signals({
    process: "gone",
    end: { at: now - 60_000, kind: "turn-end" },
    hook: { at: now - 61_000, event: "Stop", words: "" },
    transcript: now - 60_000,
  })
  expect(liveRow(chat(idle), now)).toMatchObject({ state: "stopped", line: "Stopped · Continue" })
})

test("Copilot's error hook, once per retry, changes neither the state nor the line", () => {
  const retry = (n: number) => ({ at: now + n * 700, event: "errorOccurred", words: "" })
  const running = signals({ tool: { at: now - 3000, words: "Editing usage-export.ts" } })
  const t = chat(running)
  const before = liveRow(t, now)
  for (const n of [1, 2, 3]) {
    running.hook = retry(n)
    expect(liveRow(t, now + n * 700)).toMatchObject({ state: before?.state, line: before?.line })
  }
  // After a turn ended, a retry's error hook does not take Your turn away.
  const over = signals({ end: { at: now, kind: "turn-end" }, transcript: now })
  const ended = chat(over)
  expect(liveRow(ended, now + 3000)?.state).toBe("turn")
  for (const n of [5, 6]) {
    over.hook = retry(n)
    expect(liveRow(ended, now + 6000)?.state).toBe("turn")
  }
})

test("the task list and helpers come from the hooks, and only when they are there", () => {
  const todo = {
    at: now,
    items: [
      { text: "Read the query", state: "done" as const },
      { text: "Write the test", state: "now" as const },
      { text: "Run the suite", state: "next" as const },
    ],
  }
  const s = signals({
    todo,
    agents: [
      { id: "a", words: "Explore", started: now - 9000, stopped: null },
      { id: "b", words: "Explore", started: now - 8000, stopped: null },
      { id: "c", words: "general-purpose", started: now - 7000, stopped: null },
      { id: "d", words: "Explore", started: now - 20000, stopped: now - 10000 },
    ],
  })
  const row = liveRow(chat(s), now)
  expect(row?.todo).toEqual(todo.items)
  expect(row?.helpers).toEqual([
    { kind: "Explore", n: 2 },
    { kind: "general-purpose", n: 1 },
  ])
  const bare = liveRow(chat(signals()), now)
  expect(bare?.todo).toBeNull()
  expect(bare?.helpers).toEqual([])
})

test("a Plan waiting for approval is the workflow's: no live row", () => {
  const plan = work(signals(), {
    stage: "plan",
    action: "review",
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: now,
      since: now - 60_000,
      checkout: "/repo",
    },
  })
  expect(shellStatus(plan, now).state).toBe("waits-for-you")
  expect(liveRow(plan, now)).toBeNull()
  // A permission prompt or a question on top of it is still the agent's ask.
  const asked = work(signals({ end: { at: now - 500, kind: "permission" } }), {
    stage: "plan",
    action: "review",
  })
  expect(liveRow(asked, now)?.state).toBe("needs")
})

test("Esc is the person's stop: Stopped, not Stopped early", () => {
  const esc = signals({
    process: "gone",
    end: { at: now - 30_000, kind: "interrupted" },
    hook: null,
    transcript: now - 30_000,
  })
  expect(liveRow(chat(esc), now)).toMatchObject({ state: "stopped", line: "Stopped · Continue" })
  expect(liveRow(work(esc), now)).toMatchObject({ state: "stopped", line: "Stopped · Continue" })
  const alive = signals({
    end: { at: now - 30_000, kind: "interrupted" },
    hook: null,
    transcript: now - 30_000,
  })
  expect(liveRow(work(alive), now)).toMatchObject({ state: "stopped", line: "Stopped · Continue" })
})

test("a held turn end says when to look again", () => {
  const t = chat(signals({ end: { at: now, kind: "turn-end" }, transcript: now }))
  expect(liveRow(t, now + 500)).toMatchObject({ state: "working", recheckAt: now + TURN_HOLD_MS })
  expect(liveRow(t, now + TURN_HOLD_MS)).toMatchObject({ state: "turn", recheckAt: null })
})
