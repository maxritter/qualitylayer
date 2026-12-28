// What the App says where a framed page shows nothing, and the ways on from there. The page itself is not
// drawn here: its watcher's messages stand in for it (tests/server/blank-page.test.ts draws real ones).

import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { PAGE_PAINT } from "../../src/core/artifact/page-paint.ts"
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

/** A browser's initial values, which the DOM here leaves empty. */
const INITIAL = {
  ...{ display: "block", opacity: "1", visibility: "visible", overflow: "visible" },
  ...{ transform: "none", filter: "none", perspective: "none", contain: "none" },
  ...{ position: "static", borderTopWidth: "0px" },
}

/** What the page's own look at itself says of one area as large as the window. */
function paintOf(area: Partial<CSSStyleDeclaration>, page = "") {
  const box = { width: 900, height: 600, right: 900, bottom: 600 } as DOMRect
  const measured = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box)
  const styled = spyOn(globalThis, "getComputedStyle").mockImplementation((element) => {
    const { backgroundColor, backgroundImage } = (element as HTMLElement).style
    return {
      ...INITIAL,
      backgroundColor: backgroundColor || "rgba(0, 0, 0, 0)",
      backgroundImage: backgroundImage || "none",
    } as CSSStyleDeclaration
  })
  document.body.innerHTML = "<div></div>"
  document.body.style.backgroundColor = page
  Object.assign((document.body.firstElementChild as HTMLElement).style, area)
  try {
    return new Function(`return ${PAGE_PAINT}()`)() as { shows: boolean; content: boolean }
  } finally {
    measured.mockRestore()
    styled.mockRestore()
    document.body.innerHTML = ""
    document.body.style.backgroundColor = ""
  }
}

test("a page drawn only with a gradient or a coloured area shows it, in the page's own colour nothing", () => {
  const shows = { shows: true, content: true }
  const blank = { shows: false, content: true }
  expect(paintOf({ backgroundImage: "linear-gradient(red, blue)" })).toEqual(shows)
  expect(paintOf({ backgroundColor: "rgb(0, 128, 128)" })).toEqual(shows)
  expect(paintOf({ backgroundColor: "rgb(255, 255, 255)" })).toEqual(blank)
  expect(paintOf({ backgroundColor: "rgb(17, 17, 17)" }, "rgb(17, 17, 17)")).toEqual(blank)
})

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

test("a frame starts from the page as it is now whenever it loads again, and only then", () => {
  const page = (words: string) => `<main>${words}</main>`
  const view = rtl.render(drawn({ html: page("first"), now: page("first") }))
  const holds = () => /<main>(.*?)<\/main>/.exec(frameOf(view).srcdoc)?.[1]
  const show = (html: string, now: string) =>
    view.rerender(drawn({ html: page(html), now: page(now) }))
  // What the person types is in the frame already.
  show("first", "mine")
  expect(holds()).toBe("first")
  say(view, { state: "blank", theme: "dark" })
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  expect(holds()).toBe("mine")
  // Another version is loaded, and the very first one again when it is put back.
  show("third", "third")
  expect(holds()).toBe("third")
  show("first", "first")
  expect(holds()).toBe("first")
  // It holds that very page, and the person typed in it: only a new frame shows it as it was.
  show("first", "typed")
  const before = frameOf(view)
  show("other", "first")
  expect(holds()).toBe("first")
  expect(frameOf(view)).not.toBe(before)
  view.unmount()
  const anew = rtl.render(drawn({ html: page("first"), now: page("mine") }))
  expect(frameOf(anew).srcdoc).toContain(page("mine"))
})

test("what a page says of itself while it is out of sight is not taken as trouble", () => {
  const told = mock((_trouble: unknown) => {})
  const at = (hidden: boolean) => <div hidden={hidden}>{drawn({ onTrouble: told })}</div>
  const view = rtl.render(at(true))
  say(view, { state: "blank", theme: "dark" })
  expect(told.mock.calls.every(([trouble]) => trouble === null)).toBe(true)
  view.rerender(at(false))
  say(view, { state: "blank", theme: "dark" })
  expect(told).toHaveBeenLastCalledWith({ theme: "dark" })
})
