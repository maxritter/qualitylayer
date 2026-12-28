import { afterAll, afterEach, expect, test } from "bun:test"
import type { ComponentProps } from "react"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPage } = await import("../../src/ui/artifact/ArtifactPage.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const html = (width?: number) =>
  `<html><head>${width ? `<meta name="viewport" content="width=${width}">` : ""}</head><body><h1>Overview</h1></body></html>`
const props: ComponentProps<typeof ArtifactPage> = {
  title: "Library artifact",
  artifact: {
    file: "docs/artifacts/overview.html",
    name: "overview",
    scope: "project",
    title: "Overview",
    purpose: "The current overview",
    changed: null,
    updated: 1,
    revision: "current",
    sections: [],
    width: null,
    thumb: null,
    comments: 0,
  },
  html: html(900),
  back: { label: "Artifacts", onClick: () => {} },
  onOpenBrowser: () => {},
  fullScreen: false,
  onFullScreen: () => {},
}

test("a Library page uses its own declared width and keeps the default fallback", () => {
  const view = rtl.render(<ArtifactPage {...props} />)
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  expect(frame.style.width).toBe("900px")
  view.rerender(<ArtifactPage {...props} html={html(1100)} />)
  expect(frame.style.width).toBe("1100px")
  view.rerender(<ArtifactPage {...props} html={html()} />)
  expect(frame.style.width).toBe("1280px")
})

test("the explicit Phone choice survives source updates and Desktop restores the page width", async () => {
  const view = rtl.render(<ArtifactPage {...props} />)
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  // The choice stands in the bar's menu.
  const show = async (width: string) => {
    rtl.fireEvent.click(view.getByRole("button", { name: "More: this artifact" }))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: `Show it at ${width} width` }))
  }
  await show("phone")
  expect(frame.style.width).toBe("390px")
  view.rerender(<ArtifactPage {...props} html={html(1100)} />)
  expect(frame.style.width).toBe("390px")
  await show("desktop")
  expect(frame.style.width).toBe("1100px")
})

test("folder navigation uses each selected page's width and retains explicit zoom", async () => {
  const first = {
    file: "docs/artifacts/overview/index.html",
    page: "index.html",
    title: "Overview",
    thumb: null,
  }
  const second = {
    file: "docs/artifacts/overview/details.html",
    page: "details.html",
    title: "Details",
    thumb: null,
  }
  if (props.artifact === null) throw new Error("Missing artifact fixture")
  const artifact = { ...props.artifact, file: first.file, pages: [first, second] }
  const view = rtl.render(
    <ArtifactPage {...props} artifact={artifact} loadPage={async () => html(1100)} />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Zoom in" }))
  const before = view.getByTestId("artifact-page-frame").style.transform
  rtl.fireEvent.click(view.getByTestId("artifact-page-picker"))
  rtl.fireEvent.click(await view.findByRole("menuitemradio", { name: "Details" }))
  await rtl.waitFor(() =>
    expect(view.getByTestId("artifact-page-frame").style.width).toBe("1100px"),
  )
  expect(view.getByTestId("artifact-page-frame").style.transform).toBe(before)
  rtl.fireEvent.click(view.getByTestId("artifact-page-picker"))
  rtl.fireEvent.click(await view.findByRole("menuitemradio", { name: "Overview" }))
  await rtl.waitFor(() => expect(view.getByTestId("artifact-page-frame").style.width).toBe("900px"))
})
