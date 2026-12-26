import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { toBlocks } = await import("../../src/ui/reader/DocReader.tsx")

const { FencedFrame } = await import("../../src/ui/reader/FencedFrame.tsx")
const { WireframeBlock } = await import("../../src/ui/reader/WireframeBlock.tsx")
const { fencedPage } = await import("../../src/ui/reader/fenced-page.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
const SOURCE =
  'name: settings\nsurface: desktop\ntitle: Workflow settings\n\n<div class="screen"><button id="save">Save</button></div>'
test("the document reader recognises a bounded wireframe with a stable identity", () => {
  const blocks = toBlocks(`\`\`\`wireframe\n${SOURCE}\n\`\`\``)
  expect(blocks[0]?.kind).toBe("wireframe")
  expect(blocks[0]?.text).toBe("wireframe settings")
})

test("only a checked identity from the frame's own window can pin while Comment is on", () => {
  const pins: string[] = []
  const props = {
    html: '<div id="save">Save</div>',
    title: "test frame",
    width: 840,
    height: 280,
    ids: new Set(["save"]),
    onPin: (id: string) => pins.push(id),
  }
  const view = rtl.render(<FencedFrame {...props} comment />)
  const frame = view.getByTitle("test frame") as HTMLIFrameElement
  const post = (id: unknown, source: MessageEventSource | null = frame.contentWindow) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        source,
        data: { type: "qualitylayer:pin", id, label: "Save" },
      }),
    )
  post("save", window)
  post("Bad")
  post("missing")
  post({ bad: true })
  expect(pins).toEqual([])
  post("save")
  expect(pins).toEqual(["save"])
  view.rerender(<FencedFrame {...props} comment={false} />)
  post("save")
  expect(pins).toEqual(["save"])
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
  expect(frame.srcdoc).toContain("default-src 'none'")
})

test("unsafe source stays code with its reason and never mounts a frame", () => {
  const unsafe = SOURCE.replace('id="save"', 'onclick="steal()"')
  const view = rtl.render(<WireframeBlock source={unsafe} theme="dark" />)
  expect(view.container.querySelector("iframe")).toBeNull()
  expect(view.container.textContent).toContain("attribute onclick is not allowed")
  expect(fencedPage("wireframe", unsafe, "dark")).toBeNull()
  expect(fencedPage("wireframe", SOURCE, "dark")).toContain("--paper:#0a0a0a")
})

test("a page says its own height, within bounds, and is never asked for it", () => {
  const props = {
    html: '<div class="screen">Frame content</div>',
    title: "height",
    width: 840,
    height: 280,
    ids: new Set<string>(),
  }
  const heights: number[] = []
  const view = rtl.render(<FencedFrame {...props} />)
  view.rerender(<FencedFrame {...props} onHeight={(height) => heights.push(height)} />)
  const child = (view.getByTitle("height") as HTMLIFrameElement).contentWindow
  if (!child) throw new Error("Expected a real frame window")
  const report = (
    height: unknown,
    { source = child, origin = "null" }: { source?: MessageEventSource; origin?: string } = {},
  ) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        source,
        data: { type: "qualitylayer:height", height },
      }),
    )
  report(900, { source: window })
  report(900, { origin: "https://example.com" })
  report(Number.NaN)
  report(Number.POSITIVE_INFINITY)
  report("326")
  expect(heights).toEqual([])
  report(512.4)
  report(1)
  report(9999)
  expect(heights).toEqual([512, 120, 2400])
  // Once at its end and again when it has loaded, so a measurement made too early is made good.
  expect(fencedPage("wireframe", SOURCE, "dark")).toContain("addEventListener('load',report)")
})
