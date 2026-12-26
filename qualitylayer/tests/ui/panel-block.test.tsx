import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { WireframeBlock } = await import("../../src/ui/reader/WireframeBlock.tsx")
const { fencedPage } = await import("../../src/ui/reader/fenced-page.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
const SOURCE = `name: run-host
lens: architecture
title: The run host

<div class="compare"><section class="panel" data-title="Today" data-role="today"><div class="node" data-id="server">Server</div><div class="node" data-id="retired">Old worker</div></section><section class="panel" data-title="After" data-role="after"><div class="node changed risk" data-id="server">Server</div><div class="node new" data-id="host">Agent host</div><div class="node removed" data-id="retired">Old worker</div></section></div>`

test("panels show all marks in words beside the shared drawing legend", () => {
  const view = rtl.render(<WireframeBlock kind="panel" source={SOURCE} theme="light" />)
  expect(view.getByTestId("diagram-legend").textContent).toBe("newchangedremovedRisk")
})

test("the risk mark says Risk with a triangle; its advice is a tooltip, not a sentence", () => {
  const view = rtl.render(<WireframeBlock kind="panel" source={SOURCE} theme="light" />)
  const risk = [...view.getByTestId("diagram-legend").querySelectorAll("span")].find(
    (span) => span.textContent === "Risk",
  )
  expect(risk?.getAttribute("title")).toBe("Read the passage it belongs to")
  expect(risk?.querySelector("svg")).not.toBeNull()
  expect(view.container.textContent).not.toContain("read the passage it belongs to")
})

test("a panel pin keeps both its region and stable component identity", () => {
  const pins: string[] = []
  const view = rtl.render(
    <WireframeBlock
      kind="panel"
      source={SOURCE}
      theme="dark"
      onPin={(pin) => pins.push(pin.target)}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Give feedback on this panel" }))
  const frame = view.getByTitle("The run host") as HTMLIFrameElement
  const post = (id: string) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: { type: "qualitylayer:pin", id, label: "Server" },
      }),
    )
  post("server")
  post("after/missing")
  post("after/server")
  expect(pins).toEqual(["el:run-host#after/server"])
})

test("a panel with unsafe source is inert and gives the refusal reason", () => {
  const unsafe = SOURCE.replace('class="node new"', 'class="node new" onclick="steal()"')
  const view = rtl.render(<WireframeBlock kind="panel" source={unsafe} theme="dark" />)
  expect(view.container.querySelector("iframe")).toBeNull()
  expect(view.container.textContent).toContain("attribute onclick is not allowed")
  expect(fencedPage("panel", unsafe, "dark")).toBeNull()
})
