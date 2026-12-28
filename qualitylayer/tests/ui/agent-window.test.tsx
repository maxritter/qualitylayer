import { afterAll, afterEach, expect, jest, mock, setSystemTime, test } from "bun:test"
import type { TerminalOptions } from "../../src/ui/agent-window/view.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { RunProvider, useRuns } = await import("../../src/ui/run-context.tsx")
const { AgentSidebarHarness } = await import("../helpers/AgentSidebarHarness.tsx")
const { runColors } = await import("../../src/ui/runs-api.ts")
const { DEFAULT_TERMINAL_APPEARANCE, readTerminalAppearance, writeTerminalAppearance } =
  await import("../../src/ui/agent-window/appearance.ts")
afterEach(() => {
  rtl.cleanup()
  localStorage.removeItem("qualitylayer-terminal-visibility-v1")
  // The window's chosen view lasts for the browser session: one test's choice is not the next one's.
  sessionStorage.clear()
  writeTerminalAppearance({ ...DEFAULT_TERMINAL_APPEARANCE })
})
afterAll(() => unmountDom(rtl))

async function choosePick(view: ReturnType<typeof rtl.render>, label: string, option: string) {
  rtl.act(() =>
    rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" }),
  )
  const list = await rtl.within(document.body).findByRole("listbox")
  rtl.act(() => chooseOption(rtl, rtl.within(list).getByRole("option", { name: option })))
}

async function pickOptions(view: ReturnType<typeof rtl.render>, label: string) {
  rtl.act(() =>
    rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" }),
  )
  const list = await rtl.within(document.body).findByRole("listbox")
  const options = rtl
    .within(list)
    .getAllByRole("option")
    .map((item) => item.textContent)
  rtl.act(() => rtl.fireEvent.keyDown(list, { key: "Escape" }))
  return options
}

test("minified terminal tokens keep a dark background in the agent's palette queries", () => {
  const root = document.createElement("div")
  root.style.setProperty("--ql-text", "#ededed")
  root.style.setProperty("--ql-bg-sunken", "#000")
  root.style.setProperty("--ql-accent", "#5da3e5")
  document.body.append(root)
  try {
    expect(runColors(root)).toEqual({ fg: 0xededed, bg: 0x000000, cursor: 0x5da3e5 })
    root.style.setProperty("--ql-text", "#123")
    root.style.setProperty("--ql-bg-sunken", "#ABC")
    root.style.setProperty("--ql-accent", "#def")
    expect(runColors(root)).toEqual({ fg: 0x112233, bg: 0xaabbcc, cursor: 0xddeeff })
    root.style.setProperty("--ql-bg-sunken", "#fafafa")
    expect(runColors(root).bg).toBe(0xfafafa)
  } finally {
    root.remove()
  }
})

test("older appearance preferences keep the default blinking cursor until explicitly disabled", () => {
  localStorage.setItem(
    "qualitylayer-terminal-appearance",
    JSON.stringify({ fontSize: 14, webgl: false }),
  )
  Reflect.deleteProperty(window, "__qlTerminalAppearance")
  expect(readTerminalAppearance()).toMatchObject({ fontSize: 14, webgl: false, cursorBlink: true })
  writeTerminalAppearance({ ...readTerminalAppearance(), cursorBlink: false })
  expect(readTerminalAppearance().cursorBlink).toBe(false)
})

/** Interrupt lives in the ⋯ session menu: open it, look, close it again. */
async function offersInterrupt(h: { view: ReturnType<typeof rtl.render> }) {
  const trigger = h.view.getByRole("button", { name: "Agent controls" })
  rtl.fireEvent.click(trigger)
  const menu = await h.view.findByRole("menu")
  const found = rtl.within(menu).queryByRole("menuitem", { name: /Interrupt/ }) !== null
  rtl.fireEvent.keyDown(menu, { key: "Escape" })
  await rtl.waitFor(() => expect(h.view.queryByRole("menu") === null).toBe(true))
  return found
}
async function menuAction(h: { view: ReturnType<typeof rtl.render> }, name: string) {
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Agent controls" }))
  const menu = await h.view.findByRole("menu")
  rtl.fireEvent.click(rtl.within(menu).getByRole("menuitem", { name }))
}
async function openAppearance(h: { view: ReturnType<typeof rtl.render> }) {
  const trigger = h.view.getByRole("button", { name: "Agent controls" })
  await menuAction(h, "Appearance…")
  return trigger
}
const viewer = {
  type: "viewer-state" as const,
  generation: 1,
  controller: true,
  canType: true,
  canStop: true,
  canResize: true,
  canTakeControl: true,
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
  firstPromptAt: patch.status === "starting" ? undefined : "2026-10-12T12:00:01Z",
  viewer,
  canConfigure: true,
  canResume: true,
  settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "open" },
  ...patch,
})
function show(value = run(), phone = false) {
  let options: TerminalOptions | undefined
  let controlReady: (() => void) | undefined
  const attachmentReady = new Promise<void>((resolve) => {
    controlReady = resolve
  })
  const focus = mock(() => {})
  const dispose = mock(() => {})
  const setTheme = mock(() => {})
  const retry = mock(() => {})
  const control = mock(async () => undefined)
  const attachmentControl = mock(() => true)
  const mount = mock(async () => {})
  const attach = mock((_run: RunWindow, opts: TerminalOptions) => {
    options = opts
    return {
      mount: async () => {
        opts.onControl?.(attachmentControl)
        controlReady?.()
        await mount()
      },
      write: () => {},
      onInput: () => () => {},
      resize: () => {},
      focus,
      dispose,
      setTheme,
      retryRenderer: retry,
    }
  })
  let changed: (() => void) | undefined
  const adapter: RunAdapter = {
    list: async () => [value],
    start: async () => value,
    control,
    subscribe: (listener) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
    attach,
  }
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <AgentSidebarHarness phone={phone} agentRunId={value.id} />
    </RunProvider>,
  )
  return {
    view,
    focus,
    dispose,
    setTheme,
    retry,
    control,
    attachmentControl,
    attachmentReady,
    attach,
    mount,
    update(next: RunWindow) {
      value = next
      changed?.()
    },
    get options() {
      return options
    },
  }
}

test("an allocated task waits for its host before its first terminal attachment", async () => {
  const initial = run({ status: "starting", startPhase: "task-created", viewer: undefined })
  const h = show(initial)
  await rtl.waitFor(() => expect(h.view.getByTestId("agent-window")).toBeTruthy())
  expect(h.attach).not.toHaveBeenCalled()
  await rtl.act(async () => {
    h.update({ ...initial, status: "running", startPhase: "ready" })
  })
  await h.attachmentReady
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.control).not.toHaveBeenCalled()
})

test("a transport error survives ordinary run refreshes until reconnect", async () => {
  const initial = run()
  const h = show(initial)
  await h.attachmentReady
  rtl.act(() =>
    h.options?.onEvent?.({
      type: "error",
      code: "disconnected",
      message: "The terminal connection failed",
    }),
  )
  expect(h.view.getByText("The terminal connection failed")).toBeTruthy()
  await rtl.act(async () => {
    h.update({ ...initial, viewer: { ...viewer }, updatedAt: "2026-10-12T12:00:02Z" })
  })
  expect(h.view.getByText("The terminal connection failed")).toBeTruthy()
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Reconnect" }))
  await rtl.waitFor(() =>
    expect(h.view.queryByText("The terminal connection failed") === null).toBe(true),
  )
})

test("a deferred settings failure is visible with its sheet closed and offers the original draft", async () => {
  const initial = run({
    pendingSettings: {
      id: "settings-failure",
      generation: 1,
      nativeSession: "synthetic",
      requestedAt: "2026-10-12T12:00:02Z",
      requestedStatus: "running",
      authorityProof: "fixture",
      settings: { effort: "high" },
      error: "Fixture settings could not be applied",
    },
  })
  const h = show(initial)
  await h.attachmentReady
  expect(h.view.getByRole("alert").textContent).toContain("Fixture settings could not be applied")
  expect(h.view.queryByRole("dialog")).toBeNull()
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Change settings" }))
  await rtl.within(document.body).findByRole("dialog")
  expect(
    rtl.within(document.body).getByRole("radio", { name: "High" }).getAttribute("aria-checked"),
  ).toBe("true")
  expect(h.control).not.toHaveBeenCalled()
})

test("a reconnect stays visibly loading until the terminal has parsed its restored output", async () => {
  const h = show()
  await rtl.waitFor(() => expect(h.options).toBeDefined())
  rtl.act(() => h.options?.onPresentation?.("restoring"))
  expect(h.view.getByText("Restoring Codex")).toBeDefined()
  rtl.act(() => h.options?.onEvent?.({ type: "replay-end", epoch: 1 }))
  expect(h.view.getByText("Loading this session’s output…")).toBeDefined()
  rtl.act(() => h.options?.onPresentation?.("ready"))
  expect(h.view.queryByText("Restoring Codex")).toBeNull()
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.dispose).not.toHaveBeenCalled()
})

test("a persistent permission hook marks the sidebar and notifies at three seconds without polling", async () => {
  const initial = run({
    settings: { perm: "fewer", typeFrom: "keyPaired", onQuit: "keep", windowMode: "fold" },
  })
  const h = show(initial)
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  const now = Date.now()
  const raf = window.requestAnimationFrame
  const title = document.title
  jest.useFakeTimers()
  setSystemTime(new Date(now))
  window.requestAnimationFrame = () => 1
  try {
    await rtl.act(async () => {
      h.update({ ...initial, waitSince: new Date(now).toISOString(), attention: "clear" })
      await Promise.resolve()
    })
    rtl.act(() => {
      setSystemTime(new Date(now + 1999))
      jest.advanceTimersByTime(1999)
    })
    expect(h.view.queryByText("Codex is waiting for your answer in the window.")).toBeNull()
    expect(document.title).not.toStartWith("ql-notify:")
    rtl.act(() => {
      setSystemTime(new Date(now + 2000))
      jest.advanceTimersByTime(1)
    })
    expect(h.view.getByText("Codex is waiting for your answer in the window.")).toBeDefined()
    expect(document.title).toContain("Codex asks for permission")
    expect(h.view.getByTestId("agent-window").hidden).toBe(false)
    expect(h.attach).toHaveBeenCalledTimes(1)
    await rtl.act(async () => {
      h.update({ ...initial, waitSince: undefined, attention: "clear" })
      await Promise.resolve()
    })
    expect(h.view.queryByText("Codex is waiting for your answer in the window.")).toBeNull()
  } finally {
    window.requestAnimationFrame = raf
    document.title = title
    jest.useRealTimers()
    setSystemTime()
  }
})

test("a reviewer approval cleared before three seconds never marks the sidebar or notifies", async () => {
  const initial = run({
    settings: { perm: "fewer", typeFrom: "keyPaired", onQuit: "keep", windowMode: "fold" },
  })
  const h = show(initial)
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  const now = Date.now()
  const title = document.title
  jest.useFakeTimers()
  setSystemTime(new Date(now))
  try {
    await rtl.act(async () => {
      h.update({ ...initial, waitSince: new Date(now).toISOString(), attention: "clear" })
      await Promise.resolve()
    })
    rtl.act(() => {
      setSystemTime(new Date(now + 100))
      jest.advanceTimersByTime(100)
    })
    await rtl.act(async () => {
      h.update({ ...initial, waitSince: undefined, attention: "clear" })
      await Promise.resolve()
    })
    rtl.act(() => {
      setSystemTime(new Date(now + 5000))
      jest.advanceTimersByTime(4900)
    })
    expect(h.view.queryByText("Codex is waiting for your answer in the window.")).toBeNull()
    expect(document.title).toBe(title)
    expect(h.view.getByTestId("agent-window").hidden).toBe(false)
  } finally {
    jest.useRealTimers()
    setSystemTime()
  }
})

test("a matured wait selects its watching window and clearing never steals selection back", async () => {
  const first = run({ id: "first" })
  const second = run({
    id: "second",
    viewer: { ...viewer, controller: false, canType: false, canResize: false },
    settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "fold" },
  })
  let rows = [first, second]
  let changed: (() => void) | undefined
  const focus = mock(() => {})
  const options = new Map<string, TerminalOptions>()
  const adapter: RunAdapter = {
    list: async () => rows,
    start: async () => second,
    control: async () => undefined,
    subscribe: (callback) => {
      changed = callback
      return () => {
        changed = undefined
      }
    },
    attach: (item, opts) => {
      options.set(item.id, opts)
      return {
        mount: async () => {},
        write: () => {},
        onInput: () => () => {},
        resize: () => {},
        focus,
        dispose: () => {},
        setTheme: () => {},
      }
    },
  }
  let selected = ""
  function Probe() {
    const context = useRuns()
    selected = context.selected?.id ?? ""
    return (
      <button type="button" onClick={() => context.select("first")}>
        First window
      </button>
    )
  }
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <Probe />
      <AgentSidebarHarness phone={false} />
    </RunProvider>,
  )
  await rtl.waitFor(() => expect(selected).toBe("second"))
  rtl.fireEvent.click(view.getByText("First window"))
  expect(selected).toBe("first")
  const now = Date.now()
  jest.useFakeTimers()
  setSystemTime(new Date(now))
  try {
    await rtl.act(async () => {
      rows = [first, { ...second, waitSince: new Date(now).toISOString(), attention: "clear" }]
      changed?.()
      await Promise.resolve()
    })
    expect(selected).toBe("first")
    rtl.act(() => {
      setSystemTime(new Date(now + 3000))
      jest.advanceTimersByTime(3000)
    })
    expect(selected).toBe("second")
    expect(view.getByText("Codex is waiting for your answer in the window.")).toBeDefined()
    expect(options.get("second")?.watching).toBe(true)
    expect(focus).not.toHaveBeenCalled()
    rtl.fireEvent.click(view.getByText("First window"))
    await rtl.act(async () => {
      rows = [first, second]
      changed?.()
      await Promise.resolve()
    })
    rtl.act(() => {
      setSystemTime(new Date(now + 6000))
      jest.advanceTimersByTime(3000)
    })
    expect(selected).toBe("first")
  } finally {
    jest.useRealTimers()
    setSystemTime()
  }
})
test("starting opens the untouched terminal and offers no Interrupt", async () => {
  const { view } = show(run({ status: "starting" }))
  await view.findByRole("region", { name: "Codex's output" })
  expect(await offersInterrupt({ view })).toBe(false)
  expect(view.getByRole("region", { name: "Codex's output" })).toBeDefined()
  expect(view.queryByRole("textbox")).toBeNull()
})
test("known agents stay Starting after host ready until the first prompt hook", async () => {
  const before = run({ status: "running", firstPromptAt: undefined })
  const h = show(before)
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() => h.options?.onEvent?.({ type: "status", status: "running", cols: 80, rows: 24 }))
  expect(await offersInterrupt(h)).toBe(false)
  expect(h.view.getByRole("region", { name: "Codex's output" })).toBeDefined()
  rtl.act(() => h.update({ ...before, firstPromptAt: "2026-10-12T12:01:00Z" }))
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  expect(await offersInterrupt(h)).toBe(true)
  expect(h.attach).toHaveBeenCalledTimes(1)
})
test("terminal appearance changes preserve the mounted session and Escape returns focus", async () => {
  const h = show()
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  const button = await openAppearance(h)
  const panel = h.view.getByRole("region", { name: "Appearance" })
  const cursor = rtl.within(panel).getByRole("switch", { name: "Blinking cursor" })
  expect(cursor.getAttribute("aria-checked")).toBe("true")
  rtl.fireEvent.click(cursor)
  expect(readTerminalAppearance().cursorBlink).toBe(false)
  rtl.fireEvent.click(rtl.within(panel).getByRole("button", { name: "Increase font size" }))
  await choosePick(h.view, "Colours", "Dark")
  expect(readTerminalAppearance()).toMatchObject({ fontSize: 14, palette: "dark" })
  expect(runColors()).toEqual({ fg: 0xededed, bg: 0, cursor: 0x5da3e5 })
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.control).not.toHaveBeenCalled()
  rtl.fireEvent.keyDown(panel, { key: "Escape" })
  expect(h.view.queryByRole("region", { name: "Appearance" })).toBeNull()
  expect(document.activeElement).toBe(button)
  await openAppearance(h)
  expect(h.view.getByText("14 px")).toBeDefined()
  expect(h.view.getByRole("switch", { name: "Blinking cursor" }).getAttribute("aria-checked")).toBe(
    "false",
  )
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Reset appearance" }))
  expect(readTerminalAppearance()).toEqual(DEFAULT_TERMINAL_APPEARANCE)
  expect(h.attach).toHaveBeenCalledTimes(1)
})
test("Escape closes an appearance choice before closing terminal settings", async () => {
  const h = show()
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  await openAppearance(h)
  expect(await pickOptions(h.view, "Weight")).toEqual(["Normal", "Medium", "Bold"])
  const panel = h.view.getByRole("region", { name: "Appearance" })
  expect(panel).toBeDefined()
  rtl.fireEvent.keyDown(panel, { key: "Escape" })
  expect(h.view.queryByRole("region", { name: "Appearance" })).toBeNull()
})

test("a watcher can adjust appearance without acquiring input or run configuration authority", async () => {
  const h = show(
    run({
      viewer: { ...viewer, controller: false, canType: false, canResize: false },
      canConfigure: false,
    }),
  )
  await h.view.findByRole("button", { name: "Take control" })
  await openAppearance(h)
  const font = h.view.getByRole("textbox", { name: "Font" })
  rtl.fireEvent.change(font, { target: { value: "JetBrainsMono Nerd Font" } })
  rtl.fireEvent.blur(font)
  expect(readTerminalAppearance().fontFamily).toBe("JetBrainsMono Nerd Font")
  // A name that could smuggle a second family is refused.
  rtl.fireEvent.change(font, { target: { value: 'Mono", serif' } })
  rtl.fireEvent.blur(font)
  expect(readTerminalAppearance().fontFamily).toBe("")
  expect(h.control).not.toHaveBeenCalled()
  expect(h.focus).not.toHaveBeenCalled()
  expect(h.view.queryByRole("tab", { name: "This session" })).toBeNull()
})
test("blocked preference storage keeps appearance usable and a retry clears the warning", async () => {
  const h = show()
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  await openAppearance(h)
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  if (!storage) throw new Error("Fixture storage descriptor is missing")
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("Storage blocked")
    },
  })
  try {
    expect(() => localStorage.setItem("probe", "value")).toThrow("Storage blocked")
    rtl.fireEvent.click(h.view.getByRole("button", { name: "Increase font size" }))
    expect(readTerminalAppearance().fontSize).toBe(14)
    expect(h.view.getByRole("alert").textContent).toContain("could not save it for next time")
  } finally {
    Object.defineProperty(globalThis, "localStorage", storage)
  }
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Reset appearance" }))
  expect(h.view.queryByRole("alert")).toBeNull()
  expect(readTerminalAppearance()).toEqual(DEFAULT_TERMINAL_APPEARANCE)
})
test("server authority allows Stop for a watcher without focus, typing or settings", async () => {
  const h = show(
    run({
      viewer: {
        ...viewer,
        controller: false,
        canType: false,
        canResize: false,
        canTakeControl: false,
      },
      canConfigure: false,
    }),
  )
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  expect(h.focus).not.toHaveBeenCalled()
  expect(h.options?.watching).toBe(true)
  expect(await offersInterrupt(h)).toBe(false)
  expect(h.view.queryByRole("tab", { name: "This session" })).toBeNull()
  await menuAction(h, "Stop session")
  await rtl.waitFor(() =>
    expect(h.control).toHaveBeenCalledWith("demo-run", { action: "stop", generation: 1 }),
  )
})

test("truncation and protocol errors remain visible with recovery", async () => {
  const h = show()
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() =>
    h.options?.onEvent?.({
      type: "replay-begin",
      epoch: 1,
      cols: 80,
      rows: 24,
      kind: "rebuild",
      truncated: true,
      upTo: 0,
    }),
  )
  expect(h.view.getByText("Earlier output was trimmed")).toBeDefined()
  rtl.act(() =>
    h.options?.onEvent?.({ type: "error", code: "transport", message: "The connection failed" }),
  )
  expect(h.view.getByRole("alert").textContent).toContain("The connection failed")
  expect(h.view.getByRole("button", { name: "Reconnect" })).toBeDefined()
})
test("another agent gets the request once and no unqualified controls", async () => {
  const h = show(run({ agent: "other", request: "Synthetic brief" }))
  await h.view.findByRole("button", { name: "Send the request" })
  expect(await offersInterrupt(h)).toBe(false)
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send the request" }))
  await rtl.waitFor(() => expect(h.control).toHaveBeenCalledTimes(1))
  expect(h.view.getByRole("button", { name: "Request sent" })).toHaveProperty("disabled", true)
})
test("take control waits for server confirmation before the terminal can type", async () => {
  const h = show(
    run({ viewer: { ...viewer, controller: false, canType: false, canResize: false } }),
  )
  await h.view.findByRole("button", { name: "Take control" })
  await rtl.act(async () => h.attachmentReady)
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Take control" }))
  await rtl.waitFor(() => expect(h.attachmentControl).toHaveBeenCalledWith("take-control"))
  expect(h.control).not.toHaveBeenCalled()
  expect(h.options?.watching).toBe(true)
  rtl.act(() => h.options?.onViewer?.(viewer))
  await rtl.waitFor(() => expect(h.view.queryByText(/Watching\./) === null).toBe(true))
  expect(await offersInterrupt(h)).toBe(true)
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.dispose).not.toHaveBeenCalled()
  rtl.act(() =>
    h.options?.onViewer?.({ ...viewer, controller: false, canType: false, canResize: false }),
  )
  await h.view.findByRole("button", { name: "Take control" })
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Take control" }))
  expect(h.attachmentControl).toHaveBeenCalledTimes(2)
  expect(h.attach).toHaveBeenCalledTimes(1)
  expect(h.dispose).not.toHaveBeenCalled()
})
test("a disconnected attachment cannot take control through an HTTP fallback", async () => {
  const h = show(
    run({ viewer: { ...viewer, controller: false, canType: false, canResize: false } }),
  )
  await h.view.findByRole("button", { name: "Take control" })
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() => h.options?.onControl?.(undefined))
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Take control" }))
  await h.view.findByText("This window could not take control. Reconnect and try again.")
  expect(h.attachmentControl).not.toHaveBeenCalled()
  expect(h.control).not.toHaveBeenCalled()
  expect(h.options?.watching).toBe(true)
})
test("a retired attachment's events and control sender cannot affect its replacement", async () => {
  const h = show(
    run({ viewer: { ...viewer, controller: false, canType: false, canResize: false } }),
  )
  await h.view.findByRole("button", { name: "Take control" })
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  const old = h.options
  rtl.act(() => old?.onEvent?.({ type: "error", code: "disconnected", message: "Disconnected" }))
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Reconnect" }))
  expect(h.dispose).toHaveBeenCalledTimes(1)
  const fake = mock(() => true)
  rtl.act(() => {
    old?.onViewer?.(viewer)
    old?.onControl?.(fake)
    old?.onEvent?.({ type: "error", code: "late", message: "Late error" })
  })
  expect(h.view.queryByText("Late error")).toBeNull()
  expect(h.options?.watching).toBe(true)
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Take control" }))
  await rtl.waitFor(() => expect(h.attachmentControl).toHaveBeenCalledWith("take-control"))
  expect(fake).not.toHaveBeenCalled()
})
test("an ended sidebar keeps its screen and does not offer an unavailable native resume", async () => {
  const h = show(run({ status: "stopped", canResume: false, nativeSession: undefined }))
  await h.view.findByText("Session ended · work kept")
  expect(h.view.queryByRole("button", { name: "Continue previous session" })).toBeNull()
  expect(h.view.queryByRole("region", { name: "Codex's output" })).toBeNull()
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  expect(h.dispose).not.toHaveBeenCalled()
  expect(h.control).not.toHaveBeenCalled()
})

test("a retired terminal mount rejection cannot report an error in the replacement", async () => {
  const h = show()
  let rejectMount: ((cause: Error) => void) | undefined
  h.mount.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectMount = reject
      }),
  )
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() =>
    h.options?.onEvent?.({ type: "error", code: "retry", message: "Reconnect this fixture" }),
  )
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Reconnect" }))
  await rtl.act(async () => rejectMount?.(new Error("Retired mount failed")))
  expect(h.view.queryByText("Retired mount failed")).toBeNull()
  expect(h.attach).toHaveBeenCalledTimes(2)
})

test("a phone keeps focus and resize preferences off even with controller authority", async () => {
  const h = show(run(), true)
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  // The terminal attaches in an effect after the dock first draws; its options exist only from then on.
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  expect(h.options?.phone).toBe(true)
  expect(h.focus).not.toHaveBeenCalled()
  rtl.fireEvent.pointerDown(h.view.getByRole("region", { name: "Codex's output" }))
  expect(h.focus).not.toHaveBeenCalled()
})
test("theme changes reach setTheme on the same mounted terminal", async () => {
  const h = show()
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  const before = h.setTheme.mock.calls.length
  rtl.act(() => document.documentElement.setAttribute("data-theme", "dark"))
  await rtl.waitFor(() => expect(h.setTheme.mock.calls.length).toBeGreaterThan(before))
  expect(h.dispose).not.toHaveBeenCalled()
  document.documentElement.removeAttribute("data-theme")
})
test("unknown turn boundaries never offer Restart and stale authority cannot grant input", async () => {
  const h = show(
    run({
      viewer: { ...viewer, canType: false, controller: false, canResize: false },
      canRestart: false,
    }),
  )
  await h.view.findByRole("button", { name: "Take control" })
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() => h.options?.onViewer?.({ ...viewer, generation: 2 }))
  expect(h.options?.watching).toBe(true)
  rtl.act(() => h.options?.onViewer?.(viewer))
  await rtl.waitFor(() => expect(h.view.queryByText(/Watching\./) === null).toBe(true))
  expect(await offersInterrupt(h)).toBe(true)
  await menuAction(h, "Model & effort…")
  // The menu opens one settings sheet; unchanged choices keep Apply disabled.
  const sheet = await h.view.findByRole("dialog", { name: "Session settings" })
  expect(rtl.within(sheet).getByRole("button", { name: "Apply changes" })).toHaveProperty(
    "disabled",
    true,
  )
  expect(
    rtl.within(sheet).getByRole("button", { name: "Apply changes" }).getAttribute("title"),
  ).toContain("after this turn")
})
test("unknown initial authority prefers control without granting input or focusing", async () => {
  const h = show(run({ viewer: undefined }))
  // Before the server confirms control, loading stays visible and input is unavailable.
  await h.view.findByText("Connecting to Codex")
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  expect(h.options?.watching).toBe(false)
  expect(h.focus).not.toHaveBeenCalled()
  expect(await offersInterrupt(h)).toBe(false)
})
test("status refreshes without viewer fields retain the socket's confirmed input authority", async () => {
  const initial = run({ status: "starting", viewer: undefined })
  const h = show(initial)
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() => h.options?.onViewer?.(viewer))
  rtl.act(() => h.update({ ...initial, status: "running", firstPromptAt: "2026-10-12T12:00:01Z" }))
  expect(await offersInterrupt(h)).toBe(true)
  expect(h.view.queryByText(/Connecting to the session/)).toBeNull()
  expect(h.view.queryByText(/Watching\./)).toBeNull()
  expect(h.attach).toHaveBeenCalledTimes(1)
})
test("a rejected request stays retryable and successful delivery cannot repeat", async () => {
  const h = show(run({ agent: "other", request: "Synthetic brief" }))
  await h.view.findByRole("button", { name: "Send the request" })
  h.control.mockRejectedValueOnce(new Error("Request rejected"))
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send the request" }))
  await h.view.findAllByText("Request rejected")
  expect(h.view.getByRole("button", { name: "Send the request" })).toHaveProperty("disabled", false)
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send the request" }))
  await h.view.findByRole("button", { name: "Request sent" })
  expect(h.control).toHaveBeenCalledTimes(2)
})
function StartFixture() {
  const { start } = useRuns()
  return (
    <button
      type="button"
      onClick={() =>
        void start({
          agent: "codex",
          purpose: { kind: "task", task: "task" },
          idempotencyKey: "start",
        })
      }
    >
      Start fixture
    </button>
  )
}
test("an older pending list cannot remove a successfully started task Agent", async () => {
  let resolveList: ((runs: RunWindow[]) => void) | undefined
  const adapter: RunAdapter = {
    list: () =>
      new Promise((resolve) => {
        resolveList = resolve
      }),
    start: async () => run(),
    control: async () => undefined,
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
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <StartFixture />
      <AgentSidebarHarness phone={false} />
    </RunProvider>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Start fixture" }))
  await view.findByRole("region", { name: "Codex's output" })
  await rtl.act(async () => resolveList?.([]))
  expect(view.getByRole("region", { name: "Codex's output" })).toBeDefined()
})
test("sidebar recovery preserves native session settings without protected overrides", async () => {
  const h = show(run({ status: "stopped", canConfigure: false, canResume: true }))
  const resume = await h.view.findByRole("button", { name: "Continue previous session" })
  rtl.fireEvent.click(resume)
  await rtl.waitFor(() =>
    expect(h.control).toHaveBeenCalledWith("demo-run", {
      action: "resume",
      generation: 1,
      mode: "continue",
    }),
  )
})

test("a failed WebGL renderer says so, keeps the session and can try again", async () => {
  let report: ((state: "webgl" | "basic" | "failed") => void) | undefined
  const h = show()
  await rtl.waitFor(() => expect(h.options).toBeDefined())
  report = h.options?.onRenderer
  await rtl.waitFor(() => expect(h.attach).toHaveBeenCalledTimes(1))
  rtl.act(() => report?.("failed"))
  expect(h.view.getByText(/WebGL stopped working/)).toBeDefined()
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Try WebGL again" }))
  expect(h.retry).toHaveBeenCalledTimes(1)
  rtl.act(() => report?.("webgl"))
  expect(h.view.queryByText(/WebGL stopped working/)).toBeNull()
})
