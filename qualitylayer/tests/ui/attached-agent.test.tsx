// The panel beside a task: an agent that is on it is never hidden behind an offer to start one, and
// after a stop the way to continue is the one filled button.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { SubagentModels, TaskDetail } from "../../src/ui/api.ts"
import { attachedAgent } from "../../src/ui/run/attached-agent.ts"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import { clockWords } from "../../src/ui/steps/progress/work-facts.ts"
import { buildTask, FOUR, gone, MIN, NOW, signals } from "../helpers/buildTask.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { TaskAgentLaunch } = await import("../../src/ui/run/TaskAgentLaunch.tsx")
const { StoppedAgentSwitch } = await import("../../src/ui/run/AgentSwitch.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter, demoRun } = await import("../../src/ui/demo/agent-window.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const INSTALLED = ["claude-code", "codex"].map((agent) => ({
  agent,
  label: agent,
  runnable: true,
  file: "",
  models: [],
  current: null,
  recommended: "",
  effort: null,
  efforts: [],
})) as unknown as SubagentModels[]

const adapter = () => ({
  ...createDemoRunAdapter(),
  support: () => ({ supported: true, canStart: true, canConfigure: true }),
})
const panel = (task: TaskDetail) =>
  rtl.render(
    <RunProvider adapter={adapter()}>
      <TaskAgentLaunch
        task={task}
        config={DEFAULT_CONFIG}
        installed={INSTALLED}
        value={{ agent: "claude-code", model: "", effort: "", runWhere: "app" }}
        onChange={() => {}}
        onCopy={() => {}}
      />
    </RunProvider>,
  )
const filled = () => [...document.querySelectorAll(".q-btn.primary")].map((b) => b.textContent)

test("while an agent works the panel says so, and starting another one waits behind a fold", () => {
  const view = panel(buildTask(FOUR))
  expect(view.getByRole("heading", { name: "Claude Code works on this task" })).toBeTruthy()
  expect(view.getByRole("status").textContent).toContain("in its own window")
  expect(filled()).toEqual([])
  expect(document.querySelector("details.q-task-launch-fold")?.hasAttribute("open")).toBe(false)
  expect(document.querySelector("summary")?.textContent).toBe("Start another agent here")
})

test("a limit says when it goes on", () => {
  const limit = { at: NOW - MIN, resetsAt: NOW + 90 * MIN, resumeAt: NOW + 91 * MIN, window: null }
  const task = buildTask(FOUR, { signals: gone({ limit }) })
  expect(attachedAgent(task, NOW)).toMatchObject({
    stopped: false,
    title: "Claude Code waits for its limit to reset",
  })
  expect(attachedAgent(task, NOW)?.line).toStartWith(
    `It goes on by itself at ${clockWords(NOW + 91 * MIN, NOW)}.`,
  )
})

test("after a stop Continue is the one filled button; another agent starts from a plain one", () => {
  const view = panel(buildTask(FOUR, { signals: gone() }))
  expect(view.getByRole("heading", { name: "Claude Code stopped" })).toBeTruthy()
  expect(filled()).toEqual(["Continue here"])
  rtl.cleanup()
  const other = panel(buildTask(FOUR, { signals: gone({ agent: "codex" }) }))
  expect(filled()).toEqual([])
  expect(other.getByRole("button", { name: "Start here" })).toBeTruthy()
})

test("without a session that spoke, or once the work is over, the start stands as before", () => {
  const task = buildTask(FOUR)
  const alone = { ...task, session: null, live: null } as unknown as TaskDetail
  expect(attachedAgent(alone, NOW)).toBeNull()
  // One without hooks still reports that it works.
  const reports = { ...task, live: null } as unknown as TaskDetail
  expect(attachedAgent(reports, NOW)?.title).toBe("Claude Code works on this task")
  expect(attachedAgent({ ...task, stage: "shipped" }, NOW)).toBeNull()
  expect(attachedAgent(buildTask(FOUR, { signals: signals() }), NOW)?.stopped).toBe(false)
  panel(alone)
  expect(filled()).toEqual(["Start here"])
})

test("a stopped session of the App goes on first; another agent is the way only when it cannot", () => {
  const switched = mock(() => {})
  const ended = (run: Partial<RunWindow>) =>
    rtl.render(
      <RunProvider adapter={adapter()}>
        <StoppedAgentSwitch
          run={{ ...demoRun("stopped"), ...run }}
          onSwitch={switched}
          onHistory={() => {}}
        />
      </RunProvider>,
    )
  const view = ended({})
  expect(filled()).toEqual(["Continue previous session"])
  rtl.fireEvent.click(view.getByRole("button", { name: "Continue in another agent…" }))
  expect(switched).toHaveBeenCalledTimes(1)
  rtl.cleanup()
  ended({ canResume: false })
  expect(filled()).toEqual(["Continue in another agent…"])
})
