import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
test("artifact theme and viewport controls reach its sandbox", async () => {
  rtl.render(
    <ArtifactPage
      title="Settings"
      artifact={null}
      html="<p>Settings</p>"
      back={{ label: "the Plan", onClick: () => {} }}
      onOpenBrowser={() => {}}
      fullScreen={false}
      onFullScreen={() => {}}
    />,
  )
  // The phone's width is in the bar's menu, the theme is one button of the bar.
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More: this artifact" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Show it at phone width" }))
  expect(rtl.screen.getByTestId("artifact-page-frame").style.width).toBe("390px")
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Light page. Switch to dark" }))
  expect(rtl.screen.getByTestId("artifact-page-frame").dataset.theme).toBe("dark")
  expect(rtl.screen.getByTestId("artifact-page-frame").getAttribute("sandbox")).toBe(
    "allow-scripts",
  )
})
