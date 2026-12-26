// The top bar's agent chip is amber while an App agent waits on its own start-up question (trust this
// folder, …), the same signal as the cards on the task page and in the Agent tab; it is not the blue of
// an agent at work.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { AgentChip } = await import("../../src/ui/shell/AgentChip.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { api } = await import("../../src/ui/api.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const task = detail({
  stage: "plan",
  action: null,
  openItems: 0,
  live: {
    signals: {
      agent: "claude-code",
      process: "alive",
      transcript: Date.now(),
      hook: { at: Date.now(), event: "PreToolUse", words: "Reading the request" },
      end: null,
      tool: { at: Date.now(), words: "Reading the request" },
      cli: null,
      question: null,
      agents: [],
    },
    progress: null,
    needs: [],
    refusal: null,
    question: null,
  },
})

const run = (patch: Partial<RunWindow> = {}): RunWindow =>
  ({
    id: "run-1",
    agent: "claude-code",
    cwd: "/tmp/project",
    purpose: { kind: "task", task: task.id, phase: "planning" },
    task: task.id,
    generation: 1,
    status: "running",
    startedAt: "2026-10-22T12:00:00Z",
    updatedAt: "2026-10-22T12:00:00Z",
    idempotencyKey: "chip",
    startPhase: "ready",
    title: "A task",
    ...patch,
  }) as RunWindow

function chip(runs: RunWindow[], shown = task) {
  const adapter: RunAdapter = {
    list: async () => runs,
    start: async () => runs[0] as RunWindow,
    control: async () => undefined,
    subscribe: () => () => {},
    attach: (() => {
      throw new Error("no terminal in this test")
    }) as RunAdapter["attach"],
  }
  return rtl.render(
    <RunProvider adapter={adapter}>
      <AgentChip task={shown} api={{ ...api }} onCopy={() => {}} />
    </RunProvider>,
  )
}

test("the chip says waiting for you, in amber, while the agent asks to trust the folder", async () => {
  const view = chip([run({ startupPrompt: "trust" })])
  const button = await view.findByTestId("interaction-agent-chip")
  await rtl.waitFor(() => expect(button.getAttribute("data-state")).toBe("waits-for-you"))
  expect(button.className).toContain("waits-for-you")
  expect(button.getAttribute("aria-label")).toBe(
    "Agent status · Claude Code · asks you to trust this folder",
  )
})

test("an App session that starts on a task nobody had is named, not called The agent", async () => {
  const waits = detail({
    stage: "plan",
    action: null,
    openItems: 0,
    session: null,
    live: undefined,
  })
  const view = chip([run({ agent: "codex", task: waits.id, status: "starting" })], waits)
  const button = await view.findByTestId("interaction-agent-chip")
  await rtl.waitFor(() =>
    expect(button.getAttribute("aria-label")).toBe("Agent status · Codex · Starting"),
  )
})

test("an observed permission wait overrides a working signal for that same native session", () => {
  const observed = run({
    terminalPrompt: "permission",
    attention: "waiting",
    nativeSession: "native-lead",
  })
  const view = rtl.render(
    <AgentChip
      task={{
        ...task,
        live: {
          ...present(task.live, "task.live"),
          signals: {
            ...present(present(task.live, "task.live").signals, "task.live.signals"),
            sessionId: "native-lead",
          },
        },
      }}
      api={{ ...api }}
      onCopy={() => {}}
      observedRun={observed}
    />,
  )
  expect(view.getByTestId("interaction-agent-chip").getAttribute("data-state")).toBe(
    "waits-for-you",
  )
  expect(view.getByTestId("interaction-agent-chip").getAttribute("aria-label")).toContain(
    "Waiting for permission",
  )
})

test("without the question the same task's chip shows the agent at work, and a stopped run's question is not asked", async () => {
  const plain = chip([run()])
  const working = await plain.findByTestId("interaction-agent-chip")
  expect(working.getAttribute("data-state")).toBe("working")
  rtl.cleanup()
  const stopped = chip([run({ startupPrompt: "trust", status: "stopped" })])
  expect((await stopped.findByTestId("interaction-agent-chip")).getAttribute("data-state")).toBe(
    "working",
  )
})

test("opening the panel with the keyboard lands on its first fact, never on Close", async () => {
  const view = chip([run()])
  const button = await view.findByTestId("interaction-agent-chip")
  button.focus()
  rtl.fireEvent.click(button)
  const panel = await view.findByRole("dialog", { name: "Agent status" })
  await rtl.waitFor(() => expect(panel.contains(document.activeElement)).toBe(true))
  expect(document.activeElement?.getAttribute("aria-label") ?? "").not.toMatch(/^Close/)
})

test("a task no agent works on says so with no spinner; an App session starting on it counts as one", async () => {
  const alone = { ...task, session: null, live: undefined, helpers: [] }
  const view = chip([], alone)
  const button = view.getByTestId("interaction-agent-chip")
  expect(button.getAttribute("data-state")).toBe("nobody")
  expect(button.textContent).toBe("No agent")
  expect(button.getAttribute("aria-label")).toBe("Agent status · No agent is attached")
  rtl.fireEvent.click(button)
  expect((await view.findByTestId("agent-now")).textContent).toContain("No agent is attached")
  rtl.cleanup()
  const starting = chip([run({ status: "starting" })], alone).getByTestId("interaction-agent-chip")
  await rtl.waitFor(() => expect(starting.getAttribute("data-state")).toBe("working"))
})
