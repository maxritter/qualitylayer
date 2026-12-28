// The Conversation view in the Agent sidebar: the switch beside the session menu, the terminal that stays
// attached underneath, the reads that merge the record (with no timer: events, output and the person's own
// actions are the only triggers), the rows, the usage, the permission card, and the composer that types
// into the agent's own window.
import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  jest,
  mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test"
import type {
  ApprovalAnswer,
  ConversationEvent,
  ConversationPage,
  ConversationSnapshot,
  ConversationUsage,
  PendingApproval,
} from "../../src/core/conversation/types.ts"
import type { AttachmentType } from "../../src/core/interaction-docs/attachments.ts"
import type { HostFrame } from "../../src/core/run/protocol.ts"
import type { TerminalOptions } from "../../src/ui/agent-window/view.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { layOutScroll } from "../helpers/scroll-layout.ts"

const rtl: Rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { AgentSidebarHarness } = await import("../helpers/AgentSidebarHarness.tsx")
const { createPulse, OUTPUT_READ_MS, useConversation } = await import(
  "../../src/ui/agent-window/conversation/useConversation.ts"
)
const { useEventStream } = await import("../../src/ui/hooks.ts")
const { AGENT_CAPABILITIES } = await import("../../src/core/run/launch-spec.ts")
const { ConversationActionsContext } = await import(
  "../../src/ui/agent-window/conversation/actions.ts"
)
const { addAwaiting, expireAwaiting, SENT_MS } = await import(
  "../../src/ui/agent-window/conversation/awaiting.ts"
)
const { queueInterrupt } = await import("../../src/ui/agent-window/conversation/queue.ts")
const { pruneDrafts, retainedDrafts } = await import(
  "../../src/ui/agent-window/conversation/draft-handoff.ts"
)
const { writeMessageDelivery } = await import("../../src/ui/agent-window/conversation/delivery.ts")

/** The page's event stream, fed by the test. */
class TestStream {
  static last: TestStream | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  constructor(readonly url: string) {
    TestStream.last = this
  }
  close() {}
  static send(type: string) {
    rtl.act(() => {
      TestStream.last?.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ type }) }))
    })
  }
}
const realStream = globalThis.WebSocket
/** The App's one stream, open before the view is, with its first hello behind it. */
function Stream() {
  useEventStream("/stream")
  return null
}
beforeEach(() => {
  writeMessageDelivery("queue")
  TestStream.last = null
  globalThis.WebSocket = TestStream as unknown as typeof WebSocket
  rtl.render(<Stream />)
  TestStream.send("hello")
})

afterEach(() => {
  globalThis.WebSocket = realStream
  setSystemTime()
  rtl.cleanup()
  pruneDrafts(new Set())
  writeMessageDelivery("steer")
  sessionStorage.clear()
  localStorage.removeItem("qualitylayer-terminal-visibility-v1")
})
afterAll(() => unmountDom(rtl))

const viewer = {
  type: "viewer-state" as const,
  generation: 1,
  controller: true,
  canType: true,
  canStop: true,
  canResize: true,
  canTakeControl: true,
}
const SETTINGS: NonNullable<RunWindow["settings"]> = {
  perm: "own",
  typeFrom: "keyPaired",
  onQuit: "keep",
  windowMode: "open",
  model: "GPT-6.1 Sol",
  effort: "High",
}

const run = (patch: Partial<RunWindow> = {}): RunWindow => ({
  id: "demo-run",
  agent: "codex",
  cwd: "/tmp/project",
  purpose: { kind: "task", task: "task" },
  task: "task",
  generation: 1,
  status: "running",
  startedAt: "2026-10-12T12:00:00Z",
  updatedAt: "2026-10-12T12:00:00Z",
  idempotencyKey: "test",
  startPhase: "ready",
  title: "A task",
  resumeLine: "codex resume synthetic",
  nativeSession: "synthetic",
  firstPromptAt: "2026-10-12T12:00:01Z",
  viewer,
  canConfigure: true,
  canResume: true,
  settings: SETTINGS,
  ...patch,
})

const user = (id: string, text: string, at?: string): ConversationEvent => ({
  id,
  kind: "user",
  text,
  ...(at ? { at } : {}),
})
const say = (id: string, text: string): ConversationEvent => ({ id, kind: "assistant", text })
const call = (
  id: string,
  tool: Extract<ConversationEvent, { kind: "tool" }>["tool"],
  target: string,
  extra: Partial<Extract<ConversationEvent, { kind: "tool" }>> = {},
): ConversationEvent => ({ id, kind: "tool", callId: id, name: tool, tool, target, ...extra })
const done = (callId: string, extra = {}): ConversationEvent => ({
  id: `${callId}-result`,
  kind: "tool-result",
  callId,
  ok: true,
  ...extra,
})
const usage = (extra: Partial<ConversationUsage> = {}): ConversationUsage => ({
  model: "GPT-6.1 Sol",
  contextWindow: 400_000,
  contextUsed: 331_000,
  input: 2_080_000,
  output: 61_700,
  cacheRead: 5_920_000,
  cacheWrite: 0,
  turns: 14,
  ...extra,
})
const snapshot = (
  events: ConversationEvent[],
  extra: Partial<ConversationSnapshot> = {},
): ConversationSnapshot => ({
  question: null,
  checklist: null,
  agent: "codex",
  source: "transcript",
  events,
  cursor: `c${events.length}`,
  truncated: false,
  ...extra,
})

type Options = {
  picker?: RunAdapter["answerPicker"]
  phone?: boolean
  agentView?: "conversation" | "terminal"
  /** What each read of the record returns; the last one repeats. */
  reads?: (ConversationSnapshot | undefined)[]
  /** What every read of the record returns right now, for a test that changes the record between reads. */
  record?: () => ConversationSnapshot
  /** The record never answers: the view is still connecting. */
  silent?: boolean
  onOpenTaskFile?: (task: string, name: string) => void
  accepts?: boolean
  /** What sending the person's answer to a permission does; it goes through by default. */
  answers?: (approval: string, decision: ApprovalAnswer) => Promise<void>
  files?: RunAdapter["attachFiles"]
  /** The turns before an event, and one event whole; the server has neither when absent. */
  earlier?: (before: string) => Promise<ConversationPage | undefined>
  whole?: (id: string) => Promise<ConversationEvent | undefined>
  /** How the server says the agent is billed; the footer's usage chip depends on it. */
  billing?: "plan" | "key" | "gateway"
  /** Whether the window's own interrupt goes through (it does by default). */
  interrupts?: boolean
  /** When and whether the native agent draws pasted images (at once by default). */
  draws?: () => Promise<boolean>
  /** Whether a question or a review of the task waits on the person. */
  awaitingYou?: boolean
  /** The run's task was made before the three steps. */
  earlierTask?: boolean
}
function show(value: RunWindow = run(), options: Options = {}) {
  let attached: TerminalOptions | undefined
  const sendInput = mock((_text: string) => options.accepts !== false)
  // The native agent drew the pasted images (or, with `draws`, when and whether the test says).
  const pasteImages = mock(
    (_paths: readonly string[]): Promise<boolean> => options.draws?.() ?? Promise.resolve(true),
  )
  const dispose = mock(() => {})
  const setVisible = mock((_visible: boolean) => {})
  const focus = mock(() => {})
  const attachmentControl = mock((_action: string) => true)
  const control = mock(async (_id?: string, _input?: unknown) => {
    if (options.interrupts === false) throw new Error("The agent did not take the interrupt.")
    return undefined
  })
  const reads = options.reads ?? [snapshot([])]
  let read = 0
  const conversation = mock(async (_run: RunWindow, _after?: string) => {
    if (options.silent) return new Promise<undefined>(() => {})
    if (options.record) return options.record()
    const next = reads[Math.min(read++, reads.length - 1)]
    return next
  })
  const attach = mock((_run: RunWindow, opts: TerminalOptions) => {
    attached = opts
    return {
      mount: async () => {
        opts.onControl?.(attachmentControl)
      },
      write: () => {},
      onInput: () => () => {},
      sendInput,
      pasteImages,
      resize: () => {},
      focus,
      dispose,
      setTheme: () => {},
      setVisible,
    }
  })
  const conversationClosed = mock(async (_run: RunWindow) => {})
  const answerApproval = mock(async (_run: RunWindow, approval: string, decision: ApprovalAnswer) =>
    options.answers?.(approval, decision),
  )
  const adapter: RunAdapter = {
    list: async () => [value],
    start: async () => value,
    control,
    attach,
    conversation,
    conversationClosed,
    answerApproval,
    answerPicker: options.picker,
    attachFiles: options.files,
    ...(options.billing
      ? {
          usage: async () =>
            ({
              agents: [
                { agent: "claude-code", billing: options.billing },
                { agent: "codex", billing: options.billing },
              ],
            }) as never,
        }
      : {}),
    ...(options.earlier || options.whole
      ? {
          conversationEarlier: async (_run: RunWindow, before: string) => options.earlier?.(before),
          conversationEvent: async (_run: RunWindow, id: string) => options.whole?.(id),
        }
      : {}),
  }
  const view = rtl.render(
    <ConversationActionsContext.Provider
      value={{
        awaitingYou: () => options.awaitingYou === true,
        earlier: () => options.earlierTask === true,
      }}
    >
      <RunProvider adapter={adapter}>
        <AgentSidebarHarness
          phone={options.phone}
          agentRunId={value.id}
          agentView={options.agentView}
          onOpenTaskFile={options.onOpenTaskFile}
        />
      </RunProvider>
    </ConversationActionsContext.Provider>,
  )
  const frame = () => view.container.querySelector<HTMLElement>(".q-run-terminal-frame")
  return {
    view,
    attach,
    dispose,
    sendInput,
    pasteImages,
    setVisible,
    control,
    conversation,
    conversationClosed,
    answerApproval,
    attachmentControl,
    frame,
    get options() {
      return attached
    },
    viewTab: (name: string | RegExp) => view.getByRole("tab", { name }),
    log: () =>
      view.queryByRole("log", {
        name: `${value.agent === "codex" ? "Codex" : "Claude Code"} conversation`,
      }),
    ready: () => rtl.waitFor(() => expect(attached).toBeDefined()),
  }
}

const textbox = (h: ReturnType<typeof show>, name = "Message Codex") =>
  h.view.getByRole("textbox", { name }) as HTMLTextAreaElement
const type = (h: ReturnType<typeof show>, words: string, name?: string) =>
  rtl.act(() => rtl.fireEvent.change(textbox(h, name), { target: { value: words } }))

test("native answers use only the current view’s live socket proof", async () => {
  const picker = mock(async () => ({ status: "refused" as const }))
  const question = {
    id: "call",
    agent: "codex" as const,
    answerable: true,
    questions: [
      {
        id: "native",
        header: "Scope",
        question: "Which accounts?",
        multiSelect: false,
        options: [{ label: "Archived" }, { label: "Current" }],
      },
    ],
  }
  const h = show(run(), { agentView: "conversation", reads: [snapshot([], { question })], picker })
  await h.ready()
  await h.view.findByRole("region", { name: "Codex asks" })
  expect(
    h.view.getByText("This native question cannot be answered here. Use Terminal."),
  ).toBeTruthy()
  const proof = "b".repeat(64)
  rtl.act(() => h.options?.onViewer?.({ ...viewer, pickerProof: proof }))
  rtl.fireEvent.click(h.view.getByRole("radio", { name: /Archived/ }))
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Submit" }))
  await rtl.waitFor(() =>
    expect(picker).toHaveBeenCalledWith(
      expect.objectContaining({ id: "demo-run" }),
      { callId: "call", questionId: "native", picks: ["Archived"] },
      proof,
      undefined,
    ),
  )
  rtl.act(() =>
    h.options?.onViewer?.({ ...viewer, controller: false, canType: false, pickerProof: undefined }),
  )
  expect((h.view.getByRole("button", { name: "Submit" }) as HTMLButtonElement).disabled).toBe(true)
  expect(picker).toHaveBeenCalledTimes(1)
  expect(h.view.container.textContent).not.toContain(proof)
})

test("the switch sits right before Agent controls and Terminal is chosen for an engineer", async () => {
  const h = show()
  await h.ready()
  const group = h.view.getByRole("tablist", { name: "Conversation, Terminal and Files" })
  const controls = h.view.getByRole("button", { name: "Agent controls" })
  expect(group.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(group.closest(".rs-top")).toBe(controls.closest(".rs-top"))
  expect(group.querySelectorAll('[role="tab"]')).toHaveLength(3)
  expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true")
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("false")
  expect(h.viewTab(CONVERSATION_TAB).textContent).toBe("Conversation")
  // Only the checked radio is a tab stop.
  expect(h.viewTab("Terminal").tabIndex).toBe(0)
  expect(h.viewTab(CONVERSATION_TAB).tabIndex).toBe(-1)
})

test("a persisted launch view wins over global defaults in a fresh window, while old runs retain fallback", async () => {
  const launched = run()
  if (!launched.settings) throw new Error("Expected native settings")
  launched.settings = { ...launched.settings, agentView: "conversation" }
  const first = show(launched, { agentView: "terminal" })
  await first.ready()
  expect(first.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  rtl.fireEvent.click(first.viewTab("Terminal"))
  expect(first.viewTab("Terminal").getAttribute("aria-selected")).toBe("true")
  first.view.unmount()
  sessionStorage.clear()
  const fresh = show(launched, { agentView: "terminal" })
  await fresh.ready()
  expect(fresh.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  fresh.view.unmount()
  const old = show(run(), { agentView: "conversation" })
  await old.ready()
  expect(old.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
})

test("switching draws the conversation instead of the terminal, which stays attached underneath", async () => {
  const h = show(run(), { reads: [snapshot([user("u1", "Plan the change"), say("a1", "On it.")])] })
  await h.ready()
  expect(h.frame()?.hidden).toBe(false)
  rtl.act(() => rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB)))
  const log = await h.view.findByRole("log", { name: "Codex conversation" })
  expect(log.textContent).toContain("Plan the change")
  expect(h.frame()?.hidden).toBe(true)
  expect(h.view.container.querySelector("[data-terminal-surface]")).not.toBeNull()
  expect(h.setVisible).toHaveBeenLastCalledWith(false)
  rtl.act(() => rtl.fireEvent.click(h.viewTab("Terminal")))
  expect(h.view.queryByRole("log")).toBeNull()
  expect(h.frame()?.hidden).toBe(false)
  expect(h.setVisible).toHaveBeenLastCalledWith(true)
  // The PTY attachment was never rebuilt or dropped.
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.dispose).not.toHaveBeenCalled()
  expect(JSON.parse(sessionStorage.getItem("qualitylayer-agent-view-v1") ?? "{}")).toEqual({
    "demo-run": "terminal",
  })
})

test("a window follows the default from Settings until the person switches it", async () => {
  const h = show(run(), { agentView: "conversation", reads: [snapshot([user("u1", "Hi")])] })
  await h.ready()
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(h.frame()?.hidden).toBe(true)
})

test("arrow keys move between the two options", async () => {
  const h = show(run(), { reads: [snapshot([user("u1", "Hi")])] })
  await h.ready()
  rtl.act(() => rtl.fireEvent.keyDown(h.viewTab("Terminal"), { key: "ArrowLeft" }))
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  expect(document.activeElement).toBe(h.viewTab(CONVERSATION_TAB))
  rtl.act(() => rtl.fireEvent.keyDown(h.viewTab(CONVERSATION_TAB), { key: "ArrowRight" }))
  expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true")
  expect(document.activeElement).toBe(h.viewTab("Terminal"))
})

// Folding to icons is measured from the tab row, which only a browser lays out:
// terminal-workspace.spec.ts narrows and widens the sidebar and checks both ways.
test("the switch names Conversation and Terminal until the tab row is measured short of room", async () => {
  const h = show(run(), { phone: true })
  await h.ready()
  const conversation = h.viewTab(CONVERSATION_TAB)
  expect(conversation.textContent).toBe("Conversation")
  expect(conversation.getAttribute("aria-label")).toBe("Conversation")
  expect(h.viewTab("Terminal").textContent).toBe("Terminal")
})

test("another agent has the terminal only, and a plain shell has no switch", async () => {
  const other = show(run({ agent: "other", resumeLine: "agent" }))
  await other.ready()
  const off = other.viewTab(CONVERSATION_TAB)
  expect(off.getAttribute("aria-disabled")).toBe("true")
  expect(off.getAttribute("title")).toBe("Not shown for another agent")
  rtl.act(() => rtl.fireEvent.click(off))
  expect(other.viewTab("Terminal").getAttribute("aria-selected")).toBe("true")
  expect(other.conversation).not.toHaveBeenCalled()
  rtl.cleanup()
  const shell = show(
    run({ purpose: { kind: "terminal", shell: true, context: { kind: "task", task: "task" } } }),
  )
  await shell.ready()
  expect(shell.view.queryByRole("radiogroup", { name: "Show the agent as" })).toBeNull()
})

test("the footer names model and effort without repeating the agent identity, and keeps a word only while it loads", async () => {
  const connecting = show(run(), { agentView: "conversation", silent: true })
  await connecting.ready()
  expect(connecting.view.container.querySelector(".cv-state")?.textContent).toBe("Connecting")
  expect(connecting.view.getByText("Reading Codex’s conversation")).toBeTruthy()
  rtl.cleanup()
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")], { state: "idle" })],
  })
  await h.ready()
  await h.view.findByRole("log", { name: "Codex conversation" })
  const strip = h.view.container.querySelector(".cv-session-meta") as HTMLElement
  expect(strip.textContent).not.toContain("Codex")
  expect(strip.textContent).toContain("GPT-6.1 Sol")
  expect(strip.textContent).toContain("High")
  expect(strip.querySelector(".cv-state")).toBeNull()
})

test("partial history never presents an old model or Ready and can continue to current metadata", async () => {
  const { Conversation } = await import("../../src/ui/agent-window/conversation/Conversation.tsx")
  jest.useFakeTimers()
  let current = false
  const load = mock(async () =>
    snapshot([say("a1", "Saved reply")], {
      hasMore: !current,
      state: "idle",
      usage: usage({
        model: current ? "current-session-model" : "old-session-model",
        effort: "low",
      }),
    }),
  )
  try {
    const view = rtl.render(
      <Conversation
        // A session this page has not shown before: nothing known to keep while history loads.
        run={run({ id: "run-partial-history" })}
        agentName="Codex"
        load={load}
        on
        active
        started
        waiting={false}
        readOnly={false}
        viewer={viewer}
        busy={false}
        canInterrupt={false}
        canResume={false}
        send={() => true}
        onInterrupt={() => {}}
        onTakeControl={() => {}}
        onResume={() => {}}
        onShowTerminal={() => {}}
      />,
    )
    for (let n = 0; n < 40; n++)
      await rtl.act(async () => {
        jest.advanceTimersByTime(250)
      })
    const footer = () => view.container.querySelector(".cv-session-meta") as HTMLElement
    expect(footer().textContent).toContain("Loading conversation")
    expect(footer().textContent).toContain("Model unavailable")
    expect(footer().textContent).not.toContain("old-session-model")
    expect(footer().textContent).not.toContain("GPT-6.1 Sol")
    expect(footer().querySelector(".cv-ctx-anchor")).toBeNull()
    current = true
    await rtl.act(async () =>
      rtl.fireEvent.click(view.getByRole("button", { name: "Continue loading" })),
    )
    expect(footer().textContent).toContain("current-session-model")
    expect(footer().querySelector(".cv-state")).toBeNull()
    expect(view.queryByRole("button", { name: "Continue loading" })).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})

test("the header keeps the chosen model's readable name when the native record supplies a full model id", async () => {
  const h = show(
    run({
      agent: "claude-code",
      settings: { ...SETTINGS, model: "sonnet", effort: "high" },
    }),
    {
      agentView: "conversation",
      reads: [
        snapshot([user("u1", "Hi")], {
          agent: "claude-code",
          usage: { ...usage(), model: "claude-sonnet-5-5" },
        }),
      ],
    },
  )
  await h.view.findByRole("log", { name: "Claude Code conversation" })
  const header = h.view.container.querySelector(".cv-picks")?.textContent
  expect(header).toContain("Sonnet")
  expect(header).not.toContain("claude-sonnet-5-5")
})

test("a hidden working Conversation stops its elapsed clock while keeping the session attached", async () => {
  const intervals = spyOn(globalThis, "setInterval")
  const cleared = spyOn(globalThis, "clearInterval")
  try {
    const h = show(run(), {
      agentView: "conversation",
      reads: [snapshot([user("u1", "Hi")], { state: "working" })],
    })
    await h.view.findByRole("log", { name: "Codex conversation" })
    const clock = intervals.mock.calls.findIndex((call) => call[1] === 1000)
    expect(clock).toBeGreaterThanOrEqual(0)
    const timer = intervals.mock.results[clock]?.value
    rtl.fireEvent.click(h.view.getByRole("tab", { name: "Files" }))
    await rtl.waitFor(() => expect(cleared.mock.calls.some((call) => call[0] === timer)).toBe(true))
    expect(h.attach).toHaveBeenCalledTimes(1)
    expect(h.dispose).not.toHaveBeenCalled()
  } finally {
    rtl.cleanup()
    intervals.mockRestore()
    cleared.mockRestore()
  }
})

test("the footer is silent while the agent works or waits; the log and the card say it", async () => {
  const since = new Date(Date.now() - 48_000).toISOString()
  const working = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go", since)], { state: "working" })],
  })
  await working.ready()
  await working.view.findByRole("log", { name: "Codex conversation" })
  expect(working.view.container.querySelector(".cv-state")).toBeNull()
  rtl.cleanup()
  const waiting = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go")], { state: "working" })],
  })
  await waiting.ready()
  await waiting.view.findByRole("log", { name: "Codex conversation" })
  expect(waiting.view.container.querySelector(".cv-state")).toBeNull()
  const card = waiting.view.getByRole("region", { name: "Codex is waiting for your answer" })
  expect(card.textContent).toContain("Codex is waiting for your answer")
  // The strip under the terminal does not repeat it in the conversation.
  expect(waiting.view.queryByText("Codex is waiting for your answer in the window.") === null).toBe(
    true,
  )
  // Words typed now would answer the agent's question, so the composer waits for the terminal.
  expect(textbox(waiting).disabled).toBe(true)
  expect(textbox(waiting).getAttribute("placeholder")).toBe("Message Codex")
  rtl.act(() =>
    rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Answer in the terminal" })),
  )
  expect(waiting.view.queryByRole("log")).toBeNull()
  expect(waiting.frame()?.hidden).toBe(false)
  expect(waiting.viewTab("Terminal").getAttribute("aria-selected")).toBe("true")
  expect(waiting.view.queryByText("Codex is waiting for your answer in the window.") !== null).toBe(
    true,
  )
})

test("a session the record cannot show offers the terminal", async () => {
  const h = show(run(), { agentView: "conversation", reads: [undefined] })
  await h.ready()
  await h.view.findByText("This session’s conversation can’t be read here")
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Show in terminal" })))
  expect(h.frame()?.hidden).toBe(false)
})

test("Thinking formats exposed native headings and code while retaining newlines and literal HTML safely", async () => {
  const text =
    "**Evaluating memory search relevance**\n\nKeep `memory_search` output.\nSecond line stays.\n\n<img src=x onerror=alert(1)> **literal <b>tag</b>**\nUnclosed **marker"
  const h = show(run(), {
    agentView: "conversation",
    reads: [
      snapshot(
        [
          user("thinking-user", "Inspect the memory"),
          { id: "thinking-format", kind: "thinking", text, seconds: 9 },
        ],
        { state: "working" },
      ),
    ],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  const toggle = h.view.getByRole("button", { name: "Thinking · 9 s" })
  expect(h.view.container.querySelector(".cv-think p")).toBeNull()
  rtl.fireEvent.click(toggle)
  const thought = h.view.container.querySelector(".cv-think .cv-say")
  expect(thought).not.toBeNull()
  expect(thought?.querySelector("strong")?.textContent).toBe("Evaluating memory search relevance")
  expect(thought?.querySelector("code")?.textContent).toBe("memory_search")
  const paragraphs = Array.from(thought?.querySelectorAll("p") ?? [])
  expect(paragraphs.map((paragraph) => paragraph.textContent).join("\n\n")).toBe(
    "Evaluating memory search relevance\n\nKeep memory_search output.\nSecond line stays.\n\n<img src=x onerror=alert(1)> literal <b>tag</b>\nUnclosed **marker",
  )
  expect(thought?.querySelector("img, script, b")).toBeNull()
  expect(thought?.querySelectorAll("strong")).toHaveLength(2)
  rtl.fireEvent.click(toggle)
  expect(h.view.container.querySelector(".cv-think p")).toBeNull()
})

test("calls group by kind, subagents nest, and results and output open from their rows", async () => {
  const events = [
    user("u1", "Look around"),
    call("r1", "read", "/tmp/project/src/a.ts"),
    done("r1", { summary: "10 lines" }),
    call("r2", "read", "/tmp/project/src/b.ts"),
    done("r2", { summary: "20 lines" }),
    call("r3", "read", "/tmp/project/src/c.ts"),
    done("r3", { summary: "30 lines" }),
    call("g1", "search", "requestId in src/"),
    done("g1", { summary: "14 matches", output: "src/a.ts:1: requestId" }),
    call("sub", "subagent", "Find the logs", { detail: "locator" }),
    call("sub-r", "read", "/tmp/project/infra/lifecycle.tf", { parent: "sub" }),
    done("sub-r", { summary: "40 lines", parent: "sub" }),
    { id: "sub-say", kind: "assistant", text: "Kept for ninety days.", parent: "sub" },
    done("sub", { summary: "Done · 3 steps" }),
    call("q", "qualitylayer", "qualitylayer plan validate", { detail: "plan validate" }),
    done("q", { summary: "Plan validates" }),
    { id: "t1", kind: "thinking", seconds: 9, text: "Weigh the retry path first." },
    { id: "k1", kind: "unknown", label: "web_search_call" },
    { id: "err", kind: "error", text: "The model request failed." },
    { id: "cmp", kind: "compaction", before: 182_000, after: 31_000 },
    user("u2", "Continue"),
    { id: "t2", kind: "thinking", seconds: 4, text: "Nothing more to weigh." },
    { id: "end", kind: "turn-end", durationMs: 112_000, tokens: 38_000 },
  ] satisfies ConversationEvent[]
  const h = show(run(), { agentView: "conversation", reads: [snapshot(events)] })
  await h.view.findByRole("log", { name: "Codex conversation" })

  // The first turn is past: its thinking and calls are folded into one line, the rest stays open.
  expect(h.view.queryByRole("button", { name: /Read\s*3 files/ })).toBeNull()
  expect(h.view.getByText("Plan validates").getAttribute("title")).toBe(
    "qualitylayer plan validate",
  )
  expect(h.view.getByText("The model request failed.")).toBeTruthy()
  expect(h.view.getByText("1 event this view doesn’t show yet")).toBeTruthy()
  expect(h.view.getByRole("button", { name: "Worked for 1 min 52 s · 38K tokens" })).toBeTruthy()
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Worked" })))

  // Three reads are one row; it opens to the three.
  const group = h.view.getByRole("button", { name: /Read\s*3 files/ })
  expect(group.getAttribute("aria-expanded")).toBe("false")
  expect(h.view.queryByText("src/a.ts")).toBeNull()
  rtl.act(() => rtl.fireEvent.click(group))
  expect(group.getAttribute("aria-expanded")).toBe("true")
  for (const path of ["src/a.ts", "src/b.ts", "src/c.ts"])
    expect(h.view.getByText(path)).toBeTruthy()

  // A search opens to its output.
  const search = h.view.getByRole("button", { name: /Searched\s*requestId in src\// })
  rtl.act(() => rtl.fireEvent.click(search))
  expect(h.view.getByText("src/a.ts:1: requestId")).toBeTruthy()

  // A subagent's own calls and last message are under it.
  const sub = h.view.getByRole("button", { name: /Subagent\s*locator/ })
  expect(h.view.queryByText("Kept for ninety days.")).toBeNull()
  rtl.act(() => rtl.fireEvent.click(sub))
  expect(h.view.getByText("Kept for ninety days.")).toBeTruthy()
  expect(h.view.getByText("infra/lifecycle.tf")).toBeTruthy()

  // QualityLayer's own calls read in words; the command is in the row's details.
  const ql = h.view.getByText("Plan validates").closest(".cv-tool") as HTMLElement
  expect(ql.textContent).not.toContain("plan validate ")
  rtl.act(() => rtl.fireEvent.click(ql))
  expect(h.view.getAllByText("qualitylayer plan validate").length).toBeGreaterThan(0)

  // Thinking opens to its text with its seconds in the fold.
  const think = h.view.getByRole("button", { name: "Thinking · 9 s" })
  expect(h.view.queryByText("Weigh the retry path first.")).toBeNull()
  rtl.act(() => rtl.fireEvent.click(think))
  expect(h.view.getByText("Weigh the retry path first.")).toBeTruthy()

  // Entries this view cannot draw offer the terminal; errors and compaction are marked.
  expect(h.view.getByText("1 event this view doesn’t show yet")).toBeTruthy()
  expect(h.view.getByText("The model request failed.")).toBeTruthy()
  expect(h.view.getByText("Conversation compacted · 182K → 31K tokens")).toBeTruthy()
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Show in terminal" })))
  expect(h.frame()?.hidden).toBe(false)
})

test("an edit shows what changed, a task file opens in the Reader, and others only name their path", async () => {
  const opened: [string, string][] = []
  const plan = "/tmp/project/docs/plans/task/01-plan.md"
  const patch =
    "--- 01-plan.md\n+++ 01-plan.md\n@@ -1,2 +1,3 @@ Heading\n keep\n-old line\n+new line\n+added line"
  const events = [
    user("u1", "Write the Plan"),
    call("e1", "edit", plan),
    done("e1", { diff: { path: plan, added: 2, removed: 1, patch } }),
    call("e2", "edit", "/tmp/project/src/index.ts"),
    done("e2", { diff: { path: "/tmp/project/src/index.ts", added: 1, removed: 0 } }),
  ] satisfies ConversationEvent[]
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot(events, { state: "working" })],
    onOpenTaskFile: (task, name) => opened.push([task, name]),
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  const edit = h.view.getByRole("button", { name: /Edited\s*docs\/plans\/task\/01-plan\.md/ })
  expect(edit.textContent).toContain("+2")
  expect(edit.textContent).toContain("−1")
  expect(h.view.getByText("Task file · the Plan")).toBeTruthy()
  // Only the Plan file offers the Reader.
  expect(h.view.getAllByRole("button", { name: "Open in Reader" })).toHaveLength(1)
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Open in Reader" })))
  expect(opened).toEqual([["task", "01-plan.md"]])
  using _ = layOutScroll(".cv-diff", { content: 600, shown: 240 })
  rtl.act(() => rtl.fireEvent.click(edit))
  const diff = h.view.getByRole("region", { name: `Diff of ${plan}` })
  expect(diff.tabIndex).toBe(0)
  expect(rtl.within(diff).getByText("new line")).toBeTruthy()
  expect(diff.querySelectorAll(".q-ln.add")).toHaveLength(2)
  expect(diff.querySelectorAll(".q-ln.del")).toHaveLength(1)
})

test("a long session opens at its latest turn and draws only the turns near the window", async () => {
  const events: ConversationEvent[] = []
  for (let n = 0; n < 90; n++)
    events.push(
      user(`u${n}`, `Question ${n}`),
      say(`a${n}`, `Answer ${n}`),
      say(`b${n}`, `More ${n}`),
    )
  const h = show(run(), { agentView: "conversation", reads: [snapshot(events)] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(h.view.queryByRole("button", { name: /earlier messages/ })).toBeNull()
  // Opening shows the latest turn; the turns far from the window are not drawn until it moves there.
  expect(h.view.getByText("Question 89")).toBeTruthy()
  expect(h.view.queryByText("Question 0")).toBeNull()
})

test("the context button opens the usage with the session's tokens and, billed by use, its estimated cost", async () => {
  const priced = show(run({ agent: "claude-code", resumeLine: "claude" }), {
    agentView: "conversation",
    billing: "key",
    reads: [
      snapshot([user("u1", "Hi")], {
        agent: "claude-code",
        usage: usage({
          model: "Opus 5.5",
          contextWindow: 1_000_000,
          contextUsed: 180_000,
          estimatedUsd: 0.84,
        }),
      }),
    ],
  })
  await priced.view.findByRole("log", { name: "Claude Code conversation" })
  const button = priced.view.getByRole("button", {
    name: "Context 18 percent used · usage details",
  })
  expect(button.textContent).toBe("Context 18%")
  rtl.act(() => rtl.fireEvent.click(button))
  const popover = await rtl
    .within(document.body)
    .findByRole("dialog", { name: "Usage and context" })
  const text = popover.textContent ?? ""
  expect(text).toContain("18 % · 180K of 1M tokens")
  expect(text).not.toContain("near the limit")
  for (const word of ["Input", "Output", "Cache read", "Cache write", "Turns"])
    expect(rtl.within(popover).getByText(word)).toBeTruthy()
  expect(text).toContain("2.1M")
  expect(text).toContain("5.9M")
  // The footer already names the model: the popover does not repeat it.
  expect(rtl.within(popover).queryByText("Model")).toBeNull()
  expect(text).not.toContain("Opus 5.5")
  // The estimate is on the page at once, as an estimate: no link to show it, and not what the agent reports.
  expect(text).toContain("$0.84")
  expect(rtl.within(popover).queryByRole("button", { name: "Show" })).toBeNull()
  expect(text).not.toContain("as Claude Code reports it")
  expect(
    rtl.within(popover).getByRole("button", { name: "How the estimate is worked out" }),
  ).toBeTruthy()
  // Where the numbers come from is a tooltip behind an info mark, not a footnote.
  expect(text).not.toContain("Read from Claude Code")
  expect(
    rtl.within(popover).getByRole("button", {
      name: "Source: Read from Claude Code’s session record. It updates when the agent saves a message.",
    }),
  ).toBeTruthy()
})

test("without a price it says so, near the limit it says that, and without a window it shows tokens", async () => {
  const near = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")], { usage: usage() })],
  })
  await near.view.findByRole("log", { name: "Codex conversation" })
  rtl.act(() =>
    rtl.fireEvent.click(near.view.getByRole("button", { name: /Context 83 percent used/ })),
  )
  const popover = await rtl
    .within(document.body)
    .findByRole("dialog", { name: "Usage and context" })
  expect(popover.textContent).toContain("83 % · 331K of 400K tokens · near the limit")
  expect(popover.textContent).toContain("Not priced · Codex reports tokens only")
  expect(
    rtl.within(popover).getByRole("button", { name: /^Source: Read from Codex’s session file\./ }),
  ).toBeTruthy()
  rtl.cleanup()
  const unknown = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")], { usage: usage({ contextWindow: undefined }) })],
  })
  await unknown.view.findByRole("log", { name: "Codex conversation" })
  const button = unknown.view.getByRole("button", { name: "Context 331K tokens · usage details" })
  expect(button.textContent).toBe("331K tokens")
})

test("Enter sends the message as a bracketed paste and Enter, Shift+Enter adds a line", async () => {
  const h = show(run(), { agentView: "conversation", reads: [snapshot([user("u1", "Hi")])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(textbox(h).getAttribute("placeholder")).toBe("Message Codex")
  expect(h.view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
  type(h, "Explain the retry path\nin two lines")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter", shiftKey: true }))
  expect(h.sendInput).not.toHaveBeenCalled()
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  expect(h.sendInput).toHaveBeenCalledTimes(1)
  expect(h.sendInput).toHaveBeenCalledWith(
    "\x1b[200~Explain the retry path\nin two lines\x1b[201~\r",
  )
  await rtl.waitFor(() => expect(textbox(h).value).toBe(""))
  // Until the record shows it, the message waits as a chip.
  expect(h.view.getByRole("list", { name: "Messages waiting to appear" }).textContent).toContain(
    "Awaiting agent",
  )
  expect(
    h.view.getByRole("list", { name: "Messages waiting to appear" }).textContent,
  ).not.toContain("Sent")
})

test("a message the terminal refuses keeps its words and says so", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")])],
    accepts: false,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "Hello")
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Send" })))
  expect((await h.view.findByRole("alert")).textContent).toContain("Codex didn’t get the message")
  expect(textbox(h).value).toBe("Hello")
})

test("while it works a message waits in the App's queue, and Interrupt and Esc interrupt", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" })],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(textbox(h).getAttribute("placeholder")).toBe("Message Codex")
  type(h, "Also the refund")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  // The agent is busy: the message is held here, not typed into its window.
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(textbox(h).value).toBe("")
  const queue = h.view.getByRole("list", { name: "Messages waiting to appear" })
  expect(queue.textContent).toContain("Queued")
  expect(queue.textContent).toContain("Also the refund")
  expect(h.view.getByRole("button", { name: "Interrupt and send" })).toBeTruthy()
  expect(h.view.getByRole("button", { name: "Remove from queue" })).toBeTruthy()
  // Interrupt uses the window's own action, from the button and from Esc.
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: /^Interrupt\b(?! and)/ })))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalledTimes(1))
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Escape" }))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalledTimes(2))
  expect(h.control).toHaveBeenCalledWith("demo-run", { action: "interrupt", generation: 1 })
  expect(h.sendInput).not.toHaveBeenCalled()
})

test("while a question waits on the person, an answer typed in the composer goes to the agent at once, not into the queue", async () => {
  const h = show(run(), {
    agentView: "conversation",
    awaitingYou: true,
    reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" })],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "1")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(h.sendInput.mock.calls[0]?.[0]).toContain("1")
  expect(h.view.container.querySelector("[data-held]") === null).toBe(true)
  expect(textbox(h).value).toBe("")
})

test("Interrupt and send interrupts the agent, then sends the queued words at once", async () => {
  const sent = snapshot([user("u1", "Go"), user("u2", "Also the refund")], { state: "working" })
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" }), sent],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "Also the refund")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  expect(h.sendInput).not.toHaveBeenCalled()
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Interrupt and send" })))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(h.control).toHaveBeenCalledWith("demo-run", { action: "interrupt", generation: 1 })
  expect(h.sendInput).toHaveBeenCalledWith("\x1b[200~Also the refund\x1b[201~\r")
  // The interrupt reached the agent before the words did.
  expect(h.control.mock.invocationCallOrder[0]).toBeLessThan(
    h.sendInput.mock.invocationCallOrder[0] ?? 0,
  )
  // Once the record shows the message, nothing waits any more, and nothing was sent twice.
  await rtl.waitFor(() => expect(h.view.container.querySelector(".cv-queue") === null).toBe(true))
  expect(h.sendInput).toHaveBeenCalledTimes(1)
  expect(h.view.getByText("Also the refund")).toBeTruthy()
})

test("a failed interrupt keeps the message queued and sends nothing", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" })],
    interrupts: false,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "Also the refund")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Interrupt and send" })))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalledTimes(1))
  await rtl.waitFor(() =>
    expect(h.view.getByRole("list", { name: "Messages waiting to appear" }).textContent).toContain(
      "Also the refund",
    ),
  )
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.view.getByRole("button", { name: "Interrupt and send" })).toBeTruthy()
})

test("Remove from queue drops the message and keeps its words in the composer", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" })],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "Also the refund")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  type(h, "and the tax")
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Remove from queue" })))
  expect(h.view.container.querySelector(".cv-queue") === null).toBe(true)
  // The words come back ahead of whatever was typed since, so nothing is lost.
  expect(textbox(h).value).toBe("Also the refund\nand the tax")
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.control).not.toHaveBeenCalled()
})

test("a queued message goes out by itself when the turn ends, in the order it was queued", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [
      snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" }),
      snapshot([user("u1", "Go")], { state: "idle" }),
    ],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "First")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  type(h, "Second")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.view.getAllByRole("button", { name: "Remove from queue" })).toHaveLength(2)
  TestStream.send("live-changed")
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(2))
  expect(h.sendInput.mock.calls.map((call) => call[0])).toEqual([
    "\x1b[200~First\x1b[201~\r",
    "\x1b[200~Second\x1b[201~\r",
  ])
  expect(h.control).not.toHaveBeenCalled()
  // The second message leaves the queued list when its delivery returns, and the page draws that a
  // moment after the agent got the words (they then wait as "Awaiting agent"): waiting for the second
  // paste is not waiting for the list to empty. Read at once, the page still showed the message as
  // queued on a loaded runner (7 runs in 40 under CPU saturation).
  await rtl.waitFor(() =>
    expect(h.view.queryAllByRole("button", { name: "Remove from queue" })).toHaveLength(0),
  )
  expect(h.view.queryByRole("button", { name: "Interrupt and send" })).toBeNull()
})

for (const agent of ["claude-code", "codex", "copilot", "pi", "opencode", "cursor"] as const)
  test(`${agent} steers with one paste and Enter per message, without an interrupt or empty second Enter`, async () => {
    writeMessageDelivery("steer")
    const h = show(run({ agent }), {
      agentView: "conversation",
      reads: [snapshot([user("u1", "Go")], { agent, state: "working" })],
    })
    await h.view.findByRole("log")
    const field = h.view.getByRole("textbox")
    for (const text of ["First direction", "Second direction"]) {
      rtl.fireEvent.change(field, { target: { value: text } })
      rtl.fireEvent.keyDown(field, { key: "Enter" })
      await rtl.waitFor(() =>
        expect(h.sendInput.mock.calls.at(-1)?.[0]).toBe(`\x1b[200~${text}\x1b[201~\r`),
      )
      rtl.fireEvent.keyDown(field, { key: "Enter" })
    }
    expect(h.sendInput).toHaveBeenCalledTimes(2)
    expect(h.control).not.toHaveBeenCalled()
    expect(h.view.queryByRole("button", { name: "Remove from queue" })).toBeNull()
  })

for (const agent of ["grok", "antigravity"] as const)
  test(`${agent} safely queues despite the default steering preference`, async () => {
    writeMessageDelivery("steer")
    const h = show(run({ agent }), {
      agentView: "conversation",
      reads: [snapshot([user("u1", "Go")], { agent, state: "working" })],
    })
    await h.view.findByRole("log")
    const field = h.view.getByRole("textbox")
    rtl.fireEvent.change(field, { target: { value: "Next task" } })
    expect(h.view.getByText("This agent receives messages after its current turn.")).toBeTruthy()
    rtl.fireEvent.keyDown(field, { key: "Enter" })
    expect(h.view.getByRole("button", { name: "Remove from queue" })).toBeTruthy()
    expect(h.sendInput).not.toHaveBeenCalled()
    expect(h.control).not.toHaveBeenCalled()
  })

test("native steering cannot type through a permission wait", async () => {
  writeMessageDelivery("steer")
  const h = show(run({ terminalPrompt: "permission" }), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go")], { state: "working" })],
  })
  await h.view.findByRole("log")
  expect(h.view.getByRole("textbox")).toHaveProperty("disabled", true)
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.control).not.toHaveBeenCalled()
})

test("Terminal switches keep ordered messages queued beside the newer draft, then send once", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [
      snapshot([user("u1", "Go")], { state: "working" }),
      snapshot([user("u1", "Go")], { state: "working" }),
      snapshot([user("u1", "Go")], { state: "idle" }),
    ],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  type(h, "Also the refund")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  type(h, "Then the tax")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
  type(h, "Still drafting")
  rtl.act(() => rtl.fireEvent.click(h.viewTab("Terminal")))
  rtl.act(() => rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB)))
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(textbox(h).value).toBe("Still drafting")
  expect(h.view.getAllByRole("button", { name: "Remove from queue" })).toHaveLength(2)
  expect(retainedDrafts("demo-run")?.queue?.items.map((item) => item.text)).toEqual([
    "Also the refund",
    "Then the tax",
  ])
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.control).not.toHaveBeenCalled()
  TestStream.send("live-changed")
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(2))
  expect(h.sendInput.mock.calls.map((call) => call[0])).toEqual([
    "\x1b[200~Also the refund\x1b[201~\r",
    "\x1b[200~Then the tax\x1b[201~\r",
  ])
  expect(textbox(h).value).toBe("Still drafting")
  expect(h.control).not.toHaveBeenCalled()
})

// Steering types the message into the agent's window at once; Claude Code holds it as queued until its
// next step, and its Terminal shows it so. The Conversation lists it as Awaiting agent until the record has it.
test("a message the agent has not taken in yet is listed again after Terminal and back, until the record shows it", async () => {
  writeMessageDelivery("steer")
  let record = snapshot([user("u1", "Go")], { agent: "claude-code", state: "working" })
  const h = show(run({ agent: "claude-code" }), {
    agentView: "conversation",
    record: () => record,
  })
  const waiting = () => h.view.queryByRole("list", { name: "Messages waiting to appear" })
  await h.view.findByRole("log", { name: "Claude Code conversation" })
  type(h, "Also the refund", "Message Claude Code")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h, "Message Claude Code"), { key: "Enter" }))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(waiting()?.textContent).toContain("Awaiting agent")
  expect(waiting()?.textContent).toContain("Also the refund")

  rtl.act(() => rtl.fireEvent.click(h.viewTab("Terminal")))
  expect(h.log()).toBeNull()
  rtl.act(() => rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB)))
  await h.view.findByRole("log", { name: "Claude Code conversation" })
  // The agent still has it queued: coming back shows it again, sent once and not typed again.
  expect(waiting()?.textContent).toContain("Awaiting agent")
  expect(waiting()?.textContent).toContain("Also the refund")
  expect(h.sendInput).toHaveBeenCalledTimes(1)

  // The agent takes it in at its next step: the record has it, and nothing waits any more.
  record = snapshot([user("u1", "Go"), user("u2", "Also the refund")], {
    agent: "claude-code",
    state: "working",
  })
  TestStream.send("live-changed")
  await rtl.waitFor(() => expect(waiting()).toBeNull())
  expect(h.view.getByText("Also the refund")).toBeTruthy()
})

test("an unconfirmed send keeps the text across views and accepts a late acknowledgment", async () => {
  const window = run({ agent: "antigravity" })
  let record = snapshot([user("u1", "Go")], { agent: "antigravity" })
  const h = show(window, { agentView: "conversation", record: () => record })
  await h.view.findByRole("log")
  const sentAt = Date.now()
  const transmitted = '"/fixture/attached report.csv"\n\nCheck the final two rows'
  rtl.act(() => {
    addAwaiting(window, "Check the final two rows", new Set(["u1"]), sentAt, transmitted)
    addAwaiting(window, "/usage", new Set(["u1"]), sentAt)
    expireAwaiting(window, sentAt + SENT_MS)
  })
  const notice = h.view.getByRole("region", { name: "Message delivery" })
  expect(notice.textContent).toContain("Delivery unconfirmed")
  expect(notice.textContent).toContain("Check the final two rows")
  expect(h.view.queryByText("/usage")).toBeNull()
  expect(rtl.within(notice).getByRole("button", { name: "Copy text" })).toBeTruthy()
  rtl.act(() =>
    rtl.fireEvent.click(rtl.within(notice).getByRole("button", { name: "Open Terminal" })),
  )
  rtl.act(() => rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB)))
  await h.view.findByRole("region", { name: "Message delivery" })
  record = snapshot([user("u1", "Go"), user("u2", transmitted)], {
    agent: "antigravity",
  })
  TestStream.send("live-changed")
  await rtl.waitFor(() =>
    expect(h.view.queryByRole("region", { name: "Message delivery" })).toBeNull(),
  )
  expect(h.sendInput).toHaveBeenCalledTimes(0)
})

test("a message the agent has not taken in yet is listed again when the whole viewer was closed and opened", async () => {
  writeMessageDelivery("steer")
  const options: Options = {
    agentView: "conversation",
    record: () => snapshot([user("u1", "Go")], { agent: "claude-code", state: "working" }),
  }
  const h = show(run({ agent: "claude-code" }), options)
  await h.view.findByRole("log", { name: "Claude Code conversation" })
  type(h, "Also the refund", "Message Claude Code")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h, "Message Claude Code"), { key: "Enter" }))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  h.view.unmount()
  const next = show(run({ agent: "claude-code" }), options)
  await next.view.findByRole("log", { name: "Claude Code conversation" })
  expect(next.view.getByRole("list", { name: "Messages waiting to appear" }).textContent).toContain(
    "Also the refund",
  )
  // A restarted generation never inherits a message typed into the old one.
  next.view.unmount()
  const restarted = show(run({ agent: "claude-code", generation: 2 }), options)
  await restarted.view.findByRole("log", { name: "Claude Code conversation" })
  expect(restarted.view.queryByRole("list", { name: "Messages waiting to appear" })).toBeNull()
})

test("a message the record showed while the Terminal was open is not listed as waiting when Conversation returns", async () => {
  writeMessageDelivery("steer")
  let record = snapshot([user("u1", "Go")], { agent: "claude-code", state: "working" })
  const h = show(run({ agent: "claude-code" }), {
    agentView: "conversation",
    record: () => record,
  })
  await h.view.findByRole("log", { name: "Claude Code conversation" })
  type(h, "Also the refund", "Message Claude Code")
  rtl.act(() => rtl.fireEvent.keyDown(textbox(h, "Message Claude Code"), { key: "Enter" }))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  rtl.act(() => rtl.fireEvent.click(h.viewTab("Terminal")))
  record = snapshot([user("u1", "Go"), user("u2", "Also the refund")], {
    agent: "claude-code",
    state: "working",
  })
  rtl.act(() => rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB)))
  await h.view.findByRole("log", { name: "Claude Code conversation" })
  await rtl.waitFor(() => expect(h.view.getByText("Also the refund")).toBeTruthy())
  expect(h.view.queryByRole("list", { name: "Messages waiting to appear" })).toBeNull()
})

test("a queued attachment survives a complete viewer unmount without becoming an uploaded draft", async () => {
  const options: Options = {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go")], { state: "working" })],
    files: mock(async () => []),
  }
  const h = show(run(), options)
  await h.view.findByRole("log", { name: "Codex conversation" })
  const file = new File(["Synthetic queued attachment"], "queued.log", { type: "text/plain" })
  type(h, "Read the queued log")
  rtl.fireEvent.change(h.view.getByLabelText("Attach files to your message"), {
    target: { files: [file] },
  })
  rtl.fireEvent.keyDown(textbox(h), { key: "Enter" })
  h.view.unmount()
  const next = show(run(), options)
  await next.view.findByRole("log", { name: "Codex conversation" })
  expect(next.view.getByRole("button", { name: "Remove from queue" })).toBeTruthy()
  expect(retainedDrafts("demo-run")?.queue?.items[0]?.files[0]).toBe(file)
  expect(textbox(next).value).toBe("")
  expect(options.files).not.toHaveBeenCalled()
  expect(next.sendInput).not.toHaveBeenCalled()
  rtl.fireEvent.click(next.view.getByRole("button", { name: "Remove from queue" }))
  expect(textbox(next).value).toBe("Read the queued log")
  expect(next.view.getByRole("button", { name: "Remove queued.log" })).toBeTruthy()
})

test("switching views during a queued upload leaves one delivery for the remounted composer", async () => {
  const uploads: Array<
    (files: { name: string; path: string; size: number; type: "text/plain" }[]) => void
  > = []
  const upload = mock<NonNullable<RunAdapter["attachFiles"]>>(
    async () => new Promise((resolve) => uploads.push(resolve)),
  )
  const h = show(run(), {
    agentView: "conversation",
    reads: [
      snapshot([user("u1", "Go")], { state: "working" }),
      snapshot([user("u1", "Go")], { state: "idle" }),
    ],
    files: upload,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  const file = new File(["Synthetic log"], "queued.log", { type: "text/plain" })
  type(h, "Read this log")
  rtl.fireEvent.change(h.view.getByLabelText("Attach files to your message"), {
    target: { files: [file] },
  })
  rtl.fireEvent.keyDown(textbox(h), { key: "Enter" })
  TestStream.send("live-changed")
  await rtl.waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  rtl.fireEvent.click(h.viewTab("Terminal"))
  const attached = [
    { name: file.name, path: "/fixture/queued.log", size: file.size, type: "text/plain" as const },
  ]
  await rtl.act(async () => uploads[0]?.(attached))
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(retainedDrafts("demo-run")?.queue?.items[0]?.files[0]).toBe(file)
  rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB))
  await rtl.waitFor(() => expect(upload).toHaveBeenCalledTimes(2))
  expect(upload.mock.calls[0]?.[1]).toBe(upload.mock.calls[1]?.[1])
  await rtl.act(async () => uploads[1]?.(attached))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(h.sendInput.mock.calls[0]?.[0]).toContain('"/fixture/queued.log"')
  expect(retainedDrafts("demo-run")?.queue).toBeUndefined()
  expect(h.control).not.toHaveBeenCalled()
})

test("only an agent with an interrupt key offers Interrupt and send, and says why when it cannot", () => {
  for (const [agent, capabilities] of Object.entries(AGENT_CAPABILITIES)) {
    const offer = queueInterrupt(agent as keyof typeof AGENT_CAPABILITIES, "Some Agent", true)
    if (capabilities.interruptKey) expect(offer).toEqual({ ok: true })
    else expect(offer).toEqual({ ok: false, why: expect.stringContaining("Some Agent") })
  }
  // The window itself can also be unable to interrupt (watching, starting).
  expect(queueInterrupt("codex", "Codex", false)).toEqual({
    ok: false,
    why: expect.stringContaining("Codex"),
  })
})

test("an agent that cannot be interrupted queues without Interrupt and send, and explains it", async () => {
  const keep = AGENT_CAPABILITIES.codex.interruptKey
  AGENT_CAPABILITIES.codex.interruptKey = null
  try {
    const h = show(run(), {
      agentView: "conversation",
      reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" })],
    })
    await h.view.findByRole("log", { name: "Codex conversation" })
    expect(h.view.queryByRole("button", { name: /^Interrupt/ })).toBeNull()
    type(h, "Also the refund")
    rtl.act(() => rtl.fireEvent.keyDown(textbox(h), { key: "Enter" }))
    expect(h.view.queryByRole("button", { name: "Interrupt and send" })).toBeNull()
    expect(h.view.getByRole("button", { name: "Remove from queue" })).toBeTruthy()
    const why = h.view.getByText("Sent after this turn")
    expect(why.getAttribute("title")).toContain("Codex")
    expect(h.sendInput).not.toHaveBeenCalled()
  } finally {
    AGENT_CAPABILITIES.codex.interruptKey = keep
  }
})

test("a watcher sees a disabled composer and can request control without connection footers", async () => {
  const h = show(run({ viewer: { ...viewer, controller: false, canType: false } }), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  await rtl.waitFor(() => expect(h.options).toBeDefined())
  expect(h.view.getByRole("textbox", { name: "Message Codex" })).toHaveProperty("disabled", true)
  expect(h.view.queryByText(/Watching\./)).toBeNull()
  // A watcher cannot change the settings, so the chips are plain text and not a menu that does nothing.
  expect(h.view.queryByRole("button", { name: /^Model .* change$/ })).toBeNull()
  expect(h.view.container.querySelectorAll(".cv-pick-static").length).toBeGreaterThan(0)
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Take control" })))
  await rtl.waitFor(() => expect(h.attachmentControl).toHaveBeenCalledWith("take-control"))
})

test("Terminal image uploads bind the attached generation and retire with their window", async () => {
  const upload = mock(async (_run: RunWindow, _draft: string, files: readonly File[]) =>
    files.map((file) => ({
      name: file.name,
      path: `/private/${file.name}`,
      size: file.size,
      type: "image/png" as const,
    })),
  )
  const value = run()
  const h = show(value, { agentView: "terminal", files: upload })
  await h.ready()
  const attach = h.options?.attachFiles
  if (!attach) throw new Error("the window takes no files")
  const file = new File(["fixture"], "image.png", { type: "image/png" })
  await attach("batch", [file])
  expect(upload.mock.calls[0]?.[0].generation).toBe(value.generation)
  expect(upload.mock.calls[0]?.[0].id).toBe(value.id)
  h.view.unmount()
  await expect(attach("batch", [file])).rejects.toThrow("no longer current")
  expect(upload).toHaveBeenCalledTimes(1)
})

for (const agent of [
  "claude-code",
  "codex",
  "pi",
  "opencode",
  "cursor",
  "grok",
  "antigravity",
  "copilot",
] as const)
  for (const gesture of ["paste", "drop"] as const) {
    test(`${agent} image ${gesture} in Conversation and Terminal retains bytes and uses native image pastes`, async () => {
      let failing = true
      const upload = mock(async (_run: RunWindow, _draft: string, files: readonly File[]) => {
        if (failing) throw new Error("Synthetic image upload unavailable")
        return files.map((file) => ({
          name: file.name,
          path: `/private/run/${file.name}`,
          size: file.size,
          type: "image/png" as const,
        }))
      })
      const h = show(run({ agent }), {
        agentView: "conversation",
        reads: [snapshot([user("u1", "Hi")])],
        files: upload,
      })
      await h.ready()
      await h.view.findByRole("textbox")
      const file = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "screenshot.png", {
        type: "image/png",
      })
      const field = h.view.getByRole("textbox") as HTMLTextAreaElement
      if (gesture === "paste") rtl.fireEvent.paste(field, { clipboardData: { files: [file] } })
      else
        rtl.fireEvent.drop(field.closest("form") as HTMLFormElement, {
          dataTransfer: { types: ["Files"], files: [file] },
        })
      expect(h.view.getByRole("button", { name: "Preview screenshot.png" })).toBeTruthy()
      rtl.fireEvent.click(h.viewTab("Terminal"))
      rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB))
      expect(h.view.getByRole("button", { name: "Remove screenshot.png" })).toBeTruthy()
      rtl.fireEvent.click(h.view.getByRole("button", { name: /^Send$/ }))
      await h.view.findByText("Synthetic image upload unavailable")
      expect(h.sendInput).not.toHaveBeenCalled()
      expect(h.pasteImages).not.toHaveBeenCalled()
      expect(upload.mock.calls[0]?.[2][0]).toBe(file)
      const draft = upload.mock.calls[0]?.[1]
      failing = false
      rtl.fireEvent.click(h.view.getByRole("button", { name: /^Send$/ }))
      const words = "\x1b[200~Please review the attached files.\x1b[201~\r"
      await rtl.waitFor(() => expect(h.sendInput.mock.calls.at(-1)?.[0]).toBe(words))
      expect(upload.mock.calls[1]?.[1]).toBe(draft)
      expect(upload.mock.calls[1]?.[2][0]).toBe(file)
      // The image goes in first; Claude's words wait until it drew the image.
      if (agent === "claude-code") {
        expect(h.pasteImages.mock.calls).toEqual([[["/private/run/screenshot.png"]]])
        expect(h.sendInput.mock.calls.map((call) => call[0])).toEqual([words])
      } else {
        expect(h.pasteImages).not.toHaveBeenCalled()
        expect(h.sendInput.mock.calls.map((call) => call[0])).toEqual([
          '\x1b[200~ "/private/run/screenshot.png" \x1b[201~',
          words,
        ])
      }
      expect(h.sendInput.mock.calls[0]?.[0]).not.toContain("open each file")
      const attached = await h.options?.attachFiles?.("terminal-image", [file])
      expect(attached?.[0]?.path).toBe("/private/run/screenshot.png")
      expect(h.view.queryByRole("button", { name: "Remove screenshot.png" })).toBeNull()
    })
  }

const imageUpload = () =>
  mock(async (_run: RunWindow, _draft: string, files: readonly File[]) =>
    files.map((file) => ({
      name: file.name,
      path: `/private/run/${file.name}`,
      size: file.size,
      type: "image/png" as const,
    })),
  )
const composer = (h: ReturnType<typeof show>) => h.view.getByRole("textbox") as HTMLTextAreaElement
const pasteImage = (h: ReturnType<typeof show>, name = "shot.png") =>
  rtl.fireEvent.paste(composer(h), {
    clipboardData: {
      files: [new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" })],
    },
  })
const submit = (h: ReturnType<typeof show>, words: string) => {
  rtl.act(() => rtl.fireEvent.change(composer(h), { target: { value: words } }))
  rtl.act(() => rtl.fireEvent.keyDown(composer(h), { key: "Enter" }))
}

// Issue 236: Claude Code reads a pasted image asynchronously. Enter written with the paste
// submitted the words alone and the image joined the next message, idle or steering.
test("Claude steering while it works sends the words only after it drew the image", async () => {
  writeMessageDelivery("steer")
  let drawn: (ok: boolean) => void = () => {}
  const h = show(run({ agent: "claude-code" }), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" })],
    files: imageUpload(),
    draws: () => new Promise((resolve) => (drawn = resolve)),
  })
  await h.view.findByRole("log")
  pasteImage(h)
  submit(h, "What is on this image?")
  await rtl.waitFor(() => expect(h.pasteImages).toHaveBeenCalledTimes(1))
  expect(h.pasteImages.mock.calls[0]?.[0]).toEqual(["/private/run/shot.png"])
  expect(h.sendInput).not.toHaveBeenCalled()
  rtl.act(() => drawn(true))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(h.sendInput.mock.calls[0]?.[0]).toBe("\x1b[200~What is on this image?\x1b[201~\r")
  await rtl.waitFor(() => expect(composer(h).value).toBe(""))
})

test("an image Claude never draws submits nothing and keeps the draft and its image", async () => {
  const h = show(run({ agent: "claude-code" }), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")])],
    files: imageUpload(),
    draws: async () => false,
  })
  await h.view.findByRole("log")
  pasteImage(h)
  submit(h, "What is on this image?")
  await h.view.findByText(/didn’t get the message\. Your draft is kept/)
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(composer(h).value).toBe("What is on this image?")
  expect(h.view.getByRole("button", { name: "Remove shot.png" })).toBeTruthy()
  expect(h.view.queryByText("Sent")).toBeNull()
})

test("other agents keep their paste with the words, without waiting for a drawing", async () => {
  const h = show(run({ agent: "codex" }), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")])],
    files: imageUpload(),
    draws: () => new Promise(() => {}),
  })
  await h.view.findByRole("log")
  pasteImage(h)
  submit(h, "What is on this image?")
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(2))
  expect(h.pasteImages).not.toHaveBeenCalled()
  expect(h.sendInput.mock.calls.map((call) => call[0])).toEqual([
    '\x1b[200~ "/private/run/shot.png" \x1b[201~',
    "\x1b[200~What is on this image?\x1b[201~\r",
  ])
})

test("a queued Claude image message waits for its drawing before its words when the turn ends", async () => {
  writeMessageDelivery("queue")
  const h = show(run({ agent: "claude-code" }), {
    agentView: "conversation",
    reads: [
      snapshot([user("u1", "Go", new Date().toISOString())], { state: "working" }),
      snapshot([user("u1", "Go")], { state: "idle" }),
    ],
    files: imageUpload(),
  })
  await h.view.findByRole("log")
  pasteImage(h, "queued.png")
  submit(h, "Compare")
  expect(h.pasteImages).not.toHaveBeenCalled()
  expect(h.view.getByRole("button", { name: "Remove from queue" })).toBeTruthy()
  TestStream.send("live-changed")
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(h.pasteImages.mock.calls[0]?.[0]).toEqual(["/private/run/queued.png"])
  expect(h.pasteImages.mock.invocationCallOrder[0]).toBeLessThan(
    h.sendInput.mock.invocationCallOrder[0] ?? 0,
  )
  expect(h.sendInput.mock.calls[0]?.[0]).toBe("\x1b[200~Compare\x1b[201~\r")
})

test("a Conversation draft and files survive view switches and an upload failure", async () => {
  let failing = true
  const upload = mock(async (_run: RunWindow, _draft: string, files: readonly File[]) => {
    if (failing) throw new Error("Synthetic upload unavailable")
    return files.map((file) => ({
      name: file.name,
      path: `/private/run/${file.name}`,
      size: file.size,
      type: "text/plain" as const,
    }))
  })
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot([user("u1", "Hi")])],
    files: upload,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  rtl.fireEvent.change(textbox(h), { target: { value: "Please read the log" } })
  const file = new File(["Synthetic log"], "build.log", { type: "text/plain" })
  rtl.fireEvent.change(h.view.getByLabelText("Attach files to your message"), {
    target: { files: [file] },
  })
  rtl.fireEvent.click(h.viewTab("Terminal"))
  rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB))
  expect(textbox(h).value).toBe("Please read the log")
  expect(h.view.getByRole("button", { name: "Remove build.log" })).toBeTruthy()
  rtl.fireEvent.click(h.view.getByRole("button", { name: /^Send$/ }))
  await h.view.findByText("Synthetic upload unavailable")
  expect(textbox(h).value).toBe("Please read the log")
  expect(h.sendInput).not.toHaveBeenCalled()
  const draft = upload.mock.calls[0]?.[1]
  failing = false
  rtl.fireEvent.click(h.view.getByRole("button", { name: /^Send$/ }))
  await rtl.waitFor(() => expect(h.sendInput).toHaveBeenCalledTimes(1))
  expect(upload.mock.calls[1]?.[1]).toBe(draft)
  expect(h.sendInput.mock.calls[0]?.[0]).toContain('"/private/run/build.log"')
  expect(textbox(h).value).toBe("")
  expect(h.view.queryByRole("button", { name: "Remove build.log" })).toBeNull()
})

test("session settings require a changed value and a safe boundary, then resume the same conversation", async () => {
  try {
    const h = show(
      run({
        canRestart: true,
        settings: { ...SETTINGS, model: "gpt-6.1-sol", effort: "high" },
      }),
      { agentView: "conversation", reads: [snapshot([user("u1", "Hi")])] },
    )
    await h.view.findByRole("log", { name: "Codex conversation" })
    rtl.fireEvent.click(h.view.getByRole("button", { name: /^Effort .* change$/ }))
    const apply = await h.view.findByRole("button", { name: "Apply changes" })
    await h.view.findByRole("radio", { name: "GPT-6 Luna" })
    expect(h.view.queryByRole("checkbox", { name: "Fast" })).toBeNull()
    expect(apply).toHaveProperty("disabled", true)
    expect(h.view.getByRole("button", { name: "Apply changes" }).getAttribute("title")).toContain(
      "after this turn",
    )
    rtl.fireEvent.click(h.view.getByRole("radio", { name: "Low" }))
    expect(apply).toHaveProperty("disabled", false)
    rtl.fireEvent.click(apply)
    await rtl.waitFor(() =>
      expect(h.control).toHaveBeenCalledWith("demo-run", {
        action: "configure",
        generation: 1,
        settings: { effort: "low" },
      }),
    )
  } finally {
    rtl.cleanup()
  }
})

test("a stopped session keeps its conversation and offers to continue it", async () => {
  const h = show(run(), { agentView: "conversation", reads: [snapshot([user("u1", "Hi")])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  await rtl.waitFor(() => expect(h.options).toBeDefined())
  rtl.act(() =>
    h.options?.onEvent?.({ type: "status", status: "stopped", cols: 80, rows: 24 } as HostFrame),
  )
  expect(
    h.view.getByText("Codex stopped. The conversation and the work so far are kept."),
  ).toBeTruthy()
  expect(h.view.container.querySelector(".cv-state")).toBeNull()
  expect(h.view.getByRole("log", { name: "Codex conversation" })).toBeTruthy()
  expect(h.view.queryByRole("textbox", { name: "Message Codex" })).toBeNull()
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Continue this task" })))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalled())
  expect(h.control).toHaveBeenCalledWith("demo-run", {
    action: "resume",
    generation: 1,
    mode: "continue",
  })
})

test("a stopped session of an earlier-workflow task keeps its conversation and offers no way to continue it", async () => {
  const h = show(run(), {
    agentView: "conversation",
    earlierTask: true,
    reads: [snapshot([user("u1", "Hi")])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  await rtl.waitFor(() => expect(h.options).toBeDefined())
  rtl.act(() =>
    h.options?.onEvent?.({ type: "status", status: "stopped", cols: 80, rows: 24 } as HostFrame),
  )
  expect(
    h.view.getByText("Codex stopped. The conversation and the work so far are kept."),
  ).toBeTruthy()
  expect(h.view.getByRole("log", { name: "Codex conversation" })).toBeTruthy()
  expect(h.view.queryByRole("button", { name: "Continue this task" })).toBeNull()
})

// ── Polling ────────────────────────────────────────────────────────────────────────────────────

function Probe({
  load,
  on,
  output,
  closed,
}: {
  load: (after?: string) => Promise<ConversationSnapshot | undefined>
  on: boolean
  output?: ReturnType<typeof createPulse>
  closed?: () => void
}) {
  const state = useConversation(load, on, output, closed)
  return (
    <p data-testid="probe">
      {state.loaded?.events
        .map((event) => `${event.id}:${"text" in event ? event.text : ""}`)
        .join("|") ?? "none"}
      {state.unavailable ? " unavailable" : ""}
      {state.failing ? " failing" : ""}
    </p>
  )
}
const hide = (hidden: boolean) => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  })
  rtl.act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}
/** Let the reads that were asked for finish. */
const settle = () =>
  rtl.act(async () => {
    for (let n = 0; n < 5; n++) await Promise.resolve()
  })
/** A read the test finishes itself. */
function held() {
  let finish: (value: ConversationSnapshot | undefined) => void = () => {}
  const promise = new Promise<ConversationSnapshot | undefined>((resolve) => {
    finish = resolve
  })
  return { promise, finish }
}
const BASE = Date.parse("2026-10-19T12:00:00Z")

test("older turns the server keeps are counted, read on request and shown above the first", async () => {
  const held = [user("u3", "Question 3"), say("a3", "Answer 3")]
  const earlier = mock(async (before: string): Promise<ConversationPage | undefined> => {
    expect(before).toBe("u3")
    return { events: [user("u2", "Question 2"), say("a2", "Answer 2")] }
  })
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot(held, { reset: true, earlier: { before: "u3", messages: 2 } })],
    earlier,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(h.view.queryByText("Question 2")).toBeNull()
  rtl.act(() =>
    rtl.fireEvent.click(h.view.getByRole("button", { name: "Show 2 earlier messages" })),
  )
  expect(await h.view.findByText("Question 2")).toBeTruthy()
  expect(earlier).toHaveBeenCalledTimes(1)
  const order = [...h.view.container.querySelectorAll(".cv-turn")].map((turn) => turn.textContent)
  expect(order[0]).toContain("Question 2")
  expect(order[1]).toContain("Question 3")
  expect(h.view.queryByRole("button", { name: /earlier message/ })).toBeNull()
})

test("earlier turns that cannot be read say so and can be tried again", async () => {
  let tries = 0
  const earlier = mock(async (): Promise<ConversationPage | undefined> => {
    if (tries++ === 0) throw new Error("offline")
    return { events: [user("u1", "Question 1")] }
  })
  const h = show(run(), {
    agentView: "conversation",
    reads: [
      snapshot([user("u2", "Question 2")], { reset: true, earlier: { before: "u2", messages: 1 } }),
    ],
    earlier,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Show 1 earlier message" })))
  expect(await h.view.findByText(/earlier messages couldn’t be read/)).toBeTruthy()
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Show 1 earlier message" })))
  expect(await h.view.findByText("Question 1")).toBeTruthy()
  expect(h.view.queryByText(/couldn’t be read/)).toBeNull()
})

test("an output that arrived shortened offers Show more, which shows the whole of it", async () => {
  const events = [
    user("u1", "Run the tests"),
    call("s1", "shell", "bun test"),
    done("s1", { summary: "exit 0", output: "first lines", more: true }),
  ] satisfies ConversationEvent[]
  const whole = mock(async (id: string): Promise<ConversationEvent | undefined> => {
    expect(id).toBe("s1-result")
    return done("s1", { summary: "exit 0", output: "first lines\nand all the others" })
  })
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot(events, { state: "working" })],
    whole,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: /Ran\s*bun test/ })))
  expect(h.view.getByText("first lines")).toBeTruthy()
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: "Show more" })))
  expect(await h.view.findByText(/and all the others/)).toBeTruthy()
  expect(whole).toHaveBeenCalledTimes(1)
  expect(h.view.queryByRole("button", { name: "Show more" })).toBeNull()
})

test("a cut edit and a cut thought offer Show more too, and a failed read says so", async () => {
  const patch = "@@ -1,1 +1,1 @@\n-old\n+new"
  const events = [
    user("u1", "Change it"),
    { id: "t1", kind: "thinking", text: "Starting to think", more: true },
    call("e1", "edit", "/tmp/project/src/a.ts"),
    done("e1", {
      diff: { path: "/tmp/project/src/a.ts", added: 1, removed: 1, patch },
      more: true,
    }),
  ] satisfies ConversationEvent[]
  const whole = mock(async (): Promise<ConversationEvent | undefined> => {
    throw new Error("offline")
  })
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot(events, { state: "working" })],
    whole,
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: /Thinking/ })))
  rtl.act(() => rtl.fireEvent.click(h.view.getByRole("button", { name: /Edited/ })))
  expect(h.view.getAllByRole("button", { name: "Show more" })).toHaveLength(2)
  rtl.act(() =>
    rtl.fireEvent.click(h.view.getAllByRole("button", { name: "Show more" })[0] as HTMLElement),
  )
  expect(await h.view.findByText(/The rest couldn’t be read/)).toBeTruthy()
})

test("a read starts when the view opens and when the stream says something changed, with the cursor, merging by id", async () => {
  const replies = [
    snapshot([user("u1", "Hi"), say("a1", "draft")], { cursor: "c1" }),
    snapshot([say("a1", "final"), say("a2", "More")], { cursor: "c2" }),
    snapshot([], { cursor: "c2" }),
  ]
  let calls = 0
  const load = mock(async (_after?: string) => replies[Math.min(calls++, replies.length - 1)])
  const view = rtl.render(<Probe load={load} on />)
  await settle()
  // Opening reads at once, from the start, and then nothing reads by itself.
  expect(load).toHaveBeenCalledTimes(1)
  expect(load.mock.calls[0]?.[0]).toBeUndefined()
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi|a1:draft")
  await settle()
  expect(load).toHaveBeenCalledTimes(1)

  // A hook wrote a live file: read again from the cursor. A later copy replaces the earlier.
  TestStream.send("live-changed")
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
  expect(load.mock.calls[1]?.[0]).toBe("c1")
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi|a1:final|a2:More")

  // A run changed, too.
  TestStream.send("run-changed")
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
  expect(load.mock.calls[2]?.[0]).toBe("c2")

  // What the stream says about other things is not about this record.
  TestStream.send("task-changed")
  TestStream.send("artifact-changed")
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi|a1:final|a2:More")
})

test("a hidden page, an off view and an unmounted one read nothing; coming back reads at once", async () => {
  const load = mock(async (_after?: string) => snapshot([user("u1", "Hi")], { cursor: "c1" }))
  const view = rtl.render(<Probe load={load} on />)
  await settle()
  expect(load).toHaveBeenCalledTimes(1)

  try {
    hide(true)
    TestStream.send("live-changed")
    await settle()
    expect(load).toHaveBeenCalledTimes(1)
    hide(false)
    await settle()
    expect(load).toHaveBeenCalledTimes(2)
    expect(load.mock.calls[1]?.[0]).toBe("c1")
  } finally {
    hide(false)
  }

  view.rerender(<Probe load={load} on={false} />)
  TestStream.send("live-changed")
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
  view.rerender(<Probe load={load} on />)
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
  view.unmount()
  TestStream.send("live-changed")
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
})

test("one read at a time: triggers during a read make one more read, however many they are", async () => {
  const first = held()
  let calls = 0
  const load = mock(async (_after?: string) => {
    calls++
    return calls === 1 ? first.promise : snapshot([say("a1", "Later")], { cursor: "c2" })
  })
  const view = rtl.render(<Probe load={load} on />)
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  TestStream.send("live-changed")
  TestStream.send("live-changed")
  TestStream.send("run-changed")
  await settle()
  expect(load).toHaveBeenCalledTimes(1)
  first.finish(snapshot([user("u1", "Hi")], { cursor: "c1" }))
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
  expect(load.mock.calls[1]?.[0]).toBe("c1")
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi|a1:Later")
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
})

test("the terminal's output reads at most once a second, on its leading edge, and never queues behind a short read", async () => {
  const pulse = createPulse()
  const load = mock(
    async (_after?: string): Promise<ConversationSnapshot | undefined> =>
      snapshot([], { cursor: "c1" }),
  )
  setSystemTime(BASE)
  rtl.render(<Probe load={load} on output={pulse} />)
  await settle()
  expect(load).toHaveBeenCalledTimes(1)

  // A second has not passed since the last read started: the frames are not a reason to read.
  for (let n = 0; n < 20; n++) pulse.notify()
  setSystemTime(BASE + OUTPUT_READ_MS - 1)
  pulse.notify()
  await settle()
  expect(load).toHaveBeenCalledTimes(1)

  // The first frame after that second reads; the burst after it does not.
  setSystemTime(BASE + OUTPUT_READ_MS + 1)
  pulse.notify()
  pulse.notify()
  pulse.notify()
  await settle()
  expect(load).toHaveBeenCalledTimes(2)
  expect(load.mock.calls[1]?.[0]).toBe("c1")

  // Frames that arrive while a short read is out do not make another one.
  const slow = held()
  load.mockImplementationOnce(() => slow.promise)
  setSystemTime(BASE + 3 * OUTPUT_READ_MS)
  pulse.notify()
  pulse.notify()
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
  slow.finish(snapshot([], { cursor: "c1" }))
  await settle()
  expect(load).toHaveBeenCalledTimes(3)

  // A read that took a whole second and saw output meanwhile is read once more.
  const long = held()
  load.mockImplementationOnce(() => long.promise)
  setSystemTime(BASE + 5 * OUTPUT_READ_MS)
  pulse.notify()
  await settle()
  expect(load).toHaveBeenCalledTimes(4)
  setSystemTime(BASE + 6 * OUTPUT_READ_MS + 10)
  pulse.notify()
  long.finish(snapshot([], { cursor: "c1" }))
  await settle()
  expect(load).toHaveBeenCalledTimes(5)
})

test("a failing read keeps the conversation, says it is retrying, and recovers with the next trigger", async () => {
  let calls = 0
  const load = mock(async (_after?: string) => {
    calls++
    if (calls === 1) return snapshot([user("u1", "Hi")], { cursor: "c1" })
    if (calls <= 3) throw new Error("offline")
    return snapshot([say("a1", "Back")], { cursor: "c2" })
  })
  const view = rtl.render(<Probe load={load} on />)
  await settle()
  TestStream.send("live-changed")
  await settle()
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi")
  TestStream.send("live-changed")
  await settle()
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi failing")
  // Nothing retries by itself: another sign of life does.
  await settle()
  expect(load).toHaveBeenCalledTimes(3)
  TestStream.send("live-changed")
  await settle()
  expect(view.getByTestId("probe").textContent).toBe("u1:Hi|a1:Back")
})

test("the view says it closed once its last read has ended, when it goes off screen or away", async () => {
  const closed = mock(() => {})
  const pending = held()
  let calls = 0
  const load = mock(async (_after?: string) => {
    calls++
    return calls === 2 ? pending.promise : snapshot([], { cursor: "c1" })
  })
  const view = rtl.render(<Probe load={load} on closed={closed} />)
  await settle()
  expect(closed).not.toHaveBeenCalled()
  // A late answer to a read must not open the view again after the close: it waits for the read.
  TestStream.send("live-changed")
  await settle()
  view.rerender(<Probe load={load} on={false} closed={closed} />)
  await settle()
  expect(closed).not.toHaveBeenCalled()
  pending.finish(snapshot([], { cursor: "c1" }))
  await settle()
  expect(closed).toHaveBeenCalledTimes(1)
  view.rerender(<Probe load={load} on closed={closed} />)
  await settle()
  view.unmount()
  await settle()
  expect(closed).toHaveBeenCalledTimes(2)
})

test("output frames of the attached terminal reach the open Conversation view", async () => {
  const h = show(run(), { agentView: "conversation", reads: [snapshot([user("u1", "Hi")])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  await rtl.waitFor(() => expect(h.options).toBeDefined())
  const reads = h.conversation.mock.calls.length
  const output = { type: "output", seq: 1, data: new Uint8Array() } as HostFrame
  // Within a second of the last read, the terminal's output is not a reason to read.
  rtl.act(() => h.options?.onEvent?.(output))
  await settle()
  expect(h.conversation).toHaveBeenCalledTimes(reads)
  // Later, it is.
  setSystemTime(Date.now() + OUTPUT_READ_MS + 50)
  rtl.act(() => h.options?.onEvent?.(output))
  await settle()
  expect(h.conversation).toHaveBeenCalledTimes(reads + 1)
})

test("switching to the terminal tells the server the view closed, and the terminal reads nothing", async () => {
  const h = show(run(), { agentView: "conversation", reads: [snapshot([user("u1", "Hi")])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(h.conversationClosed).not.toHaveBeenCalled()
  rtl.act(() => rtl.fireEvent.click(h.viewTab("Terminal")))
  await rtl.waitFor(() => expect(h.conversationClosed).toHaveBeenCalledTimes(1))
  expect(h.conversationClosed.mock.calls[0]?.[0]).toMatchObject({ id: "demo-run" })
  const reads = h.conversation.mock.calls.length
  TestStream.send("live-changed")
  await settle()
  expect(h.conversation).toHaveBeenCalledTimes(reads)
})

test("a long active continuation stays live across Terminal/Conversation switches with one attachment and its draft", async () => {
  const events: ConversationEvent[] = [
    user("root-request", "Synthetic root request", "2026-10-23T12:00:00Z"),
    { id: "old-thinking", kind: "thinking", text: "Historical fixture thinking", seconds: 3 },
    say("old-answer", "Historical fixture answer"),
    { id: "old-end", kind: "turn-end", at: "2026-10-23T12:08:43.980Z", durationMs: 879_992 },
  ]
  for (let index = 0; index < 498; index++)
    events.push(
      {
        id: `continued-thinking-${index}`,
        kind: "thinking",
        text: `Synthetic current activity ${index}`,
        seconds: 1,
        at: "2026-10-23T12:12:26Z",
      },
      call(`continued-read-${index}`, "read", `/tmp/project/current-${index}.ts`, {
        at: "2026-10-23T12:12:27Z",
      }),
      done(`continued-read-${index}`),
    )
  events.push(
    {
      id: "continued-latest-thinking",
      kind: "thinking",
      text: "Synthetic latest activity",
      at: "2026-10-23T12:21:59Z",
    },
    call("current-active", "read", "/tmp/project/current-active.ts", {
      at: "2026-10-23T12:22:00Z",
    }),
  )
  expect(events).toHaveLength(1500)
  const h = show(run(), {
    agentView: "conversation",
    reads: [snapshot(events, { state: "working" })],
    files: mock(async () => []),
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  await h.view.findByText("current-active.ts")
  await h.ready()
  expect(
    h.view.getByRole("button", { name: "Worked for 14 min 40 s" }).getAttribute("aria-expanded"),
  ).toBe("false")
  expect(h.view.queryByText("Historical fixture thinking")).toBeNull()
  expect(h.view.getByText("current-active.ts").closest(".cv-tool")?.textContent).toContain(
    "Reading",
  )
  type(h, "Keep this unsent draft")
  const picker = h.view.getByLabelText("Attach files to your message")
  expect(picker).toHaveProperty("disabled", false)
  rtl.fireEvent.change(picker, {
    target: { files: [new File(["tiny fixture"], "continuation.log", { type: "text/plain" })] },
  })
  expect(h.view.getByRole("button", { name: "Remove continuation.log" })).toBeTruthy()
  rtl.fireEvent.click(h.viewTab("Terminal"))
  await rtl.waitFor(() => expect(h.conversationClosed).toHaveBeenCalledTimes(1))
  const reads = h.conversation.mock.calls.length
  TestStream.send("live-changed")
  await settle()
  expect(h.conversation).toHaveBeenCalledTimes(reads)
  rtl.fireEvent.click(h.viewTab(CONVERSATION_TAB))
  await h.view.findByText("current-active.ts")
  expect(textbox(h).value).toBe("Keep this unsent draft")
  expect(h.view.getByRole("button", { name: "Remove continuation.log" })).toBeTruthy()
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.dispose).not.toHaveBeenCalled()
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.view.getAllByText("Synthetic root request")).toHaveLength(1)
  console.log(
    JSON.stringify({
      scenario: "long-current-continuation",
      events: events.length,
      renderedTurns: h.log()?.querySelectorAll(".cv-turn").length,
      nodes: h.log()?.querySelectorAll("*").length,
    }),
  )
})

// ── Permissions ────────────────────────────────────────────────────────────────────────────────

const ID = "0123456789abcdef0123456789abcdef"
const approval = (extra: Partial<PendingApproval> = {}): PendingApproval => ({
  id: ID,
  agent: "codex",
  name: "exec_command",
  tool: "shell",
  target: "bun test services/ledger --coverage",
  canAllowSession: true,
  unanswered: "asks",
  remembers: ["bun test:*"],
  createdAt: "2026-10-19T12:00:00.000Z",
  ...extra,
})
const asking = (list: PendingApproval[], extra: Partial<ConversationSnapshot> = {}) =>
  snapshot([user("u1", "Run the tests")], { approvals: list, ...extra })
const card = (h: ReturnType<typeof show>) =>
  h.view.getByRole("region", { name: "Codex needs approval" })
const press = (name: string | RegExp, within: HTMLElement) =>
  rtl.act(() => rtl.fireEvent.click(rtl.within(within).getByRole("button", { name })))

test("a callback approval outranks a working tool without any terminal permission signal", async () => {
  const pending = approval({ agent: "claude-code", name: "Bash", target: "touch receipt.txt" })
  const reads = [
    snapshot([user("u1", "Create the receipt"), call("s1", "shell", "touch receipt.txt")], {
      agent: "claude-code",
      state: "working",
      approvals: [pending],
    }),
  ]
  const h = show(run({ agent: "claude-code", attention: "clear" }), {
    agentView: "conversation",
    reads,
  })
  const prompt = await h.view.findByRole("region", { name: "Claude Code needs approval" })
  expect(h.view.container.querySelector(".cv")?.getAttribute("data-state")).toBe("Waiting for you")
  expect(h.view.getByTestId("composer-activity").textContent).toContain("Waiting for permission")
  expect(h.view.getByTestId("composer-activity").textContent).not.toContain("Working")
  reads[0] = snapshot(
    [user("u1", "Create the receipt"), call("s1", "shell", "touch receipt.txt")],
    {
      agent: "claude-code",
      state: "working",
      cursor: "after-callback",
      approvals: [],
    },
  )
  press("Allow", prompt)
  await h.view.findByText("Allowed by you · once")
  await rtl.waitFor(() =>
    expect(h.view.getByTestId("composer-activity").textContent).toContain("Working"),
  )
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  expect(h.sendInput).not.toHaveBeenCalled()
})

// The terminal screen also shows a native permission while Conversation holds its callback card:
// that observation must not take the view away (12.9 R9: allow, record gap, then the next deny).
test("Claude callback approvals stay in Conversation across an allow, record gap and next deny", async () => {
  const first = approval({
    agent: "claude-code",
    name: "Bash",
    target: "touch ql-native-allow.txt",
  })
  const second = approval({
    id: "fedcba9876543210fedcba9876543210",
    agent: "claude-code",
    name: "Bash",
    target: "touch ql-native-deny.txt",
  })
  const reads = [asking([first], { agent: "claude-code" })]
  const h = show(
    run({ agent: "claude-code", terminalPrompt: "permission", attention: "waiting" }),
    {
      agentView: "conversation",
      reads,
    },
  )
  const firstCard = await h.view.findByRole("region", { name: "Claude Code needs approval" })
  expect(firstCard.textContent).toContain("touch ql-native-allow.txt")
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  expect(h.view.queryByRole("button", { name: "Answer in the terminal" })).toBeNull()
  // Allowed: the record has no pending request for a moment, the screen still reads permission.
  reads[0] = asking([], { agent: "claude-code", cursor: "after-allow", state: "working" })
  press("Allow", firstCard)
  await h.view.findByText("Allowed by you · once")
  await rtl.waitFor(() => expect(h.conversation.mock.calls.length).toBeGreaterThanOrEqual(2))
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  expect(h.conversationClosed).not.toHaveBeenCalled()
  // The next request arrives in the same run, generation and session, and is denied here.
  reads[0] = asking([second], { agent: "claude-code", cursor: "next-deny" })
  TestStream.send("live")
  const secondCard = await h.view.findByRole("region", { name: "Claude Code needs approval" })
  expect(secondCard.textContent).toContain("touch ql-native-deny.txt")
  press("Deny…", secondCard)
  press("Deny", secondCard)
  await h.view.findByText("Denied by you")
  expect(h.answerApproval.mock.calls.map((call) => [call[1], call[2]])).toEqual([
    [first.id, { behavior: "allow", scope: "once" }],
    [second.id, { behavior: "deny" }],
  ])
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  expect(h.frame()?.hidden).toBe(true)
  // Answers go through the approval callback only, never as keystrokes into the native prompt.
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.attach).toHaveBeenCalledTimes(1)
})

test("a native permission with no callback stays actionable through the explicit Terminal fallback", async () => {
  const h = show(run({ terminalPrompt: "permission", attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([])],
  })
  const fallback = await h.view.findByRole("button", { name: "Answer in the terminal" })
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  expect(textbox(h).disabled).toBe(true)
  rtl.fireEvent.click(fallback)
  expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true")
  expect(h.sendInput).not.toHaveBeenCalled()
  expect(h.answerApproval).not.toHaveBeenCalled()
})

test("startup trust and login still open Terminal before the first native prompt without answering", async () => {
  for (const startupPrompt of ["trust", "login"] as const) {
    const h = show(run({ agent: "claude-code", firstPromptAt: undefined, startupPrompt }), {
      agentView: "conversation",
    })
    await h.ready()
    await rtl.waitFor(() =>
      expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true"),
    )
    expect(h.view.getByTestId("startup-prompt").getAttribute("data-kind")).toBe(startupPrompt)
    expect(h.sendInput).not.toHaveBeenCalled()
    expect(h.answerApproval).not.toHaveBeenCalled()
    h.view.unmount()
    sessionStorage.clear()
  }
})

test("a permission shows what the agent wants to do and the one thing to decide on", async () => {
  using _ = layOutScroll(".cv-ask-cmd", { content: 600, shown: 220 })
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([approval()])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  const ask = card(h)
  expect(ask.querySelector(".cv-ask-tag")?.textContent).toBe("Codex wants to run a command")
  const target = ask.querySelector("pre")
  expect(target?.textContent).toBe("bun test services/ledger --coverage")
  // A long command can be scrolled with the keyboard, which hears what the box holds.
  expect(target?.tabIndex).toBe(0)
  expect(target).toBe(rtl.within(ask).getByRole("group", { name: "What it asks for" }))
  expect(rtl.within(ask).getByRole("button", { name: "Allow" })).toBeTruthy()
  expect(
    rtl.within(ask).getByRole("button", { name: "Allow bun test:* for this session" }),
  ).toBeTruthy()
  expect(rtl.within(ask).getByRole("button", { name: "Deny…" })).toBeTruthy()
  // The same prompt is not also offered as a wait to answer in the terminal; the composer waits.
  expect(h.view.queryByRole("region", { name: "Codex is waiting for your answer" })).toBeNull()
  expect(h.view.queryByRole("button", { name: "Answer in the terminal" })).toBeNull()
  expect(textbox(h).disabled).toBe(true)
  expect(h.view.container.querySelector(".cv-state")).toBeNull()
})

test("a request that waits keeps the newest turn open, even when the record already ended it", async () => {
  const events = [
    user("u1", "Run the tests"),
    { id: "t1", kind: "thinking", text: "Run them.", seconds: 2 },
    call("s1", "shell", "bun test"),
    done("s1", { summary: "exit 0" }),
    say("a1", "Running the suite."),
    { id: "end1", kind: "turn-end", durationMs: 5000 },
  ] satisfies ConversationEvent[]
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [snapshot(events, { approvals: [approval()] })],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(card(h)).toBeTruthy()
  // Nothing of the turn is folded away while the person has something to decide.
  expect(h.view.queryByRole("button", { name: /^Worked/ })).toBeNull()
  expect(h.view.getByRole("button", { name: /Thinking/ })).toBeTruthy()
  expect(h.view.getByText("bun test")).toBeTruthy()
})

test("the words follow the kind of tool", async () => {
  const edit = show(run(), {
    agentView: "conversation",
    reads: [
      asking([approval({ tool: "edit", name: "apply_patch", target: "src/a.ts, src/b.ts" })]),
    ],
  })
  await edit.view.findByRole("log", { name: "Codex conversation" })
  expect(card(edit).querySelector(".cv-ask-tag")?.textContent).toBe("Codex wants to edit a file")
  rtl.cleanup()
  const other = show(run(), {
    agentView: "conversation",
    reads: [
      asking([approval({ tool: "mcp", name: "mcp__github__create_issue", target: undefined })]),
    ],
  })
  await other.view.findByRole("log", { name: "Codex conversation" })
  expect(card(other).querySelector(".cv-ask-tag")?.textContent).toBe(
    "Codex wants to use mcp__github__create_issue",
  )
  expect(card(other).querySelector("pre")).toBeNull()
})

test("Allow answers once; the card becomes a quiet line and the record is read again", async () => {
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([approval()]), asking([], { state: "working" })],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  press("Allow", card(h))
  await rtl.waitFor(() => expect(h.answerApproval).toHaveBeenCalledTimes(1))
  expect(h.answerApproval.mock.calls[0]?.[1]).toBe(ID)
  expect(h.answerApproval.mock.calls[0]?.[2]).toEqual({ behavior: "allow", scope: "once" })
  await h.view.findByText("Allowed by you · once")
  expect(h.view.queryByRole("region", { name: "Codex needs approval" })).toBeNull()
  // Answering asked for a read, which no longer lists the request.
  await rtl.waitFor(() => expect(h.conversation).toHaveBeenCalledTimes(2))
  expect(h.view.queryByRole("region", { name: "Codex needs approval" })).toBeNull()
  // The agent's window may still say it waits for a moment: the terminal card holds back.
  expect(h.view.queryByRole("region", { name: "Codex is waiting for your answer" })).toBeNull()
})

test("a command that was cut is not shown and not allowed: the card leads to the terminal, or denies", async () => {
  const cut = approval({ target: `rm ${"x".repeat(1_997)}` })
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([cut])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(card(h).textContent).toContain(
    "This command is too long to show here. Read it in the terminal.",
  )
  expect(card(h).textContent).not.toContain("rm x")
  expect(rtl.within(card(h)).queryByRole("button", { name: /^Allow/ })).toBeNull()
  expect(rtl.within(card(h)).getByRole("button", { name: "Deny…" })).toBeTruthy()
  press("Open terminal", card(h))
  await rtl.waitFor(() => expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true"))
  expect(h.answerApproval.mock.calls.map((call) => call[2])).toEqual([{ behavior: "terminal" }])
})

test("the conversation offers no terminal where the agent would not ask there", async () => {
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([approval({ cut: true, unanswered: "denied" })])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(card(h).textContent).toContain("you can only deny it")
  expect(
    rtl
      .within(card(h))
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Deny…"])
})

test("an edit in the conversation says that its change is not shown and can be read in the terminal", async () => {
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([approval({ tool: "edit", name: "apply_patch", target: "src/a.ts" })])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(card(h).textContent).toContain(
    "The change itself is not shown here. Read it in the terminal.",
  )
  expect(rtl.within(card(h)).getByRole("button", { name: "Allow" })).toBeTruthy()
  press("Open terminal", card(h))
  await rtl.waitFor(() => expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true"))
  expect(h.answerApproval.mock.calls.map((call) => call[2])).toEqual([{ behavior: "terminal" }])
})

test("a request the terminal did not get stays in the conversation, says so and goes again", async () => {
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([approval({ cut: true, cwd: "/repo/web" })])],
  })
  h.answerApproval.mockImplementationOnce(async () => {
    throw new Error("The App did not answer")
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(card(h).textContent).toContain("In /repo/web")
  press("Open terminal", card(h))
  expect((await rtl.within(card(h)).findByRole("alert")).textContent).toBe(
    "The terminal did not get this request. The App did not answer",
  )
  expect(h.viewTab(CONVERSATION_TAB).getAttribute("aria-selected")).toBe("true")
  press("Try again", card(h))
  await rtl.waitFor(() => expect(h.viewTab("Terminal").getAttribute("aria-selected")).toBe("true"))
  expect(h.answerApproval).toHaveBeenCalledTimes(2)
})

test("Allow for this session says so", async () => {
  const h = show(run(), { agentView: "conversation", reads: [asking([approval()])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  press("Allow bun test:* for this session", card(h))
  await h.view.findByText("Allowed by you · for this session")
  expect(h.answerApproval.mock.calls[0]?.[2]).toEqual({ behavior: "allow", scope: "session" })
})

test("a request the agent cannot remember offers no session allow", async () => {
  const h = show(run(), {
    agentView: "conversation",
    reads: [asking([approval({ canAllowSession: false })])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(rtl.within(card(h)).queryByRole("button", { name: /session/ })).toBeNull()
  expect(rtl.within(card(h)).getByRole("button", { name: "Allow" })).toBeTruthy()
})

test("Deny asks for a reason, which is optional, and Back returns to the three buttons", async () => {
  const h = show(run(), { agentView: "conversation", reads: [asking([approval()])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  press("Deny…", card(h))
  const field = rtl.within(card(h)).getByLabelText(/Tell Codex why/) as HTMLTextAreaElement
  expect(card(h).querySelector("label")?.textContent).toBe("Tell Codex why (optional)")
  expect(document.activeElement).toBe(field)
  expect(rtl.within(card(h)).queryByRole("button", { name: "Allow" })).toBeNull()
  press("Back", card(h))
  expect(rtl.within(card(h)).getByRole("button", { name: "Allow" })).toBeTruthy()
  expect(h.answerApproval).not.toHaveBeenCalled()

  press("Deny…", card(h))
  rtl.act(() =>
    rtl.fireEvent.change(rtl.within(card(h)).getByLabelText(/Tell Codex why/), {
      target: { value: "  Run the unit tests only  " },
    }),
  )
  press("Deny", card(h))
  await h.view.findByText("Denied by you")
  expect(h.answerApproval.mock.calls[0]?.[2]).toEqual({
    behavior: "deny",
    message: "Run the unit tests only",
  })
})

test("Deny without a reason sends none", async () => {
  const h = show(run(), { agentView: "conversation", reads: [asking([approval()])] })
  await h.view.findByRole("log", { name: "Codex conversation" })
  press("Deny…", card(h))
  press("Deny", card(h))
  await h.view.findByText("Denied by you")
  expect(h.answerApproval.mock.calls[0]?.[2]).toEqual({ behavior: "deny" })
})

test("the buttons wait while the answer is on its way", async () => {
  const sending = held()
  const h = show(run(), {
    agentView: "conversation",
    reads: [asking([approval()])],
    answers: () => sending.promise.then(() => {}),
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  press("Allow", card(h))
  await rtl.waitFor(() => expect(h.answerApproval).toHaveBeenCalledTimes(1))
  for (const name of ["Allow", "Allow bun test:* for this session", "Deny…"])
    expect((rtl.within(card(h)).getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  sending.finish(undefined)
  await h.view.findByText("Allowed by you · once")
})

test("a failed answer keeps the card, says why beside the buttons and tries again", async () => {
  let attempts = 0
  const h = show(run(), {
    agentView: "conversation",
    reads: [asking([approval()])],
    answers: async () => {
      attempts++
      if (attempts === 1)
        throw new Error("This request was already answered or is no longer waiting")
    },
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  press("Allow bun test:* for this session", card(h))
  const alert = await rtl.within(card(h)).findByRole("alert")
  expect(alert.textContent).toBe("This request was already answered or is no longer waiting")
  // The buttons are back, and so is the way to send the same answer again.
  expect(
    (rtl.within(card(h)).getByRole("button", { name: "Allow" }) as HTMLButtonElement).disabled,
  ).toBe(false)
  press("Try again", card(h))
  await h.view.findByText("Allowed by you · for this session")
  expect(h.answerApproval).toHaveBeenCalledTimes(2)
  expect(h.answerApproval.mock.calls[1]?.[2]).toEqual({ behavior: "allow", scope: "session" })
  expect(h.view.queryByRole("alert")).toBeNull()
})

test("a wait without a request to answer here still goes to the terminal", async () => {
  const h = show(run({ attention: "waiting" }), {
    agentView: "conversation",
    reads: [asking([])],
  })
  await h.view.findByRole("log", { name: "Codex conversation" })
  expect(h.view.getByRole("region", { name: "Codex is waiting for your answer" })).toBeTruthy()
  expect(h.view.queryByRole("region", { name: "Codex needs approval" })).toBeNull()
})

for (const agent of [
  "claude-code",
  "codex",
  "pi",
  "opencode",
  "cursor",
  "grok",
  "antigravity",
  "copilot",
] as const)
  for (const gesture of ["paste", "drop"] as const)
    test(`${agent} document ${gesture} sends the original PDF, TXT and Markdown with normal native paths`, async () => {
      const upload = mock(async (_run: RunWindow, _draft: string, files: readonly File[]) =>
        files.map((file) => ({
          name: file.name,
          path: `/private/run/${file.name}`,
          size: file.size,
          type: (file.type === "application/pdf"
            ? "application/pdf"
            : file.type.startsWith("text/")
              ? "text/plain"
              : "application/octet-stream") as AttachmentType,
        })),
      )
      const h = show(run({ agent }), {
        agentView: "conversation",
        reads: [snapshot([user("u1", "Hi")])],
        files: upload,
      })
      await h.ready()
      const field = await h.view.findByRole("textbox")
      const files = [
        new File(["%PDF-1.7\nfixture"], "report.pdf", { type: "application/pdf" }),
        new File(["plain fixture"], "notes.txt", { type: "text/plain" }),
        new File(["# Fixture"], "read me.md", { type: "text/markdown" }),
        new File(["export const ready = true"], "source.ts", { type: "text/typescript" }),
        new File([new Uint8Array([80, 75, 3, 4, 0, 0])], "archive.zip", {
          type: "application/zip",
        }),
      ]
      if (gesture === "paste") rtl.fireEvent.paste(field, { clipboardData: { files } })
      else
        rtl.fireEvent.drop(field.closest("form") as HTMLFormElement, {
          dataTransfer: { files, types: ["Files"] },
        })
      for (const file of files)
        expect(h.view.getByRole("button", { name: `Preview ${file.name}` })).toBeTruthy()
      rtl.fireEvent.change(field, { target: { value: "Compare these documents." } })
      rtl.fireEvent.click(h.view.getByRole("button", { name: /^Send$/ }))
      const native =
        '\x1b[200~"/private/run/report.pdf"\n"/private/run/notes.txt"\n"/private/run/read me.md"\n"/private/run/source.ts"\n"/private/run/archive.zip"\n\nCompare these documents.\x1b[201~\r'
      await rtl.waitFor(() => expect(h.sendInput.mock.calls.at(-1)?.[0]).toBe(native))
      expect(upload.mock.calls[0]?.[2]).toEqual(files)
      expect(h.pasteImages).not.toHaveBeenCalled()
      expect(h.sendInput.mock.calls).toHaveLength(1)
      expect(h.sendInput.mock.calls[0]?.[0]).not.toContain("open each file")
      expect(h.view.queryByRole("button", { name: "Remove report.pdf" })).toBeNull()
    })

for (const name of ["picture", "picture.bin"])
  test(`a PNG named ${name} uses normal file transport instead of waiting for an absent native image mark`, async () => {
    const upload = mock(async (_run: RunWindow, _draft: string, files: readonly File[]) =>
      files.map((file) => ({
        name: file.name,
        path: `/private/run/${file.name}`,
        size: file.size,
        type: "image/png" as const,
      })),
    )
    const h = show(run({ agent: "claude-code" }), {
      agentView: "conversation",
      reads: [snapshot([user("u1", "Hi")])],
      files: upload,
      draws: () => Promise.resolve(false),
    })
    await h.ready()
    const field = await h.view.findByRole("textbox")
    rtl.fireEvent.paste(field, {
      clipboardData: {
        files: [
          new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, {
            type: "image/png",
          }),
        ],
      },
    })
    rtl.fireEvent.change(field, { target: { value: "Inspect this file." } })
    rtl.fireEvent.click(h.view.getByRole("button", { name: /^Send$/ }))
    await rtl.waitFor(() =>
      expect(h.sendInput.mock.calls.at(-1)?.[0]).toBe(
        `\x1b[200~"/private/run/${name}"\n\nInspect this file.\x1b[201~\r`,
      ),
    )
    expect(h.pasteImages).not.toHaveBeenCalled()
    expect(h.view.queryByText(/didn’t get the message/)).toBeNull()
  })
