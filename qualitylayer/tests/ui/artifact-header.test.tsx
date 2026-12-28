// An artifact's own bar: zoom and theme always stand in it, also while the page is edited; the switch to
// the variations comes with the first one; what is done now and then is behind ⋯; the agent is last.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ComponentProps } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
const { ThemeTool } = await import("../../src/ui/artifact/ArtifactBarTools.tsx")

afterEach(() => {
  rtl.cleanup()
  document.documentElement.classList.remove("dark")
})
afterAll(() => unmountDom(rtl))

const nothing = () => {}
const show = (more: Partial<ComponentProps<typeof ArtifactPage>> = {}) =>
  rtl.render(
    <ArtifactPage
      title="Export receipt"
      artifact={null}
      html="<p>x</p>"
      back={{ label: "Artifacts", onClick: nothing }}
      onOpenBrowser={nothing}
      fullScreen={false}
      onFullScreen={nothing}
      {...more}
    />,
  )

test("zoom is always there: smaller, larger, and one button between Fit and 100%", () => {
  const view = show()
  const zoom = view.getByTestId("artifact-zoom")
  expect(zoom.textContent).toBe("Fit")
  rtl.fireEvent.click(zoom)
  expect(zoom.textContent).toBe("100%")
  rtl.fireEvent.click(view.getByRole("button", { name: "Zoom in" }))
  expect(zoom.textContent).toBe("125%")
  rtl.fireEvent.click(view.getByRole("button", { name: "Zoom out" }))
  rtl.fireEvent.click(zoom)
  expect(zoom.textContent).toBe("Fit")
  rtl.fireEvent.keyDown(document.body, { key: "+" })
  expect(zoom.textContent).toBe("125%")
  rtl.fireEvent.keyDown(document.body, { key: "0" })
  expect(zoom.textContent).toBe("Fit")
})

test("one button turns the page's theme, and says when it is not the App's", () => {
  const view = show()
  const theme = view.getByTestId("artifact-theme")
  expect(theme.getAttribute("aria-label")).toBe("Light page. Switch to dark")
  expect(theme.hasAttribute("data-differs")).toBe(false)
  rtl.fireEvent.click(theme)
  expect(view.getByTestId("artifact-page-frame").getAttribute("data-theme")).toBe("dark")
  expect(theme.getAttribute("title")).toBe("Dark page. Switch to light. The App is light")
  expect(theme.hasAttribute("data-differs")).toBe(true)
  rtl.cleanup()
  const change = mock(nothing)
  const alone = rtl.render(<ThemeTool theme="dark" differs={false} onTheme={change} />)
  rtl.fireEvent.click(alone.getByRole("button", { name: "Dark page. Switch to light" }))
  expect(change).toHaveBeenCalledWith("light")
})

test("⋯ holds the rest; only what can be done here is in it", async () => {
  const onFullScreen = mock((_on: boolean) => {})
  const view = show({ onFullScreen, ownItems: <p>Rename…</p> })
  // Nothing can be varied or compared here, and there is no source to read.
  expect(view.queryByRole("radio", { name: /Variations/ })).toBeNull()
  const open = async () => {
    rtl.fireEvent.click(view.getByRole("button", { name: "More: this artifact" }))
    return view.findByRole("menu")
  }
  const menu = await open()
  const words = () =>
    rtl
      .within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent)
  expect(words()).toEqual(["Show it at phone width", "Full screen", "Open in browser"])
  expect(menu.textContent).toContain("Rename…")
  rtl.fireEvent.click(rtl.within(menu).getByRole("menuitem", { name: "Full screen" }))
  expect(onFullScreen).toHaveBeenCalledWith(true)
  await rtl.waitFor(() => expect(view.queryByRole("menu")).toBeNull())
  rtl.fireEvent.click(rtl.within(await open()).getByRole("menuitem", { name: /phone width/ }))
  await rtl.waitFor(() =>
    expect((view.getByTestId("artifact-page-frame") as HTMLElement).style.width).toBe("390px"),
  )
  expect(
    rtl.within(await open()).getByRole("menuitem", { name: "Show it at desktop width" }),
  ).toBeTruthy()
})

test("the agent is last in the row, by name and state; full screen shows only the way out", () => {
  const panel = { open: false, onToggle: mock(nothing), agent: null, name: "", state: "nobody" }
  const view = show({ panel: panel as never })
  const agent = view.getByRole("button", { name: "No agent yet. Show the agent and files" })
  expect(agent.textContent).toBe("No agent")
  rtl.fireEvent.click(agent)
  expect(panel.onToggle).toHaveBeenCalledTimes(1)
  rtl.cleanup()
  const full = show({ panel: panel as never, fullScreen: true })
  expect(full.queryByTestId("sidebar-button")).toBeNull()
  expect(full.getByRole("button", { name: "Leave full screen" })).toBeTruthy()
})
