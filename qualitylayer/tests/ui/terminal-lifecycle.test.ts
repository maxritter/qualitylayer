import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { Terminal } from "@xterm/xterm"
import { createHeadlessTerminal } from "restty/headless"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const fonts = await import("../../src/ui/agent-window/fonts.ts")
const { XtermView } = await import("../../src/ui/agent-window/xterm-view.ts")
const { createTerminalView } = await import("../../src/ui/agent-window/view.ts")
const { TerminalReceiver } = await import("../../src/ui/agent-window/transport.ts")
const originalSocket = globalThis.WebSocket
class LifecycleSocket {
  static OPEN = 1
  readyState = 0
  bufferedAmount = 0
  close() {
    this.readyState = 3
  }
}
beforeEach(() => {
  globalThis.WebSocket = LifecycleSocket as unknown as typeof WebSocket
})
afterEach(() => {
  globalThis.WebSocket = originalSocket
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))
const options = { url: "/fixture", watching: false, generation: 1, resume: "fixture resume" }

test("reconnecting replays bounded history with many resizes without reporting an output flood", async () => {
  const errors: string[] = []
  const view = new XtermView({
    ...options,
    onEvent: (frame) => {
      if (frame.type === "error") errors.push(frame.code)
    },
  })
  const drawn: (
    | { type: "write"; data: string }
    | { type: "resize"; cols: number; rows: number }
  )[] = []
  const terminal = {
    cols: 80,
    rows: 24,
    options: {},
    modes: {},
    buffer: { active: {} },
    getSelection: () => "",
    resize(cols: number, rows: number) {
      this.cols = cols
      this.rows = rows
      drawn.push({ type: "resize", cols, rows })
    },
    write(text: string, done: () => void) {
      drawn.push({ type: "write", data: text })
      queueMicrotask(done)
    },
    dispose() {},
  }
  const internal = view as unknown as {
    terminal: typeof terminal
    canType: boolean
    output: Promise<void>
    hostResize(cols: number, rows: number): void
  }
  internal.terminal = terminal
  internal.canType = true
  const receiver = new TerminalReceiver({
    write: (text) => view.write(text),
    resize: (cols, rows) => internal.hostResize(cols, rows),
  })
  const events = Array.from({ length: 80 }, (_, i): typeof drawn => [
    { type: "resize", cols: 80 + (i % 2), rows: 24 },
    { type: "write", data: `${i === 40 ? "x".repeat(256_000) : ""}frame ${i}\r\n` },
  ]).flat()
  const data = new TextEncoder().encode(
    JSON.stringify({
      kind: "restty-headless-replay",
      version: 1,
      initialCols: 80,
      initialRows: 24,
      cols: 81,
      rows: 24,
      events,
    }),
  )
  try {
    for (const epoch of [1, 2]) {
      drawn.length = 0
      receiver.receive({
        type: "replay-begin",
        epoch,
        cols: 80,
        rows: 24,
        kind: "replay",
        truncated: false,
        upTo: 0,
      })
      receiver.receive({ type: "replay-chunk", epoch, data })
      receiver.receive({ type: "replay-end", epoch })
      await internal.output
      expect(errors).toEqual([])
      expect(drawn).toEqual([
        { type: "write", data: "\x1bc" },
        { type: "resize", cols: 80, rows: 24 },
        ...events,
      ])
      expect(view.diagnostics()).toMatchObject({
        pendingWrites: 0,
        pendingOutputBytes: 0,
        state: "ready",
      })
    }
  } finally {
    view.dispose()
  }
})

test("a stalled display still bounds a resize-only backlog and releases its pending work", async () => {
  const errors: string[] = []
  const view = new XtermView({
    ...options,
    onEvent: (frame) => {
      if (frame.type === "error") errors.push(frame.code)
    },
  })
  const disposed = mock(() => {})
  const internal = view as unknown as {
    terminal: { write(text: string, done: () => void): void; dispose(): void }
    output: Promise<void>
    hostResize(cols: number, rows: number): void
  }
  internal.terminal = { write() {}, dispose: disposed }
  try {
    view.write("stalled")
    await Promise.resolve()
    for (let i = 0; i < 140_000; i++) internal.hostResize(80 + (i % 2), 24)
    await internal.output
    expect(errors).toEqual(["viewer_overloaded"])
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(view.diagnostics()).toMatchObject({ pendingWrites: 0, pendingOutputBytes: 0 })
  } finally {
    view.dispose()
  }
})

test("a stalled display still rejects a large output backlog after interleaved resizes", async () => {
  const errors: string[] = []
  const view = new XtermView({
    ...options,
    onEvent: (frame) => {
      if (frame.type === "error") errors.push(frame.code)
    },
  })
  const internal = view as unknown as {
    terminal: { write(text: string, done: () => void): void; dispose(): void }
    output: Promise<void>
    hostResize(cols: number, rows: number): void
  }
  internal.terminal = { write() {}, dispose() {} }
  try {
    view.write("stalled")
    await Promise.resolve()
    for (let i = 0; i < 20; i++) {
      internal.hostResize(80 + (i % 2), 24)
      view.write("x".repeat(256_000))
    }
    await internal.output
    expect(errors).toEqual(["viewer_overloaded"])
    expect(view.diagnostics()).toMatchObject({ pendingWrites: 0, pendingOutputBytes: 0 })
  } finally {
    view.dispose()
  }
})

test("a stalled display still bounds non-output control operations", async () => {
  const errors: string[] = []
  const view = new XtermView({
    ...options,
    onEvent: (frame) => {
      if (frame.type === "error") errors.push(frame.code)
    },
  })
  const internal = view as unknown as {
    canResize: boolean
    terminal: { write(text: string, done: () => void): void; dispose(): void }
    output: Promise<void>
  }
  internal.terminal = { write() {}, dispose() {} }
  internal.canResize = true
  try {
    view.write("stalled")
    await Promise.resolve()
    for (let i = 0; i < 200; i++) view.resize(80 + (i % 2), 24)
    await internal.output
    expect(errors).toEqual(["viewer_overloaded"])
    expect(view.diagnostics()).toMatchObject({ pendingWrites: 0, pendingOutputBytes: 0 })
  } finally {
    view.dispose()
  }
})

test("the browser entry exports its xterm renderer directly", async () => {
  const entry = await import("../../src/ui/agent-window/xterm-view.ts")
  expect(Reflect.get(entry, "createXtermView")).toBeFunction()
})

test("the App parser agrees with the native host on common Unicode cursor widths and wrapping", async () => {
  const load = spyOn(fonts, "loadBrowserTerminalFonts").mockResolvedValue(undefined)
  const stopBeforeRenderer = new Error("parser-only terminal fixture")
  const open = spyOn(Terminal.prototype, "open").mockImplementation(() => {
    throw stopBeforeRenderer
  })
  const view = new XtermView(options)
  const host = await createHeadlessTerminal({ cols: 86, rows: 35, replay: false })
  try {
    await expect(view.mount(document.createElement("section"))).rejects.toBe(stopBeforeRenderer)
    const terminal = (view as unknown as { terminal: Terminal }).terminal
    terminal.resize(86, 35)
    for (const text of [
      "ASCII input stays exact",
      "🎯",
      "🔔",
      "✅",
      "🚀",
      "😀",
      "🟢",
      "✻ ⏺ ⎿",
      "é e\u0301",
      "中 日本語",
      "👩‍💻",
      "👋🏽",
      "❤️ ♥️ ✈️ 1️⃣",
      `${"x".repeat(84)}🎯A`,
    ]) {
      host.write(`\x1bc${text}`)
      await new Promise<void>((resolve) => terminal.write(`\x1bc${text}`, resolve))
      const cursor = host.snapshot()?.cursor
      if (!cursor) throw new Error("Native terminal cursor is unavailable")
      expect(
        { row: terminal.buffer.active.cursorY, col: terminal.buffer.active.cursorX },
        `Native and displayed cursor after ${JSON.stringify(text)}`,
      ).toEqual({ row: cursor.row, col: cursor.col })
    }
  } finally {
    host.dispose()
    view.dispose()
    open.mockRestore()
    load.mockRestore()
  }
})

test("concurrent mounts cannot create two terminals while the same fonts are loading", async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const load = spyOn(fonts, "loadBrowserTerminalFonts").mockReturnValue(pending)
  const view = new XtermView(options)
  const root = document.createElement("section")
  try {
    const first = view.mount(root)
    const second = view.mount(root)
    expect(load).toHaveBeenCalledTimes(1)
    await expect(second).rejects.toThrow("terminal already mounted")
    view.dispose()
    finish()
    await first
    expect(root.children).toHaveLength(0)
  } finally {
    view.dispose()
    finish()
    load.mockRestore()
  }
})

test("a retired view starts no font work or late canvas after disposal", async () => {
  const load = spyOn(fonts, "loadBrowserTerminalFonts").mockResolvedValue(undefined)
  const view = new XtermView(options)
  const root = document.createElement("section")
  try {
    view.dispose()
    await view.mount(root)
    expect(load).not.toHaveBeenCalled()
    expect(root.children).toHaveLength(0)
  } finally {
    load.mockRestore()
  }
})

test("a clipped or collapsed root cannot shrink its retained agent screen to 2 by 1", () => {
  const root = document.createElement("section")
  const screen = document.createElement("div")
  screen.className = "xterm-screen"
  screen.getBoundingClientRect = () => ({ width: 800, height: 480 }) as DOMRect
  root.append(screen)
  let width = 0,
    height = 0
  Object.defineProperties(root, {
    clientWidth: { get: () => width },
    clientHeight: { get: () => height },
  })
  const resize = mock((_cols: number, _rows: number) => {})
  const view = new XtermView(options)
  const fit = view as unknown as {
    root: HTMLElement
    canResize: boolean
    terminal: { cols: number; rows: number; element: HTMLElement; resize: typeof resize }
    fit(): void
  }
  fit.root = root
  fit.canResize = true
  fit.terminal = { cols: 80, rows: 24, element: root, resize }
  fit.fit()
  width = 1
  height = 1
  fit.fit()
  width = 20
  height = 20
  fit.fit()
  expect(resize).not.toHaveBeenCalled()
  width = 600
  height = 240
  fit.fit()
  expect(resize.mock.calls).toEqual([[60, 12]])
})

test("the lazy view refuses a second mounting while its renderer import is in flight", async () => {
  const view = createTerminalView(options)
  const root = document.createElement("section")
  const first = view.mount(root)
  await expect(view.mount(root)).rejects.toThrow("terminal already mounted")
  view.dispose()
  await first
  expect(root.children).toHaveLength(0)
})

// Issue 236: a native composer reads a pasted image asynchronously, so Conversation's words may
// follow only once the agent drew that image's own mark. The view is not mounted: a fake
// transport takes the input and the agent's output arrives through the view's output path.
function imageFixture(accepts = true) {
  const view = new XtermView(options)
  const sent: string[] = []
  const internal = view as unknown as {
    transport: { sendInput(text: string): boolean; destroy(): void }
    writeOutput(text: string): void
  }
  internal.transport = {
    sendInput: (text) => {
      if (accepts) sent.push(text)
      return accepts
    },
    destroy: () => {},
  }
  let settled: boolean | undefined
  const paste = (paths: string[]) => {
    settled = undefined
    void view.pasteImages(paths).then((ok) => (settled = ok))
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
  const output = async (text: string) => {
    internal.writeOutput(text)
    await tick()
  }
  return { view, sent, paste, output, tick, settled: () => settled }
}
const paste = (path: string) => `\x1b[200~ ${JSON.stringify(path)} \x1b[201~`

test("an image paste counts only once the agent draws a new mark, not a redraw, path or spinner", async () => {
  const f = imageFixture()
  f.paste(["/run/files/a.png", "/run/files/b.png"])
  expect(f.sent).toEqual([paste("/run/files/a.png")])
  await f.output("\x1b[2K⠋ Working… /run/files/a.png")
  expect(f.sent).toHaveLength(1)
  // Claude draws its mark with a cursor move where the space was.
  await f.output("\x1b[38;5;6m❯ [Image\x1b[1C#1]\x1b[39m")
  expect(f.sent).toEqual([paste("/run/files/a.png"), paste("/run/files/b.png")])
  // A redraw of the first image's mark while the second still loads is not the second image.
  await f.output("\x1b[14;3H[Image\x1b[1C#1]")
  expect(f.settled()).toBeUndefined()
  await f.output("\x1b[14;3H[Image\x1b[1C#1] [Image\x1b[1C#2]")
  expect(f.settled()).toBe(true)
  f.view.dispose()
})

test("a retry skips drawn images, and an earlier message's mark redrawn after Enter is no new image", async () => {
  const f = imageFixture()
  f.paste(["/run/files/a.png"])
  await f.output("\x1b[38;5;6;48;5;234m[Image #1]\x1b[39m")
  expect(f.settled()).toBe(true)
  // The words did not go: the retry skips the drawn image and pastes only the next one.
  f.paste(["/run/files/a.png", "/run/files/b.png"])
  expect(f.sent.at(-1)).toBe(paste("/run/files/b.png"))
  await f.output("[Image #1] [Image #2]")
  expect(f.settled()).toBe(true)
  expect(f.view.sendInput("\x1b[200~Compare\x1b[201~\r")).toBe(true)
  // A busy agent keeps redrawing the queued message with its marks while the next image loads.
  f.paste(["/run/files/c.png"])
  expect(f.sent.at(-1)).toBe(paste("/run/files/c.png"))
  await f.output("❯ [Image #1] [Image #2]Compare\n⠙ Working…")
  expect(f.settled()).toBeUndefined()
  await f.output("❯ [Image #1] [Image #2]Compare\n❯ [Image #3]")
  expect(f.settled()).toBe(true)
  f.view.dispose()
})

test("an image paste the window refuses, or a window closed while it waits, reports false", async () => {
  const refused = imageFixture(false)
  refused.paste(["/run/files/a.png"])
  await refused.tick()
  expect(refused.settled()).toBe(false)
  refused.view.dispose()
  const closing = imageFixture()
  closing.paste(["/run/files/a.png"])
  closing.view.dispose()
  await closing.tick()
  expect(closing.settled()).toBe(false)
  await closing.output("[Image #1]")
  expect(closing.sent).toHaveLength(1)
})
