// A task whose agent still runs in the App and that waits on the person: the sidebar row's dot, its
// colour and its words all say so, and Home lists it under Needs you with the matching move.

import { expect, test } from "bun:test"
import { STOPPED_LABEL, stoppedSentence } from "../../src/core/run/contracts.ts"
import type { TaskSummary } from "../../src/ui/api.ts"
import { needsRow } from "../../src/ui/home-rows.ts"
import { runAttention } from "../../src/ui/run-attention.ts"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import { rowLook } from "../../src/ui/sidebar/row-look.ts"
import { pendingGate, summary } from "../helpers/uiFixtures.ts"

const NOW = 1_800_000_000_000
const ID = "p~links"

type Signals = NonNullable<NonNullable<TaskSummary["live"]>["signals"]>

const signals = (patch: Record<string, unknown> = {}): Signals =>
  ({
    agent: "claude-code",
    session: "s1",
    sessionId: "native",
    hook: { at: NOW - 60_000, event: "Stop" },
    tool: null,
    transcript: null,
    cli: null,
    question: null,
    process: "alive",
    end: { at: NOW - 60_000, kind: "turn-end" },
    agents: [],
    ...patch,
  }) as unknown as Signals

const run = (phase?: "planning"): RunWindow =>
  ({
    id: "run-1",
    generation: 1,
    agent: "claude-code",
    title: "Links",
    status: "running",
    startedAt: new Date(NOW - 600_000).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
    firstPromptAt: new Date(NOW - 590_000).toISOString(),
    nativeSession: "native",
    attention: "clear",
    purpose: { kind: "task", task: ID, ...(phase ? { phase } : {}) },
  }) as unknown as RunWindow

function shown(patch: Partial<TaskSummary>, window: RunWindow, live = signals()) {
  const task = summary({
    id: ID,
    title: "Links",
    created: NOW - 700_000,
    ...patch,
    live: { signals: live, progress: null, needs: [], refusal: null, question: null },
  })
  const { items, shell } = runAttention({ tasks: [task], project: "", agent: "", now: NOW }, [
    window,
  ])
  const item = items[0]
  if (!item) throw new Error("Home does not list it under Needs you")
  expect(shell.you.map((t) => t.id)).toEqual([ID])
  return {
    home: needsRow(item, { now: NOW, building: true }),
    row: rowLook({ task, group: "you", interaction: true, now: NOW, runs: [window] }),
  }
}

test("the final review", () => {
  const { home, row } = shown(
    {
      stage: "verify",
      action: "final",
      verifyMode: "yours",
      gate: pendingGate("final") as TaskSummary["gate"],
    },
    run(),
  )
  expect(row).toMatchObject({ mark: "you", tone: "amb", sub: "waits for you" })
  expect(row).toMatchObject({ title: "waits for you", state: "waits-for-you" })
  expect(home).toMatchObject({ move: "Review the change", tone: "you" })
})

test("a Plan approval", () => {
  const { home, row } = shown(
    { stage: "plan", action: "review", gate: pendingGate("01-plan.md") as TaskSummary["gate"] },
    run("planning"),
  )
  expect(row).toMatchObject({ mark: "you", tone: "amb", sub: "waits for you" })
  expect(home).toMatchObject({ move: "Review the Plan", tone: "you" })
})

test("an open question", () => {
  const { home, row } = shown({ stage: "plan", action: null, openItems: 1 }, run("planning"))
  expect(row).toMatchObject({ mark: "you", tone: "amb", sub: "1 question" })
  expect(home).toMatchObject({ move: "Answer 1 question", tone: "you" })
})

test("a stopped agent has the stop mark and red words", () => {
  const { home, row } = shown(
    { stage: "implement", action: null },
    { ...run(), status: "stopped" } as RunWindow,
    signals({ process: "gone" }),
  )
  expect(row).toMatchObject({ mark: "stop", tone: "red", sub: "Stopped · Continue" })
  expect(home).toMatchObject({ move: "Continue Claude Code", tone: "stop" })
})

test("a build whose agent stopped early while its session runs says only Stopped in lists", () => {
  const asked = { mark: "open", tone: null, state: "ended", home: "wait" }
  const alarm = { mark: "stop", tone: "red", state: "stopped", home: "stop" }
  const reason = (cause: Parameters<typeof stoppedSentence>[1]) =>
    stoppedSentence("claude-code", cause)
  // A stop the person asked for is no alarm; an error and an unfinished stop are.
  const stops = [
    { state: "waiting", reason: reason({ kind: "asked" }), look: asked },
    { state: "waiting", reason: reason({ kind: "answered" }), look: asked },
    { state: "blocked", reason: reason({ kind: "unfinished" }), look: alarm },
    { state: "blocked", reason: reason({ kind: "error", words: "Invalid API key" }), look: alarm },
  ] as const
  for (const { look, ...stop } of stops) {
    const window = {
      ...run(),
      intent: {
        version: 1,
        target: "human-review",
        driver: "hook",
        task: ID,
        nativeSession: "native",
        armedAt: new Date(NOW - 600_000).toISOString(),
        ...stop,
      },
    } as RunWindow
    const { home, row } = shown({ stage: "implement", action: null }, window)
    const { home: tone, ...marks } = look
    expect(row).toMatchObject({ ...marks, sub: STOPPED_LABEL, live: null })
    expect(home).toMatchObject({ move: "Open the agent", work: STOPPED_LABEL, tone })
    // The next message sets the build going again, and the row with it.
    const going = { ...window, intent: { ...window.intent, state: "active", reason: undefined } }
    const again = rowLook({
      task: summary({ id: ID, stage: "implement" }),
      group: "running",
      interaction: true,
      now: NOW,
      runs: [going as unknown as RunWindow],
    })
    expect(again.sub).not.toBe(STOPPED_LABEL)
  }
})
