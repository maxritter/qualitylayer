// What the App says where a framed page shows nothing, and the ways on from there. The page itself is not
// drawn here: its watcher's messages stand in for it (tests/server/blank-page.test.ts draws real ones).

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ArtifactMark } from "../../src/ui/artifact/ArtifactPageFrame.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPageFrame } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
const { readPaint } = await import("../../src/ui/artifact/page-watch.ts")
const { takeDraft } = await import("../../src/ui/quick-ask/store.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const frameOf = (view: ReturnType<typeof rtl.render>) =>
  view.getByTestId("artifact-page-frame") as HTMLIFrameElement

function say(view: ReturnType<typeof rtl.render>, data: object) {
  const event = new MessageEvent("message", { origin: "null", data: { type: "ql:paint", ...data } })
  Object.defineProperty(event, "source", { value: frameOf(view).contentWindow })
  rtl.act(() => void window.dispatchEvent(event))
}

type Extra = Partial<Parameters<typeof ArtifactPageFrame>[0]>
const drawn = (extra: Extra = {}) => (
  <ArtifactPageFrame
    html="<main>Ferry</main>"
    title="Ferry"
    width={900}
    height={600}
    scale={0.5}
    theme="dark"
    blank="card"
    {...extra}
  />
)

test("a page that shows in the other theme is offered there, and the notice leaves once it shows", () => {
  const view = rtl.render(drawn())
  say(view, { state: "blank", theme: "dark", other: "light" })
  expect(view.getByRole("alert").textContent).toContain("This page shows nothing in Dark")
  rtl.fireEvent.click(view.getByRole("button", { name: "Show it in Light" }))
  expect(frameOf(view).dataset.theme).toBe("light")
  say(view, { state: "drawn" })
  expect(view.queryByTestId("blank-page")).toBeNull()
  // The App's next theme is the page's again.
  view.rerender(drawn({ theme: "light" }))
  view.rerender(drawn({ theme: "dark" }))
  expect(frameOf(view).dataset.theme).toBe("dark")
})

test("the viewer's own switch changes the theme where there is one", () => {
  const onTheme = mock()
  const view = rtl.render(drawn({ onTheme }))
  say(view, { state: "blank", theme: "dark", other: "light" })
  rtl.fireEvent.click(view.getByRole("button", { name: "Show it in Light" }))
  expect(onTheme).toHaveBeenCalledWith("light")
})

test("a page that shows nowhere can be loaded again or handed to its agent, with the cause", () => {
  const asked = mock((_mark: ArtifactMark) => {})
  const view = rtl.render(drawn({ onAsk: asked }))
  say(view, {
    state: "blank",
    theme: "dark",
    error: "x is not defined",
    cause: "<body> has opacity: 0",
  })
  expect(view.getByRole("alert").textContent).toContain("Its script failed: x is not defined")
  rtl.fireEvent.click(view.getByRole("button", { name: "Ask the agent to fix it" }))
  expect(asked.mock.calls[0]?.[0].quote).toBe("This page shows nothing")
  expect(takeDraft()?.text).toContain("Cause: <body> has opacity: 0")
  const before = frameOf(view)
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  expect(frameOf(view)).not.toBe(before)
  expect(view.queryByTestId("blank-page")).toBeNull()
})

test("a small picture of the page carries only the words, and a caller can say it itself", () => {
  const onTrouble = mock()
  const view = rtl.render(drawn({ blank: "line" }))
  say(view, { state: "blank" })
  expect(view.getByRole("status").textContent).toBe("This page shows nothing")
  expect(view.queryByRole("button")).toBeNull()
  view.rerender(drawn({ blank: "none", onTrouble }))
  say(view, { state: "blank", theme: "dark" })
  expect(view.queryByTestId("blank-page")).toBeNull()
  expect(onTrouble).toHaveBeenLastCalledWith({ theme: "dark" })
})

test("only the frame's own watcher is heard, and what it says is bounded", () => {
  const view = rtl.render(drawn())
  rtl.act(
    () =>
      void window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          data: { type: "ql:paint", state: "blank" },
          source: window,
        }),
      ),
  )
  expect(view.queryByTestId("blank-page")).toBeNull()
  expect(readPaint({ type: "ql:artifact", kind: "layout" })).toBeUndefined()
  expect(readPaint({ type: "ql:paint", state: "unseen" })).toBeNull()
  expect(
    readPaint({ type: "ql:paint", state: "blank", theme: "blue", error: "x".repeat(900) }),
  ).toEqual({ error: "x".repeat(300) })
})
