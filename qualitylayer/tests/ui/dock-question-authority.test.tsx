import { afterAll, afterEach, expect, test } from "bun:test"
import type { ViewerState } from "../../src/core/run/protocol.ts"
import type { NativeAnswer } from "../../src/ui/agent-window/conversation/Question.tsx"
import type { TerminalOptions } from "../../src/ui/agent-window/view.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { AgentSidebarHarness } = await import("../helpers/AgentSidebarHarness.tsx")
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
  sessionStorage.clear()
})
afterAll(() => unmountDom(rtl))

const proof = "a".repeat(64)
const controller: ViewerState = {
  type: "viewer-state",
  generation: 1,
  controller: true,
  canType: true,
  canStop: true,
  canResize: true,
  canTakeControl: true,
  pickerProof: proof,
}

function fixture(viewer: ViewerState) {
  const run: RunWindow = {
    id: "conversation-picker",
    agent: "codex",
    cwd: "/fixture/project",
    purpose: { kind: "task", task: "fixture-task" },
    task: "fixture-task",
    generation: 1,
    status: "running",
    startPhase: "ready",
    startedAt: "2026-10-24T01:49:00Z",
    updatedAt: "2026-10-24T01:50:00Z",
    firstPromptAt: "2026-10-24T01:49:00Z",
    nativeSession: "fixture-native",
    idempotencyKey: "fixture",
    title: "Conversation picker",
    resumeLine: "",
    settings: {
      agentView: "conversation",
      perm: "own",
      typeFrom: "keyPaired",
      onQuit: "keep",
      windowMode: "open",
    },
    canConfigure: true,
  }
  let options: TerminalOptions | undefined
  let mounts = 0
  const visibility: boolean[] = []
  const answers: { answer: NativeAnswer; proof: string }[] = []
  const controls: string[] = []
  const adapter: RunAdapter = {
    list: async () => [run],
    start: async () => run,
    control: async (_id, request) => {
      controls.push(request.action)
      return run
    },
    subscribe: () => () => {},
    attach: (_run, value) => {
      options = value
      return {
        mount: async () => {
          mounts++
          value.onPresentation?.("connecting")
          value.onViewer?.(viewer)
        },
        write: () => {},
        onInput: () => () => {},
        resize: () => {},
        focus: () => {},
        dispose: () => {},
        setTheme: () => {},
        setVisible: (shown) => visibility.push(shown),
      }
    },
    conversation: async () => ({
      agent: "codex",
      source: "transcript",
      events: [],
      cursor: "1",
      truncated: false,
      checklist: null,
      question: {
        id: "fixture-call",
        agent: "codex",
        answerable: true,
        questions: [
          {
            id: "q1",
            header: "Color",
            question: "Which color for the fixture?",
            options: [{ label: "Amber" }, { label: "Other" }],
            multiSelect: false,
          },
        ],
      },
    }),
    answerPicker: async (_run, answer, suppliedProof) => {
      answers.push({ answer, proof: suppliedProof })
      return { status: "confirmed" }
    },
  }
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <AgentSidebarHarness
        currentTask="fixture-task"
        agentRunId={run.id}
        agentView="conversation"
      />
    </RunProvider>,
  )
  return { view, answers, controls, visibility, options: () => options, mounts: () => mounts }
}

test("default Conversation answers after controller replay proof while the hidden terminal is still unpainted", async () => {
  const f = fixture(controller)
  await f.view.findByText("Which color for the fixture?")
  expect(f.mounts()).toBe(1)
  expect(f.options()?.watching).toBe(false)
  expect(f.visibility).toContain(false)
  expect(f.view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
    "true",
  )
  const amber = f.view.getByRole("radio", { name: /^Amber/ }) as HTMLButtonElement
  expect(amber.disabled).toBe(false)
  rtl.fireEvent.click(amber)
  rtl.fireEvent.click(f.view.getByRole("button", { name: "Submit" }))
  await rtl.waitFor(() =>
    expect(f.answers).toEqual([
      { answer: { callId: "fixture-call", questionId: "q1", picks: ["Amber"] }, proof },
    ]),
  )
  expect(f.controls).toEqual([])
  expect(f.mounts()).toBe(1)
})

for (const [name, viewer] of [
  ["watcher", { ...controller, controller: false, canType: false, pickerProof: undefined }],
  ["missing replay proof", { ...controller, pickerProof: undefined }],
  ["stale generation", { ...controller, generation: 2 }],
] as const) {
  test(`${name} cannot answer a Conversation picker even after terminal presentation is ready`, async () => {
    const f = fixture(viewer)
    await f.view.findByText("Which color for the fixture?")
    await rtl.act(async () => f.options()?.onPresentation?.("ready"))
    const amber = f.view.getByRole("radio", { name: /^Amber/ }) as HTMLButtonElement
    expect(amber.disabled).toBe(true)
    rtl.fireEvent.click(amber.querySelector("b") as HTMLElement)
    const submit = f.view.getByRole("button", { name: "Submit" }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(f.answers).toEqual([])
    expect(f.controls).toEqual([])
  })
}
