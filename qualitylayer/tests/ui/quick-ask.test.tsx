// The quick field: a mark opens it, Send puts the words, the files and the marked place into the
// task's session (delivered, queued behind a turn, or failed with everything kept), and the sent
// message reads back as a chip with the place, a short quote and the files.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { AgentSidebarHarness } = await import("../helpers/AgentSidebarHarness.tsx")
const { QuickAskHost } = await import("../../src/ui/quick-ask/QuickAsk.tsx")
const { openQuickAsk, closeQuickAsk, useQuickAskMark } = await import(
  "../../src/ui/quick-ask/store.ts"
)
const { boundsOf, place } = await import("../../src/ui/quick-ask/QuickAskParts.tsx")
const { canSendDraft } = await import("../../src/ui/quick-ask/QuickAskField.tsx")
const { sendQuickAsk, useQuickAskReceiver } = await import("../../src/ui/quick-ask/deliver.ts")
const { readSentMessage } = await import("../../src/ui/quick-ask/sent.ts")
const { deliveryWords, typeQuickAsk } = await import("../../src/ui/quick-ask/terminal.ts")
const { contextualDraft, serializeMessageDraft } = await import(
  "../../src/ui/agent-window/conversation/context-draft.ts"
)
type MessageDraft = import("../../src/ui/agent-window/conversation/context-draft.ts").MessageDraft
type Result = import("../../src/ui/quick-ask/deliver.ts").QuickAskResult
type Request = import("../../src/ui/agent-window/conversation/context-draft.ts").ContextualRequest

afterEach(() => {
  closeQuickAsk()
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))

const TASK = "proj~billing"
const request = (over: Partial<Request> = {}): Request => ({
  target: { kind: "task", endpointScope: "http://127.0.0.1:4100", project: "proj", task: TASK },
  title: "Usage-based billing",
  page: "03-plan.md",
  revision: "sha256:abc",
  section: "summary",
  quote: "Usage lines are priced by tier and rounded to the cent.",
  place: "Plan › Summary",
  mark: "passage",
  ...over,
})

function Receiver({ receive }: { receive: (draft: MessageDraft) => Promise<Result> }) {
  useQuickAskReceiver(TASK, true, receive)
  return null
}

const markPlan = () =>
  openQuickAsk({
    kind: "passage",
    place: "Plan › Summary",
    quote: "Usage lines are priced by tier and rounded to the cent.",
    at: { x: 40, y: 80 },
    context: async () => request(),
  })

test("no session open: the send fails and says so, never silently", async () => {
  const result = await sendQuickAsk("proj~none", contextualDraft(request()), { wait: 0 })
  expect(result.status).toBe("failed")
})

test("the newest receiver of the task takes the message; its result comes back", async () => {
  const got: MessageDraft[] = []
  const view = rtl.render(
    <>
      <Receiver receive={async () => ({ status: "failed", reason: "old window" })} />
      <Receiver
        receive={async (draft) => {
          got.push(draft)
          return { status: "queued", where: "conversation" }
        }}
      />
    </>,
  )
  const result = await sendQuickAsk(TASK, { ...contextualDraft(request()), text: "Round per line" })
  expect(result).toEqual({ status: "queued", where: "conversation" })
  expect(got[0]?.text).toBe("Round per line")
  view.unmount()
})

test("a receiver that mounts while the send waits (the sidebar opening) still gets it", async () => {
  let show = () => {}
  const opened = new Promise<void>((resolve) => {
    show = resolve
  })
  const sent = sendQuickAsk(TASK, contextualDraft(request()), { show, wait: 2000 })
  await opened
  const view = rtl.render(
    <Receiver receive={async () => ({ status: "delivered", where: "terminal" })} />,
  )
  expect(await sent).toEqual({ status: "delivered", where: "terminal" })
  view.unmount()
})

test("a change on an artifact goes to the page, or into a variation when the person says so", async () => {
  const got: MessageDraft[] = []
  let opened = 0
  const view = rtl.render(
    <>
      <Receiver
        receive={async (draft) => {
          got.push(draft)
          return { status: "delivered", where: "conversation" }
        }}
      />
      <QuickAskHost task={TASK} />
    </>,
  )
  const ask = async (words: string, variation: boolean) => {
    rtl.act(() =>
      openQuickAsk({
        kind: "artifact",
        id: words,
        place: "Checkout › Pay",
        quote: "Pay",
        at: { x: 40, y: 80 },
        context: async () => request(),
        onVariation: () => {
          opened++
        },
      }),
    )
    const where = await view.findByRole("radiogroup", { name: "Where the change goes" })
    expect(
      rtl
        .within(where)
        .getByRole("radio", { name: "Change this page" })
        .getAttribute("aria-checked"),
    ).toBe("true")
    if (variation)
      rtl.fireEvent.click(rtl.within(where).getByRole("radio", { name: "Try as a variation" }))
    rtl.fireEvent.change(view.getByRole("textbox"), { target: { value: words } })
    rtl.fireEvent.keyDown(view.getByRole("textbox"), { key: "Enter" })
  }
  await ask("Make it green", false)
  await rtl.waitFor(() => expect(got).toHaveLength(1))
  expect(got[0]?.text).toBe("Make it green")
  expect(opened).toBe(0)
  await ask("Two columns", true)
  await rtl.waitFor(() => expect(got).toHaveLength(2))
  expect(got[1]?.text).toBe(
    "Two columns\n\nMake this a variation beside the page. Leave the page as it is.",
  )
  expect(opened).toBe(1)
  view.unmount()
})

test("Plan text and code lines have no variation to offer", async () => {
  const view = rtl.render(<QuickAskHost task={TASK} />)
  rtl.act(() => markPlan())
  await view.findByRole("textbox")
  expect(view.queryByRole("radiogroup", { name: "Where the change goes" })).toBeNull()
  view.unmount()
})

test("the sent message reads back: words, files, place, quote and the way back", () => {
  const draft = { ...contextualDraft(request()), text: "Round per invoice line, not per window." }
  const words = deliveryWords(draft, [
    {
      path: "/home/u/.qualitylayer/attachments/a1/limit-error.log",
      name: "limit-error.log",
      type: "text/plain",
      size: 3,
    } as never,
    {
      path: "/home/u/.qualitylayer/attachments/a1/shot.png",
      name: "shot.png",
      type: "image/png",
      size: 9,
    } as never,
  ])
  const sent = readSentMessage(words)
  expect(sent?.words).toBe("Round per invoice line, not per window.")
  // A picture is pasted into the agent's input; only documents go as paths before the words.
  expect(sent?.files).toEqual(["/home/u/.qualitylayer/attachments/a1/limit-error.log"])
  expect(sent?.context).toMatchObject({
    page: "03-plan.md",
    place: "Plan › Summary",
    mark: "passage",
    section: "summary",
    task: TASK,
    quote: "Usage lines are priced by tier and rounded to the cent.",
  })
  expect(readSentMessage("Just a plain message")).toBeUndefined()
})

test("code lines and artifact regions keep their own context lines", () => {
  const code = serializeMessageDraft({
    ...contextualDraft(
      request({
        page: "src/billing.ts",
        lines: "10–11",
        mark: "code",
        place: "billing.ts › Lines 10–11",
        section: "lines-10-11",
      }),
    ),
    text: "Skip 4xx too",
  })
  expect(code).toContain('Lines: "10–11"')
  expect(readSentMessage(code)?.context).toMatchObject({ mark: "code", lines: "10–11" })
  const area = serializeMessageDraft(
    contextualDraft(
      request({ mark: "artifact", region: { x: 10, y: 20, width: 300, height: 120 } }),
    ),
  )
  expect(area).toContain("Region: 10, 20, 300 × 120")
})

test("a terminal session gets the files saved, the picture pasted, then the words typed", async () => {
  const steps: string[] = []
  const file = new File(["png"], "Pasted image.png", { type: "image/png" })
  const receipt = await typeQuickAsk(
    { ...contextualDraft(request()), text: "Look", files: [file] },
    {
      attach: async () => {
        steps.push("attach")
        return [{ path: "/a/shot.png", name: "shot.png", type: "image/png", size: 3 } as never]
      },
      paste: async (paths) => {
        steps.push(`paste ${paths.join(",")}`)
        return true
      },
      type: (text) => {
        steps.push(text.startsWith("Look") ? "type" : "type?")
        return true
      },
    },
  )
  expect(steps).toEqual(["attach", "paste /a/shot.png", "type"])
  expect(receipt).toEqual({ place: "Plan › Summary", pastedImageCount: 1, docCount: 0 })
  expect(
    await typeQuickAsk(
      { id: "unmarked", text: "", files: [] },
      { paste: async () => true, type: () => true },
    ),
  ).toBeUndefined()
})

test("a terminal with a menu open takes no message: the words would go into the menu", async () => {
  const type = mock(() => true)
  const typing = typeQuickAsk(
    { id: "menu", text: "Look", files: [] },
    { menu: () => true, paste: async () => true, type },
  )
  await expect(typing).rejects.toThrow("A menu is open in the terminal")
  expect(type).not.toHaveBeenCalled()
})

const LABEL = (agent: string) => `Message for ${agent}`

test("the field: a pasted image joins as a chip, Send delivers, the status says where it landed", async () => {
  const got: MessageDraft[] = []
  const view = rtl.render(
    <>
      <Receiver
        receive={async (draft) => {
          got.push(draft)
          return { status: "delivered", where: "conversation" }
        }}
      />
      <QuickAskHost task={TASK} agentName="Claude Code" />
    </>,
  )
  rtl.act(() => markPlan())
  const field = await view.findByLabelText(LABEL("Claude Code"))
  expect(view.getByTitle("Goes to the conversation").textContent).toBe("Claude Code")
  rtl.fireEvent.change(field, { target: { value: "Round per line" } })
  const image = new File(["png"], "image.png", { type: "image/png" })
  rtl.fireEvent.paste(field, { clipboardData: { files: [image] } })
  expect(await view.findByText("Pasted image.png")).toBeTruthy()
  rtl.fireEvent.paste(field, { clipboardData: { files: [image] } })
  expect(await view.findByText("Pasted image 2.png")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Remove Pasted image 2.png" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Send to Claude Code" }))
  await rtl.waitFor(() =>
    expect(view.getByTestId("quick-ask-status").textContent).toContain(
      "In Claude Code’s conversation",
    ),
  )
  expect(view.queryByTestId("quick-ask")).toBeNull()
  expect(got[0]?.text).toBe("Round per line")
  expect(got[0]?.files.map((f) => f.name)).toEqual(["Pasted image.png"])
  expect(got[0]?.context?.place).toBe("Plan › Summary")
  view.unmount()
})

test("Shift+Enter starts a new line; Enter sends", async () => {
  const got: MessageDraft[] = []
  const view = rtl.render(
    <>
      <Receiver
        receive={async (draft) => {
          got.push(draft)
          return { status: "delivered", where: "conversation" }
        }}
      />
      <QuickAskHost task={TASK} agentName="Claude Code" />
    </>,
  )
  rtl.act(() => markPlan())
  const field = await view.findByLabelText(LABEL("Claude Code"))
  rtl.fireEvent.change(field, { target: { value: "One" } })
  rtl.fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
  expect(got).toHaveLength(0)
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  await rtl.waitFor(() => expect(got).toHaveLength(1))
  view.unmount()
})

test("a failed send brings the field back with the words and files kept, and Try again", async () => {
  const view = rtl.render(
    <>
      <Receiver receive={async () => ({ status: "failed", reason: "no session" })} />
      <QuickAskHost task={TASK} agentName="Claude Code" />
    </>,
  )
  rtl.act(() => markPlan())
  const field = (await view.findByLabelText(LABEL("Claude Code"))) as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "Keep these words" } })
  rtl.fireEvent.paste(field, {
    clipboardData: { files: [new File(["x"], "trace.log", { type: "text/plain" })] },
  })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect((await view.findByRole("alert")).textContent).toBe(
    "Claude Code did not get it. Your words and files are kept.",
  )
  expect((view.getByLabelText(LABEL("Claude Code")) as HTMLTextAreaElement).value).toBe(
    "Keep these words",
  )
  expect(view.getByText("trace.log")).toBeTruthy()
  expect(view.getByRole("button", { name: "Try again · Claude Code" })).toBeTruthy()
  view.unmount()
})

/** Writes at a place of its own and sends it. */
async function sendAt(
  view: ReturnType<typeof rtl.render>,
  place: string,
  words: string,
  y: number,
) {
  rtl.act(() =>
    openQuickAsk({
      kind: "passage",
      place,
      quote: place,
      at: { x: 40, y },
      context: async () => request({ place }),
    }),
  )
  const field = await view.findByLabelText(LABEL("Codex"))
  rtl.fireEvent.change(field, { target: { value: words } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  await rtl.waitFor(() => expect(view.queryByTestId("quick-ask")).toBeNull())
}
const words = (view: ReturnType<typeof rtl.render>) =>
  (view.getByLabelText(LABEL("Codex")) as HTMLTextAreaElement).value

test("two messages that did not arrive both come back, each with its own words", async () => {
  const fail: (() => void)[] = []
  const view = rtl.render(
    <>
      <Receiver
        receive={() =>
          new Promise((resolve) =>
            fail.push(() => resolve({ status: "failed", reason: "no session" })),
          )
        }
      />
      <QuickAskHost task={TASK} agentName="Codex" />
    </>,
  )
  await sendAt(view, "Plan › Summary", "FIRST remark", 80)
  await sendAt(view, "Plan › Limits", "SECOND remark", 300)
  await rtl.act(async () => {
    for (const end of fail) end()
  })
  await view.findByRole("alert")
  expect(words(view)).toBe("FIRST remark")
  rtl.fireEvent.keyDown(view.getByLabelText(LABEL("Codex")), { key: "Escape" })
  await rtl.waitFor(() => expect(words(view)).toBe("SECOND remark"))
  view.unmount()
})

test("a message that fails while the person writes the next one waits for them to finish", async () => {
  let fail = () => {}
  const view = rtl.render(
    <>
      <Receiver
        receive={() =>
          new Promise((resolve) => {
            fail = () => resolve({ status: "failed", reason: "no session" })
          })
        }
      />
      <QuickAskHost task={TASK} agentName="Codex" />
    </>,
  )
  await sendAt(view, "Plan › Summary", "FIRST remark", 80)
  rtl.act(() => markPlan())
  rtl.fireEvent.change(await view.findByLabelText(LABEL("Codex")), {
    target: { value: "half a sent" },
  })
  await rtl.act(async () => fail())
  expect(words(view)).toBe("half a sent")
  expect(view.queryByRole("alert")).toBeNull()
  rtl.fireEvent.keyDown(view.getByLabelText(LABEL("Codex")), { key: "Escape" })
  expect(await view.findByRole("alert")).toBeTruthy()
  expect(words(view)).toBe("FIRST remark")
  view.unmount()
})

test("words no session took are kept on the document for the agent's next read", async () => {
  const left: MessageDraft[] = []
  const view = rtl.render(
    <>
      <Receiver receive={async () => ({ status: "failed", reason: "no session" })} />
      <QuickAskHost task={TASK} agentName="Codex" />
    </>,
  )
  rtl.act(() =>
    openQuickAsk({
      kind: "passage",
      place: "Plan › Summary",
      quote: "Usage",
      at: { x: 40, y: 80 },
      context: async () => request(),
      leave: async (draft) => left.push(draft),
    }),
  )
  const field = await view.findByLabelText(LABEL("Codex"))
  rtl.fireEvent.change(field, { target: { value: "Name the build" } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  await rtl.waitFor(() =>
    expect(view.getByTestId("quick-ask-status").textContent).toContain("Queued · Codex reads it"),
  )
  expect(left.map(({ text }) => text)).toEqual(["Name the build"])
  expect(view.queryByRole("alert")).toBeNull()
  view.unmount()
})

test("Escape closes a menu open beside the field first, then the field", async () => {
  const view = rtl.render(
    <>
      <div role="menu" data-open="" data-testid="other-menu" />
      <QuickAskHost task={TASK} agentName="Codex" />
    </>,
  )
  rtl.act(() => markPlan())
  const field = await view.findByLabelText(LABEL("Codex"))
  rtl.fireEvent.keyDown(field, { key: "Escape" })
  expect(view.queryByTestId("quick-ask")).toBeTruthy()
  view.getByTestId("other-menu").removeAttribute("data-open")
  rtl.fireEvent.keyDown(field, { key: "Escape" })
  expect(view.queryByTestId("quick-ask")).toBeNull()
  view.unmount()
})

test("queued behind the agent's step, or typed into a terminal: the status says which", async () => {
  const view = rtl.render(
    <>
      <Receiver receive={async () => ({ status: "queued", where: "conversation" })} />
      <QuickAskHost task={TASK} agentName="Codex" />
    </>,
  )
  rtl.act(() => markPlan())
  const field = await view.findByLabelText(LABEL("Codex"))
  rtl.fireEvent.change(field, { target: { value: "Later is fine" } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  await rtl.waitFor(() =>
    expect(view.getByTestId("quick-ask-status").textContent).toContain(
      "Queued · Codex reads it after this step",
    ),
  )
  view.unmount()
  const terminal = rtl.render(
    <>
      <TerminalReceiver />
      <QuickAskHost task={TASK} agentName="Codex" />
    </>,
  )
  rtl.act(() => markPlan())
  expect((await terminal.findByTitle("Goes to the terminal")).textContent).toBe("Codex")
  rtl.fireEvent.change(terminal.getByLabelText(LABEL("Codex")), { target: { value: "Type it" } })
  rtl.fireEvent.keyDown(terminal.getByLabelText(LABEL("Codex")), { key: "Enter" })
  await rtl.waitFor(() =>
    expect(terminal.getByTestId("quick-ask-status").textContent).toContain(
      "Typed into Codex’s terminal",
    ),
  )
  terminal.unmount()
})

function TerminalReceiver() {
  useQuickAskReceiver(
    TASK,
    true,
    async () => ({ status: "delivered", where: "terminal" }),
    "terminal",
  )
  return null
}

test("the artifact frame's marks are read checked: a spot, a region, words; anything else is dropped", async () => {
  const { readBridge } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
  expect(
    readBridge({
      type: "ql:artifact",
      kind: "mark",
      mark: "spot",
      x: 12.4,
      y: 30,
      section: "Limit",
      quote: "Monthly limit",
      boxes: [],
    }),
  ).toEqual({
    kind: "mark",
    mark: { mark: "spot", x: 12, y: 30, section: "Limit", quote: "Monthly limit", boxes: [] },
  })
  const region = readBridge({
    type: "ql:artifact",
    kind: "mark",
    mark: "region",
    x: 5,
    y: 6,
    width: 300,
    height: 120,
    quote: "Save · Cancel",
    boxes: [{ x: 5, y: 6, width: 300, height: 120 }],
  })
  expect(region).toMatchObject({ mark: { mark: "region", width: 300, height: 120 } })
  expect(
    readBridge({ type: "ql:artifact", kind: "mark", mark: "drop-table", x: 1, y: 1 }),
  ).toBeNull()
  expect(readBridge({ type: "ql:artifact", kind: "mark", mark: "spot", x: "1", y: 1 })).toBeNull()
})

test("a long message the agent recorded as a paste still reads back as the person's words and chip", () => {
  const sent = serializeMessageDraft({ ...contextualDraft(request()), text: "Round per line" })
  const read = readSentMessage(`<pasted_content id="21b4">\n${sent}\n</pasted_content>`)
  expect(read?.words).toBe("Round per line")
  expect(read?.context.place).toBe("Plan › Summary")
})

test("the session on screen takes the message; a hidden one only when none is shown", async () => {
  function Window({ name, shown }: { name: string; shown: boolean }) {
    useQuickAskReceiver(
      TASK,
      true,
      async () => ({
        status: "delivered",
        where: name === "terminal" ? "terminal" : "conversation",
      }),
      "conversation",
      shown,
    )
    return null
  }
  const both = rtl.render(
    <>
      <Window name="conversation" shown />
      <Window name="terminal" shown={false} />
    </>,
  )
  expect(await sendQuickAsk(TASK, contextualDraft(request()))).toEqual({
    status: "delivered",
    where: "conversation",
  })
  both.unmount()
  const hidden = rtl.render(<Window name="terminal" shown={false} />)
  expect(await sendQuickAsk(TASK, contextualDraft(request()))).toEqual({
    status: "delivered",
    where: "terminal",
  })
  hidden.unmount()
})

test("a marked page reads by its step name; other files keep their names", async () => {
  const { pageName } = await import("../../src/ui/quick-ask/task-marks.ts")
  expect(pageName("03-plan.md")).toBe("Plan")
  expect(pageName("verify")).toBe("Verify")
  expect(pageName("README.md")).toBe("README.md")
  expect(pageName("src/billing.ts")).toBe("billing.ts")
})

test("a Shift-click that extends the lines keeps the new highlight; another kind of mark clears it", () => {
  const cleared: string[] = []
  const mark = (kind: "code" | "passage", name: string) => ({
    kind,
    place: name,
    quote: "",
    at: { x: 0, y: 0 },
    context: async () => request(),
    onClose: () => cleared.push(name),
  })
  openQuickAsk(mark("code", "line 10"))
  openQuickAsk(mark("code", "lines 10–12"))
  expect(cleared).toEqual([])
  openQuickAsk(mark("passage", "Plan › Summary"))
  expect(cleared).toEqual(["lines 10–12"])
  closeQuickAsk()
  expect(cleared).toEqual(["lines 10–12", "Plan › Summary"])
})

test("the real terminal window reports only successful typed context and keeps that receipt across view changes", async () => {
  const typed = mock((_text: string) => true)
  const run: import("../../src/ui/run-context.tsx").RunWindow = {
    id: "quick-terminal",
    agent: "codex",
    purpose: { kind: "task", task: TASK },
    task: TASK,
    title: "Quick terminal",
    cwd: "/fixture",
    resumeLine: "",
    generation: 1,
    status: "running",
    startPhase: "ready",
    nativeSession: "quick-native",
    firstPromptAt: "2026-11-11T10:00:00Z",
    startedAt: "2026-11-11T10:00:00Z",
    updatedAt: "2026-11-11T10:00:00Z",
    idempotencyKey: "quick-terminal",
    viewer: {
      type: "viewer-state",
      generation: 1,
      controller: true,
      canType: true,
      canStop: true,
      canResize: true,
      canTakeControl: true,
    },
  }
  const adapter: import("../../src/ui/run-context.tsx").RunAdapter = {
    list: async () => [run],
    start: async () => run,
    control: async () => run,
    subscribe: () => () => {},
    attach: (_run, options) => ({
      mount: async () => {
        if (run.viewer) options.onViewer?.(run.viewer)
      },
      write: () => {},
      onInput: () => () => {},
      resize: () => {},
      focus: () => {},
      dispose: () => {},
      setTheme: () => {},
      sendInput: typed,
    }),
    attachFiles: async (_run, _id, files) =>
      files.map((file) => ({
        path: `/fixture/${file.name}`,
        name: file.name,
        type: file.type === "image/png" ? "image/png" : "text/plain",
        size: file.size,
      })),
    conversation: async () => ({
      agent: "codex",
      source: "transcript",
      events: [],
      cursor: "1",
      truncated: false,
      checklist: null,
      question: null,
      state: "idle",
    }),
  }
  const draw = (current = adapter) => (
    <RunProvider adapter={current}>
      <AgentSidebarHarness currentTask={TASK} agentRunId={run.id} agentView="terminal" />
    </RunProvider>
  )
  const view = rtl.render(draw())
  await view.findByRole("tab", { name: "Terminal" })
  await view.findByTestId("agent-window")
  const draft = { ...contextualDraft(request()), text: "Check the selected rounding rule" }
  typed.mockReturnValueOnce(false)
  await rtl.act(async () =>
    expect((await sendQuickAsk(TASK, draft, { wait: 0 })).status).toBe("failed"),
  )
  expect(typed).toHaveBeenCalledTimes(1)
  expect(view.queryByTestId("terminal-typed-receipt")).toBeNull()
  const image = new File(["PNG fixture"], "selection.png", { type: "image/png" })
  const document = new File(["Original trace"], "trace.txt", { type: "text/plain" })
  typed.mockReturnValueOnce(false)
  await rtl.act(async () =>
    expect((await sendQuickAsk(TASK, { ...draft, files: [image] }, { wait: 0 })).status).toBe(
      "failed",
    ),
  )
  expect(view.queryByTestId("terminal-typed-receipt")).toBeNull()
  await rtl.act(async () =>
    expect(await sendQuickAsk(TASK, { ...draft, files: [image, document] }, { wait: 0 })).toEqual({
      status: "delivered",
      where: "terminal",
    }),
  )
  const receipt = await view.findByTestId("terminal-typed-receipt")
  expect(receipt.textContent).toContain("Typed in")
  expect(receipt.textContent).toContain("Plan › Summary")
  expect(rtl.within(receipt).getByLabelText("1 picture")).toBeTruthy()
  expect(rtl.within(receipt).getByLabelText("1 file")).toBeTruthy()
  const sends = typed.mock.calls.length
  rtl.fireEvent.click(view.getByRole("tab", { name: CONVERSATION_TAB }))
  expect(view.queryByTestId("terminal-typed-receipt")).toBeNull()
  rtl.fireEvent.click(view.getByRole("tab", { name: "Terminal" }))
  expect(await view.findByTestId("terminal-typed-receipt")).toBeTruthy()
  expect(typed).toHaveBeenCalledTimes(sends)
  const next = {
    ...run,
    generation: 2,
    viewer: {
      type: "viewer-state" as const,
      generation: 2,
      controller: true,
      canType: true,
      canStop: true,
      canResize: true,
      canTakeControl: true,
    },
  }
  view.rerender(draw({ ...adapter, list: async () => [next] }))
  await rtl.waitFor(() => expect(view.queryByTestId("terminal-typed-receipt")).toBeNull())
})

test("the field opens below every chosen place, above them near the bottom, and inside the window", () => {
  const height = 180
  const width = 520
  // Pay low on the screen and Card number above it: below both would run off the window, so above.
  const avoid = [
    { x: 100, y: 700, width: 90, height: 40 },
    { x: 100, y: 560, width: 300, height: 36 },
  ]
  const shown = place({ x: 100, y: 742 }, height, width, avoid) as { left: number; top: number }
  expect(shown.top + height).toBeLessThanOrEqual(560 - 4)
  // Room below: under the lowest place, never on the first.
  const high = [
    { x: 100, y: 100, width: 90, height: 40 },
    { x: 100, y: 40, width: 300, height: 36 },
  ]
  const under = place({ x: 100, y: 78 }, height, width, high) as { top: number }
  expect(under.top).toBeGreaterThanOrEqual(140)
  // Near the right edge it stays inside the window.
  const right = place({ x: window.innerWidth - 40, y: 100 }, height, width) as { left: number }
  expect(right.left + width).toBeLessThanOrEqual(window.innerWidth - 12)
})

test("places that fill the canvas: the field stays inside it and hides the least of any one place", () => {
  const height = 150
  const width = 520
  // The canvas starts under the App's header; a heading at its top, a tall card form below.
  const canvas = { x: 240, y: 48, width: 1180, height: window.innerHeight - 48 }
  const heading = { x: 490, y: 160, width: 700, height: 46 }
  const form = { x: 490, y: 300, width: 700, height: window.innerHeight - 320 }
  const shown = place({ x: 490, y: 900 }, height, width, [form, heading], canvas) as {
    left: number
    top: number
  }
  expect(shown.top).toBeGreaterThanOrEqual(canvas.y + 12)
  expect(shown.left).toBeGreaterThanOrEqual(canvas.x + 12)
  // Not on the heading: at the canvas's bottom edge, over part of the tall form.
  expect(shown.top).toBeGreaterThan(heading.y + heading.height)
  expect(shown.top + height).toBeLessThanOrEqual(canvas.y + canvas.height - 12)
})

test("places at the top and the bottom: the field opens in the gap between them, over none", () => {
  const height = 150
  const canvas = { x: 76, y: 106, width: 920, height: 740 }
  const heading = { x: 260, y: 150, width: 560, height: 38 }
  const plan = { x: 540, y: 290, width: 260, height: 85 }
  const questions = { x: 276, y: 758, width: 520, height: 32 }
  const shown = place({ x: 276, y: 796 }, height, 520, [plan, heading, questions], canvas) as {
    top: number
  }
  for (const box of [heading, plan, questions])
    expect(shown.top >= box.y + box.height || shown.top + height <= box.y).toBe(true)
})

test("the field's bounds: the canvas holding a place, under its States strip, above its hint", () => {
  const boxed = (className: string, x: number, y: number, width: number, height: number) => {
    const element = document.createElement("div")
    element.className = className
    element.getBoundingClientRect = () =>
      ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect
    return element
  }
  const canvas = boxed("canvas", 240, 48, 1180, 852)
  canvas.setAttribute("data-quick-ask-bounds", "")
  canvas.append(boxed("dg-states", 260, 72, 480, 34), boxed("dg-mark-hint", 700, 852, 280, 32))
  document.body.append(canvas)
  // Place 1 scrolled above the canvas; the newest place is inside it.
  const bounds = boundsOf({
    kind: "artifact",
    at: { x: 500, y: 600 },
    avoid: [
      { x: 500, y: -200, width: 300, height: 40 },
      { x: 500, y: 500, width: 300, height: 40 },
    ],
  })
  expect(bounds).toEqual({ x: 240, y: 106, width: 1180, height: 852 - 106 })
  expect(boundsOf({ kind: "passage", at: { x: 500, y: 600 } })).toBeUndefined()
  canvas.remove()
})

test("Send needs words beyond the prefill, or a file", () => {
  expect(canSendDraft("Add a state: ", 0, "Add a state: ")).toBe(false)
  expect(canSendDraft("Add a state: Refund pending", 0, "Add a state: ")).toBe(true)
  expect(canSendDraft("", 1)).toBe(true)
  expect(canSendDraft("  ", 0)).toBe(false)
})

test("Escape keeps the words for the next mark; a send uses them up", async () => {
  const got: MessageDraft[] = []
  const view = rtl.render(
    <>
      <Receiver
        receive={async (draft) => {
          got.push(draft)
          return { status: "delivered", where: "conversation" }
        }}
      />
      <QuickAskHost task={TASK} agentName="Claude Code" />
    </>,
  )
  rtl.act(() => markPlan())
  const field = (await view.findByLabelText(LABEL("Claude Code"))) as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "Keep these words" } })
  rtl.fireEvent.keyDown(document, { key: "Escape" })
  await rtl.waitFor(() => expect(view.queryByLabelText(LABEL("Claude Code"))).toBeNull())
  rtl.act(() => markPlan())
  const again = (await view.findByLabelText(LABEL("Claude Code"))) as HTMLTextAreaElement
  expect(again.value).toBe("Keep these words")
  rtl.fireEvent.keyDown(again, { key: "Enter" })
  await rtl.waitFor(() => expect(got).toHaveLength(1))
  rtl.act(() => markPlan())
  const fresh = (await view.findByLabelText(LABEL("Claude Code"))) as HTMLTextAreaElement
  expect(fresh.value).toBe("")
  // Words kept, then deleted by hand: the next mark starts empty.
  rtl.fireEvent.change(fresh, { target: { value: "Second thoughts" } })
  rtl.fireEvent.keyDown(document, { key: "Escape" })
  await rtl.waitFor(() => expect(view.queryByLabelText(LABEL("Claude Code"))).toBeNull())
  rtl.act(() => markPlan())
  const kept = (await view.findByLabelText(LABEL("Claude Code"))) as HTMLTextAreaElement
  expect(kept.value).toBe("Second thoughts")
  rtl.fireEvent.change(kept, { target: { value: "" } })
  rtl.fireEvent.keyDown(document, { key: "Escape" })
  await rtl.waitFor(() => expect(view.queryByLabelText(LABEL("Claude Code"))).toBeNull())
  rtl.act(() => markPlan())
  const cleared = (await view.findByLabelText(LABEL("Claude Code"))) as HTMLTextAreaElement
  expect(cleared.value).toBe("")
  view.unmount()
})

test("a comment kept for the decision leaves no pin of the field's own: its saved pin shows it", async () => {
  const settled: string[] = []
  const view = rtl.render(<QuickAskHost task={TASK} agentName="Claude Code" />)
  rtl.act(() =>
    openQuickAsk({
      kind: "passage",
      place: "Result page",
      quote: "6 of 6 proven",
      at: { x: 40, y: 80 },
      context: async () => request(),
      keep: async () => ({ status: "kept", where: "page" }),
      onSettled: (outcome) => settled.push(outcome),
    }),
  )
  const field = (await view.findByRole("textbox")) as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "Say who it affects" } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  await rtl.waitFor(() => expect(settled).toEqual(["staged"]))
  expect(view.getByTestId("quick-ask-status").textContent).toContain("Comment added")
  view.unmount()
})

test("at a stop the words wait for the decision, or go at once when the person asks now", async () => {
  const kept = mock(async (): Promise<Result> => ({ status: "kept", where: "page" }))
  const results: Result[] = [
    { status: "failed", reason: "No session is open." },
    { status: "delivered", where: "conversation" },
  ]
  const now = mock(async (_draft: MessageDraft) => results.shift() as Result)
  const view = rtl.render(<QuickAskHost task={TASK} agentName="Claude Code" />)
  rtl.act(() =>
    openQuickAsk({
      kind: "artifact",
      place: "Result page",
      quote: "6 of 6 proven",
      at: { x: 40, y: 80 },
      context: async () => request(),
      keep: kept,
      now,
    }),
  )
  const field = (await view.findByRole("textbox", { name: "Your comment" })) as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "What does Finance do first?" } })
  // A comment takes no file; asking now does, and a file picked for it holds the comment back.
  expect(view.queryByRole("button", { name: "Attach files" })).toBeNull()
  rtl.fireEvent.click(view.getByText("Ask now"))
  const picker = view.getByTestId("quick-ask").querySelector("input[type=file]") as HTMLElement
  rtl.fireEvent.change(picker, { target: { files: [new File(["x"], "bill.pdf")] } })
  rtl.fireEvent.click(view.getByText("With your decision"))
  expect(view.getByRole("alert").textContent).toContain("Remove the file, or ask now")
  rtl.fireEvent.click(view.getByText("Ask now"))
  rtl.fireEvent.click(view.getByRole("button", { name: "Send to Claude Code" }))
  // It failed: the field is back with the words, the file and the same choice.
  const again = await view.findByRole("button", { name: "Try again · Claude Code" })
  expect(view.getByText("bill.pdf")).toBeTruthy()
  rtl.fireEvent.click(again)
  await rtl.waitFor(() =>
    expect(view.getByTestId("quick-ask-status").textContent).toContain("Claude Code"),
  )
  expect(now.mock.calls.map(([draft]) => draft.text)).toEqual([
    "What does Finance do first?",
    "What does Finance do first?",
  ])
  expect(kept).not.toHaveBeenCalled()
  view.unmount()
})

test("leaving the page closes its field: the next page never shows the old place", async () => {
  function Open() {
    return <span data-testid="open">{useQuickAskMark() ? "open" : "closed"}</span>
  }
  const view = rtl.render(
    <>
      <QuickAskHost task={TASK} agentName="Claude Code" />
      <Open />
    </>,
  )
  rtl.act(() => markPlan())
  expect(view.getByTestId("open").textContent).toBe("open")
  view.rerender(
    <>
      <QuickAskHost task="proj~other" agentName="Claude Code" />
      <Open />
    </>,
  )
  expect(view.getByTestId("open").textContent).toBe("closed")
  view.unmount()
})
