// An artifact that is a folder, open in the viewer: the page picker, a link inside the artifact that switches the
// page, and Source and History on the file being shown.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Artifact } from "../../src/core/artifact/format.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactPage, artifactSectionTargets } = await import(
  "../../src/ui/artifact/ArtifactPage.tsx"
)
const { readBridge } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
const { StandaloneArtifactSidebar } = await import(
  "../../src/ui/artifacts/StandaloneArtifactSidebar.tsx"
)
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const folder: Artifact = {
  file: "artifacts/app/index.html",
  name: "app",
  scope: "task",
  title: "App",
  purpose: "Two pages",
  changed: null,
  updated: 5_000,
  sections: [],
  width: null,
  thumb: null,
  comments: 0,
  pages: [
    { file: "artifacts/app/index.html", page: "index.html", title: "Home", thumb: null },
    { file: "artifacts/app/settings.html", page: "settings.html", title: "Settings", thumb: null },
    { file: "artifacts/app/about.html", page: "about.html", title: "About", thumb: null },
  ],
}
const single: Artifact = { ...folder, file: "artifacts/solo.html", name: "solo", pages: undefined }

function props(overrides: Record<string, unknown> = {}) {
  return {
    title: "App",
    artifact: folder,
    html: "<html><body>the home page</body></html>",
    back: { label: "the Plan", onClick: () => {} },
    onOpenBrowser: () => {},
    fullScreen: false,
    onFullScreen: () => {},
    loadPage: async (file: string) => `<html><body>${file}</body></html>`,
    ...overrides,
  }
}

const frame = () => rtl.screen.getByTestId("artifact-page-frame") as HTMLIFrameElement
const srcdoc = () => frame().getAttribute("srcdoc") ?? ""
const picker = () => rtl.screen.getByTestId("artifact-page-picker")
/** The open page's title, off the picker's name (`Page: Settings, 2 of 3`). */
const selected = () => [
  picker()
    .getAttribute("aria-label")
    ?.replace(/^Page: (.*), \d+ of \d+$/, "$1"),
]
/** Opens the picker and picks the page at this place in the list, as a person does. */
async function pick(at: number) {
  rtl.fireEvent.click(picker())
  rtl.fireEvent.click((await rtl.screen.findAllByRole("menuitemradio"))[at] as HTMLElement)
  await rtl.waitFor(() => expect(rtl.screen.queryAllByRole("menuitemradio")).toHaveLength(0))
}

/** What the bridge in the frame says, delivered as the browser would. */
async function say(data: Record<string, unknown>) {
  await rtl.act(async () => {})
  rtl.act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        data: { type: "ql:artifact", ...data },
        source: frame().contentWindow,
      }),
    )
  })
}

test("the bridge's page message is read, and only a plain page name", () => {
  expect(readBridge({ type: "ql:artifact", kind: "page", page: "settings.html" })).toEqual({
    kind: "page",
    page: "settings.html",
  })
  for (const page of ["../x.html", "a/b.html", "x.js", ".x.html", "", 5, undefined])
    expect(readBridge({ type: "ql:artifact", kind: "page", page })).toBeNull()
})

test("section ids win over labels and missing or ambiguous labels never choose another target", () => {
  const layout = {
    width: 1280,
    height: 2000,
    parts: [
      { id: "billing", label: "Account", top: 600, left: 0, width: 1280, height: 100 },
      { id: "other", label: "billing", top: 900, left: 0, width: 1280, height: 100 },
      { id: "copy", label: "Account", top: 1200, left: 0, width: 1280, height: 100 },
    ],
  }
  expect(artifactSectionTargets(layout, "billing").map((part) => part.id)).toEqual(["billing"])
  expect(artifactSectionTargets(layout, "Account")).toHaveLength(2)
  expect(artifactSectionTargets(layout, "gone")).toEqual([])
})

test("Open in browser carries the selected page and visible section", async () => {
  const onOpenBrowser = mock(() => {})
  rtl.render(<ArtifactPage {...props({ onOpenBrowser })} />)
  await pick(1)
  await rtl.waitFor(() => expect(srcdoc()).toContain("settings.html"))
  await say({
    kind: "layout",
    size: { width: 1280, height: 2000 },
    sections: [{ id: "billing", label: "Billing", top: 600, left: 0, width: 1280, height: 300 }],
  })
  rtl.screen.getByTestId("artifact-canvas").scrollTop = 650
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More artifact tools" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Open in browser" }))
  expect(onOpenBrowser).toHaveBeenCalledWith({
    file: "artifacts/app/settings.html",
    section: "billing",
  })
})

test("an artifact with several pages shows its picker, the entry first and selected", () => {
  rtl.render(<ArtifactPage {...props()} />)
  expect(picker().getAttribute("aria-label")).toBe("Page: Home, 1 of 3")
  expect(selected()).toEqual(["Home"])
  expect(srcdoc()).toContain("the home page")
})

test("an explicit named page opens after folder metadata arrives", async () => {
  const view = rtl.render(
    <ArtifactPage
      {...props({ artifact: null, html: null, initialPage: "artifacts/app/settings.html" })}
    />,
  )
  view.rerender(<ArtifactPage {...props({ initialPage: "artifacts/app/settings.html" })} />)
  await rtl.waitFor(() => expect(selected()).toEqual(["Settings"]))
  expect(srcdoc()).toContain("artifacts/app/settings.html")
})

test("a new named-page URL in the same folder replaces the earlier page without a picker click", async () => {
  const view = rtl.render(
    <ArtifactPage {...props({ initialPage: "artifacts/app/settings.html" })} />,
  )
  await rtl.waitFor(() => expect(selected()).toEqual(["Settings"]))
  view.rerender(<ArtifactPage {...props({ initialPage: "artifacts/app/about.html" })} />)
  await rtl.waitFor(() => expect(selected()).toEqual(["About"]))
  expect(srcdoc()).toContain("artifacts/app/about.html")
})

test("the CLI-style onboarding URL keeps its named page and preview query without manual parent page picks", async () => {
  const prior = window.location.href
  const root = ".qualitylayer/artifacts/app-model/"
  const page = `${root}onboarding-tour.html`
  const model: Artifact = {
    ...folder,
    file: `${root}index.html`,
    pages: [
      { file: `${root}index.html`, page: "index.html", title: "App Model", thumb: null },
      { file: page, page: "onboarding-tour.html", title: "Current App onboarding", thumb: null },
    ],
  }
  window.history.replaceState(
    null,
    "",
    `/?in=browser#/artifact/pilot-shell-57d71f91645f/${encodeURIComponent(`${root}index.html`)}`,
  )
  const view = rtl.render(<ArtifactPage {...props({ artifact: model })} />)
  try {
    expect(selected()).toEqual(["App Model"])
    await rtl.act(async () => {
      window.location.hash = `#/artifact/pilot-shell-57d71f91645f/${encodeURIComponent(page)}?query=${encodeURIComponent("new-user=tour&stop=terminal")}`
      window.dispatchEvent(new Event("hashchange"))
    })
    view.rerender(<ArtifactPage {...props({ artifact: model, initialPage: page })} />)
    await rtl.waitFor(() => expect(selected()).toEqual(["Current App onboarding"]))
    await rtl.screen.findByTestId("artifact-page-frame")
    expect(srcdoc()).toContain(page)
    expect(srcdoc()).toContain('window.QL_PREVIEW_QUERY="new-user=tour&stop=terminal"')
    await pick(0)
    expect(selected()).toEqual(["App Model"])
    await rtl.act(async () => {
      window.location.hash = `#/artifact/pilot-shell-57d71f91645f/${encodeURIComponent(page)}?query=${encodeURIComponent("new-user=tour&stop=review")}`
      window.dispatchEvent(new Event("hashchange"))
    })
    await rtl.waitFor(() => expect(selected()).toEqual(["Current App onboarding"]))
    await rtl.screen.findByTestId("artifact-page-frame")
    expect(srcdoc()).toContain('window.QL_PREVIEW_QUERY="new-user=tour&stop=review"')
  } finally {
    view.unmount()
    window.history.replaceState(null, "", prior)
  }
})

test("a temporary metadata refresh preserves a manually picked page for the same requested target", async () => {
  const view = rtl.render(<ArtifactPage {...props()} />)
  await pick(1)
  await rtl.waitFor(() => expect(selected()).toEqual(["Settings"]))
  view.rerender(<ArtifactPage {...props({ artifact: null, html: null })} />)
  view.rerender(<ArtifactPage {...props({ artifact: { ...folder, updated: 6000 } })} />)
  await rtl.waitFor(() => expect(selected()).toEqual(["Settings"]))
})

test("expanding and restoring refit the width while keeping the frame and page", async () => {
  const toolbarHost = document.createElement("div")
  document.body.append(toolbarHost)
  const chosen = {
    toolbarHost,
    header: <nav aria-label="Where this artifact is">Library / App</nav>,
  }
  const view = rtl.render(<ArtifactPage {...props(chosen)} />)
  try {
    expect(toolbarHost.querySelector('[role="toolbar"]')).not.toBeNull()
    await pick(1)
    await rtl.waitFor(() => expect(srcdoc()).toContain("settings.html"))
    const frame = rtl.screen.getByTestId("artifact-page-frame")
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Zoom in" }))
    expect(rtl.screen.getByTestId("artifact-zoom").textContent).not.toBe("Fit")
    // F is the way in: the bar has no full-screen button, only the one that leaves.
    expect(rtl.screen.queryByRole("button", { name: "Full screen" })).toBeNull()
    rtl.fireEvent.keyDown(document.body, { key: "f" })
    view.rerender(<ArtifactPage {...props({ ...chosen, fullScreen: true })} />)
    expect(toolbarHost.querySelector('[role="toolbar"]')).toBeNull()
    expect(rtl.screen.getByTestId("artifact-page-frame")).toBe(frame)
    expect(selected()).toEqual(["Settings"])
    expect(rtl.screen.getByTestId("artifact-zoom").textContent).toBe("Fit")
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Leave full screen" }))
    view.rerender(<ArtifactPage {...props(chosen)} />)
    expect(toolbarHost.querySelector('[role="toolbar"]')).not.toBeNull()
    expect(rtl.screen.getByTestId("artifact-page-frame")).toBe(frame)
    expect(document.activeElement).toBe(
      rtl.screen.getByRole("button", { name: "More artifact tools" }),
    )
    expect(selected()).toEqual(["Settings"])
    expect(rtl.screen.getByTestId("artifact-zoom").textContent).toBe("Fit")
  } finally {
    view.unmount()
    toolbarHost.remove()
  }
})

test("a single page, or a viewer that cannot load pages, shows no picker", () => {
  rtl.render(<ArtifactPage {...props({ artifact: single })} />)
  expect(rtl.screen.queryByTestId("artifact-page-picker")).toBeNull()
  rtl.cleanup()
  rtl.render(<ArtifactPage {...props({ loadPage: undefined })} />)
  expect(rtl.screen.queryByTestId("artifact-page-picker")).toBeNull()
})

test("the desktop artifact rail has one header toggle while a sheet keeps its close action", () => {
  const onClose = mock(() => {})
  const side = { title: "App", open: true, sheet: false, onClose, focusKey: 0 }
  const view = rtl.render(
    <StandaloneArtifactSidebar {...side}>
      <p>Files</p>
    </StandaloneArtifactSidebar>,
  )
  expect(rtl.screen.queryByRole("button", { name: "Close the sidebar" })).toBeNull()
  view.rerender(
    <StandaloneArtifactSidebar {...side} sheet>
      <p>Files</p>
    </StandaloneArtifactSidebar>,
  )
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Close the sidebar" }))
  expect(onClose).toHaveBeenCalledTimes(1)
})

test("a picked page loads into the frame; the entry comes back without loading again", async () => {
  const loadPage = mock(async (file: string) => `<html><body>${file}</body></html>`)
  rtl.render(<ArtifactPage {...props({ loadPage })} />)
  await pick(1)
  await rtl.waitFor(() => expect(srcdoc()).toContain("artifacts/app/settings.html"))
  expect(loadPage).toHaveBeenCalledTimes(1)
  expect(loadPage).toHaveBeenCalledWith("artifacts/app/settings.html")
  expect(selected()).toEqual(["Settings"])
  await pick(0)
  expect(srcdoc()).toContain("the home page")
  expect(loadPage).toHaveBeenCalledTimes(1)
})

test("a link inside the artifact switches the page; an unknown page changes nothing", async () => {
  rtl.render(<ArtifactPage {...props()} />)
  await say({ kind: "page", page: "about.html" })
  await rtl.waitFor(() => expect(srcdoc()).toContain("artifacts/app/about.html"))
  expect(selected()).toEqual(["About"])
  await say({ kind: "page", page: "missing.html" })
  expect(selected()).toEqual(["About"])
  await say({ kind: "page", page: "index.html" })
  expect(selected()).toEqual(["Home"])
  expect(srcdoc()).toContain("the home page")
})

test("a page that fails to load says so, and the next page recovers", async () => {
  const loadPage = async (file: string) => {
    if (file.endsWith("settings.html")) throw new Error("settings.html does not pack")
    return `<html><body>${file}</body></html>`
  }
  rtl.render(<ArtifactPage {...props({ loadPage })} />)
  await pick(1)
  expect(await rtl.screen.findByText("settings.html does not pack")).toBeTruthy()
  await pick(2)
  await rtl.waitFor(() => expect(srcdoc()).toContain("artifacts/app/about.html"))
  expect(rtl.screen.queryByText("settings.html does not pack")).toBeNull()
})

test("the picker lists every page in order with the open one checked, and follows a switch", async () => {
  rtl.render(<ArtifactPage {...props()} />)
  rtl.fireEvent.click(picker())
  const rows = async () => rtl.screen.findAllByRole("menuitemradio")
  expect((await rows()).map((row) => row.getAttribute("aria-checked"))).toEqual([
    "true",
    "false",
    "false",
  ])
  rtl.fireEvent.click((await rows())[2] as HTMLElement)
  await rtl.waitFor(() => expect(selected()).toEqual(["About"]))
  expect(picker().textContent).toContain("3/3")
  await rtl.waitFor(() => expect(rtl.screen.queryAllByRole("menuitemradio")).toHaveLength(0))
  rtl.fireEvent.click(picker())
  expect((await rows()).map((row) => row.getAttribute("aria-checked"))).toEqual([
    "false",
    "false",
    "true",
  ])
})

test("another artifact starts on its entry page", async () => {
  const view = rtl.render(<ArtifactPage {...props()} />)
  await pick(1)
  await rtl.waitFor(() => expect(selected()).toEqual(["Settings"]))
  view.rerender(
    <ArtifactPage {...props({ artifact: { ...folder, file: "artifacts/other/index.html" } })} />,
  )
  await rtl.waitFor(() => expect(selected()).toEqual(["Home"]))
})

test("Source and history work on the page being shown, a revision per file path", async () => {
  const artifactSource = mock(async (_where: unknown, file: string) => ({
    file,
    html: `<html><head><title>${file}</title></head></html>`,
    revision: "0".repeat(64),
    meta: { title: file, purpose: "", changed: null, sections: [], width: null },
  }))
  const artifactHistory = mock(async (_where: unknown, _file: string) => [])
  const manager = {
    api: { artifactSource, artifactHistory, artifactMutate: async () => ({}) } as never,
    where: { scope: "task" as const, id: "t" },
    file: "artifacts/app/index.html",
    readOnly: false,
    onChanged: () => {},
  }
  rtl.render(<ArtifactPage {...props({ manager })} />)
  await pick(1)
  await rtl.waitFor(() => expect(srcdoc()).toContain("settings.html"))
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More artifact tools" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Source and history" }))
  await rtl.waitFor(() => expect(artifactSource).toHaveBeenCalled())
  expect(artifactSource.mock.calls.at(-1)?.[1]).toBe("artifacts/app/settings.html")
  expect(artifactHistory.mock.calls.at(-1)?.[1]).toBe("artifacts/app/settings.html")
})

test("deleting the folder entry names the page and leaves its route", async () => {
  const onChanged = mock()
  const file = folder.file
  const api = {
    artifactSource: async () => ({
      file,
      html: "<p>First</p>",
      revision: "1".repeat(64),
      meta: folder,
    }),
    artifactHistory: async () => [],
    artifactMutate: async () => ({ file, revision: "0", deleted: true }),
  }
  const manager = { api, where: { scope: "task", id: "t" }, file, readOnly: false, onChanged }
  const view = rtl.render(<ArtifactPage {...props({ manager })} />)
  rtl.fireEvent.click(view.getByRole("button", { name: "More artifact tools" }))
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Source and history" }))
  rtl.fireEvent.click(await view.findByText("Delete…"))
  expect(view.getByRole("group", { name: "Delete this page" }).textContent).toContain("index.html")
  rtl.fireEvent.click(view.getByText("Delete"))
  await rtl.waitFor(() => expect(onChanged).toHaveBeenCalledWith(file, true))
})
