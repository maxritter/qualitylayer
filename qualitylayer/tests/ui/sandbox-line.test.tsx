// The line between the App and the page in a sandboxed frame: the page hands over a port, and what the
// App says goes there alone. The same line in a real browser: tests/frontend/sandbox-line.spec.ts.

import { afterAll, afterEach, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import { StrictMode } from "react"
import {
  type ComponentRenderSpec,
  type ComponentSectionView,
  QL_COMPONENT_BRIDGE,
} from "../../src/factory-contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { openLine } from "../helpers/sandboxPage.ts"

const rtl = await mountDom()
const { FrameLine, hearFrame, PAGE_LINE } = await import("../../src/ui/sandbox-line.ts")
const { ArtifactPageFrame } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
const { ComponentFrame } = await import("../../src/ui/components-protocol/index.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

/** A page that opens: the message it sends, what it was told, and whether its line was ended. */
function page() {
  const told: unknown[] = []
  const port = {
    closed: false,
    postMessage: (message: unknown) => told.push(message),
    close() {
      port.closed = true
    },
  }
  const hello = { data: { type: "ql:line" }, ports: [port as unknown as MessagePort] }
  return { told, port, hello }
}

test("what is said before the page is there waits for it, in order, after the greeting", () => {
  const line = new FrameLine(() => [{ greeting: "dark" }])
  line.say({ n: 1 })
  line.update({ greeting: "said by the greeting itself" })
  line.say({ n: 2 })
  const { told, hello } = page()
  expect(line.take(hello)).toBe(true)
  line.say({ n: 3 })
  line.update({ greeting: "light" })
  expect(told).toEqual([{ greeting: "dark" }, { n: 1 }, { n: 2 }, { n: 3 }, { greeting: "light" }])
})

test("only a page's own hello opens the line", () => {
  const line = new FrameLine()
  const { told, port, hello } = page()
  for (const other of [
    { data: null, ports: hello.ports },
    { data: { type: "ql:artifact" }, ports: hello.ports },
    { data: { type: "ql:line" }, ports: [] },
  ])
    expect(line.take(other)).toBe(false)
  line.say({ n: 1 })
  expect(told).toEqual([])
  expect(port.closed).toBe(false)
})

test("a page that loads again is greeted as it stands now, and the one before it hears no more", () => {
  let theme = "light"
  const line = new FrameLine(() => [{ theme }])
  const before = page()
  line.take(before.hello)
  line.say({ n: 1 })
  theme = "dark"
  const after = page()
  line.take(after.hello)
  line.say({ n: 2 })
  expect(before.told).toEqual([{ theme: "light" }, { n: 1 }])
  expect(before.port.closed).toBe(true)
  expect(after.told).toEqual([{ theme: "dark" }, { n: 2 }])
  expect(after.port.closed).toBe(false)
})

test("only the frame's own page is heard, and only without an origin", () => {
  const page = {} as Window
  let frame: { contentWindow: Window | null } | null = { contentWindow: page }
  const heard: unknown[] = []
  const leave = hearFrame(
    () => frame as HTMLIFrameElement | null,
    ({ data }) => heard.push(data),
  )
  const say = (data: string, source: MessageEventSource | null, origin = "null") =>
    window.dispatchEvent(new MessageEvent("message", { data, source, origin }))
  say("its own page", page)
  say("another window", window)
  say("a page with an address", page, "https://example.com")
  frame = { contentWindow: null }
  say("a frame without a page", null)
  frame = null
  say("a frame that is gone", page)
  frame = { contentWindow: page }
  leave()
  say("after leaving", page)
  expect(heard).toEqual(["its own page"])
})

test("the page keeps what it is told until it has loaded, then hears it in its window as from its parent", async () => {
  const listeners = new Map<string, () => void>()
  const timers: { run: () => void; ms: number }[] = []
  const heard: { data: unknown; source: unknown }[] = []
  const posted: { message: unknown; target: unknown; ports: MessagePort[] }[] = []
  const parent = {
    postMessage: (message: unknown, target: unknown, ports: MessagePort[]) =>
      posted.push({ message, target, ports }),
  }
  runInNewContext(PAGE_LINE.replace(/^<script[^>]*>|<\/script>$/g, ""), {
    parent,
    MessageChannel,
    MessageEvent: class {
      constructor(
        readonly type: string,
        init: object,
      ) {
        Object.assign(this, init)
      }
    },
    addEventListener: (name: string, run: () => void) => listeners.set(name, run),
    setTimeout: (run: () => void, ms: number) => timers.push({ run, ms }),
    dispatchEvent: (event: { data: unknown; source: unknown }) => heard.push(event),
  })
  expect(posted).toHaveLength(1)
  const line = new FrameLine()
  line.say({ n: 1 })
  line.take({ data: posted[0]?.message, ports: posted[0]?.ports ?? [] })
  line.say({ n: 2 })
  await Bun.sleep(20)
  expect(heard).toEqual([])
  // A page that stopped its own load never says it loaded: the timer opens its ears as well.
  expect(timers.map(({ ms }) => ms)).toEqual([6_000])
  listeners.get("load")?.()
  timers[0]?.run()
  await rtl.waitFor(() => expect(heard).toHaveLength(2))
  expect(heard).toMatchObject([
    { type: "message", data: { n: 1 } },
    { type: "message", data: { n: 2 } },
  ])
  expect(heard[0]?.source).toBe(parent)
  posted[0]?.ports[0]?.close()
})

const frameProps = { title: "Page", width: 800, height: 600, scale: 1 }

test("a page is greeted with the mode as it is, hears each change once, and nothing after it is gone", () => {
  const tellRef: { current: ((data: Record<string, unknown>) => void) | null } = { current: null }
  const draw = (html: string, theme: "light" | "dark", armed = false) => (
    <StrictMode>
      <ArtifactPageFrame
        {...frameProps}
        html={html}
        theme={theme}
        armed={armed}
        onMark={() => {}}
        tellRef={tellRef}
      />
    </StrictMode>
  )
  const view = rtl.render(draw("<p>One</p>", "light"))
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  tellRef.current?.({ kind: "clear" })
  view.rerender(draw("<p>One</p>", "dark"))
  const first = openLine(frame)
  expect(first).toMatchObject([{ kind: "mode", theme: "dark", armed: false }, { kind: "clear" }])
  view.rerender(draw("<p>One</p>", "dark", true))
  expect(first).toHaveLength(3)
  expect(first[2]).toMatchObject({ kind: "mode", armed: true })
  // The frame's load itself says nothing: the page that opened is the one that was told.
  rtl.fireEvent.load(frame)
  expect(first).toHaveLength(3)

  view.rerender(draw("<p>Two</p>", "dark", true))
  const second = openLine(frame)
  tellRef.current?.({ kind: "add" })
  expect(first).toHaveLength(3)
  expect(second).toMatchObject([{ kind: "mode", theme: "dark", armed: true }, { kind: "add" }])
  view.unmount()
  expect(tellRef.current).toBeNull()
  expect(second).toHaveLength(2)
})

const render: Extract<ComponentRenderSpec, { tier: 2 }> = {
  tier: 2,
  fallback: [{ as: "text", from: "/headline" }],
  height: { initial: 240, max: 900 },
  intents: [],
  viewDigest: "sha256:abc123",
}
const section: ComponentSectionView = {
  component: "local/board",
  componentDigest: "sha256:def456",
  title: "Board",
  render,
  data: { headline: "One" },
  fallbackMarkdown: "One",
  readOnly: false,
}

test("a component's page gets its data over its line once it is ready, then each change", () => {
  const draw = (theme: "light" | "dark", approvalActive = false) => (
    <ComponentFrame
      section={section}
      render={render}
      html="<p>Board</p>"
      client=""
      theme={theme}
      approvalActive={approvalActive}
    />
  )
  const view = rtl.render(draw("light"))
  const open = () => {
    const frame = view.getByTestId("component-frame") as HTMLIFrameElement
    const mount = /__QL_MOUNT__="([^"]+)"/.exec(frame.srcdoc)?.[1]
    const ready = () =>
      rtl.act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { type: QL_COMPONENT_BRIDGE, mount, kind: "ready", protocol: 1 },
            origin: "null",
            source: frame.contentWindow,
          }),
        )
      })
    return { told: openLine(frame), ready }
  }
  const first = open()
  expect(first.told).toEqual([])
  first.ready()
  expect(first.told[0]).toMatchObject({ kind: "init", theme: "light", data: { headline: "One" } })
  view.rerender(draw("dark"))
  expect(first.told.at(-1)).toMatchObject({ kind: "update", theme: "dark" })
  // Behind an approval the frame gives way to the plain view; the one that comes back starts anew.
  view.rerender(draw("dark", true))
  const said = first.told.length
  view.rerender(draw("dark"))
  const second = open()
  second.ready()
  expect(first.told).toHaveLength(said)
  expect(second.told[0]).toMatchObject({ kind: "init", theme: "dark" })
})
