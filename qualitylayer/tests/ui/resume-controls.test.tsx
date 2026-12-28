import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ControlRequest } from "../../src/core/run/contracts.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { AgentSidebarHarness } = await import("../helpers/AgentSidebarHarness.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function show(status: "running" | "stopped" = "running", perm: "own" | "bypass" = "own") {
  const run: RunWindow = {
    id: "synthetic",
    agent: "codex",
    cwd: "/tmp/synthetic",
    purpose: { kind: "task", task: "task" },
    task: "task",
    generation: 1,
    status,
    startedAt: "2026-10-13T01:00:00Z",
    updatedAt: "2026-10-13T01:00:00Z",
    idempotencyKey: "settings",
    startPhase: "ready",
    title: "Synthetic task",
    resumeLine: "codex resume synthetic",
    nativeSession: "synthetic",
    firstPromptAt: "2026-10-13T01:00:01Z",
    canConfigure: true,
    canStart: true,
    canResume: true,
    canRestart: status === "running",
    settingsOpen: true,
    viewer: {
      type: "viewer-state",
      generation: 1,
      controller: true,
      canType: true,
      canResize: true,
      canTakeControl: true,
      canStop: true,
    },
    settings: {
      perm,
      typeFrom: "keyPaired",
      onQuit: "keep",
      windowMode: "open",
      model: "test-model",
      effort: "high",
    },
  }
  const control = mock(async (_id: string, _input: ControlRequest) => undefined)
  let value = run
  const adapter: RunAdapter = {
    list: async () => [value],
    start: async () => run,
    control,
    attach: () => ({
      mount: async () => {},
      write: () => {},
      onInput: () => () => {},
      resize: () => {},
      focus: () => {},
      dispose: () => {},
      setTheme: () => {},
    }),
  }
  return {
    replace: (patch: Partial<RunWindow>) => {
      value = { ...run, ...patch }
    },
    control,
    view: rtl.render(
      <RunProvider adapter={adapter}>
        <AgentSidebarHarness currentTask="task" agentRunId="synthetic" agentView="conversation" />
      </RunProvider>,
    ),
  }
}
test("a restart into Bypass waits for the person's word in the session sheet, and Cancel sends nothing", async () => {
  const h = show()
  const sheet = await h.view.findByRole("dialog", { name: "Session settings" })
  const body = rtl.within(sheet)
  rtl.fireEvent.click(await body.findByRole("radio", { name: /Full access/ }))
  expect(body.getByText(/A branch or worktree does not limit its access/)).toBeDefined()
  rtl.fireEvent.click(body.getByRole("button", { name: "Cancel" }))
  expect(h.control).not.toHaveBeenCalled()
  rtl.fireEvent.click(body.getByRole("radio", { name: /Full access/ }))
  rtl.fireEvent.click(body.getByRole("button", { name: "Use Bypass for this session" }))
  rtl.fireEvent.click(body.getByRole("button", { name: "Apply changes" }))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalledTimes(1))
  expect(h.control.mock.calls[0]?.[1]).toMatchObject({
    action: "configure",
    generation: 1,
    confirmBypass: true,
    settings: { permMode: "full-access" },
  })
})
test("recovery resumes the saved conversation with its existing permissions and generation", async () => {
  const h = show("stopped")
  rtl.fireEvent.click(await h.view.findByRole("button", { name: "Continue previous session" }))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalledTimes(1))
  expect(h.control.mock.calls[0]?.[1]).toEqual({
    action: "resume",
    mode: "continue",
    generation: 1,
  })
})

test("a native session removed after the summary yields fresh-start state after refused Resume", async () => {
  const h = show("stopped")
  await h.view.findByRole("button", { name: "Continue previous session" })
  h.replace({ canResume: false })
  h.control.mockImplementation(async () => {
    throw new Error("The native session is gone. Start a fresh run instead.")
  })
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Continue previous session" }))
  await h.view.findByText("The native session is gone. Start a fresh run instead.")
  await rtl.waitFor(() =>
    expect(h.view.queryByRole("button", { name: "Continue previous session" }) === null).toBe(true),
  )
  expect(h.view.queryByRole("button", { name: "Reconnect" })).toBeNull()
  expect(h.view.getByRole("heading", { name: "No App session connected" })).toBeDefined()
})
