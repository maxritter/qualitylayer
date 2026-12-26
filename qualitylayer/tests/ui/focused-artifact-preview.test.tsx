import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"

const rtl = await mountDom()
const { ArtifactHostProvider, ArtifactPreview, fitToInk } = await import(
  "../../src/ui/artifact/ArtifactPreview.tsx"
)
const { useTaskArtifacts } = await import("../../src/ui/artifact/TaskArtifact.tsx")
const { toBlocks } = await import("../../src/ui/reader/DocReader.tsx")
const { readBridge } = await import("../../src/ui/artifact/ArtifactPageFrame.tsx")
const { previewCache } = await import("../../src/ui/artifact/preview-cache.ts")
// happy-dom lays nothing out: the Plan's column is 680 px wide, as the embed's design draws it.
const COLUMN = 680
Object.defineProperty(HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains("dg-prv-view") ? COLUMN : 0
  },
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth")
  unmountDom(rtl)
})

const file = ".qualitylayer/artifacts/app-model/settings.html"

test("a different preview file at the same version is read and a missing page withholds the old frame", async () => {
  const gone = ".qualitylayer/artifacts/app-model/gone.html"
  const load = mock(async (page: string) => {
    if (page === gone) throw new Error("The requested page is not in this share")
    return "<title>Settings</title>"
  })
  const tree = (path: string) => (
    <ArtifactHostProvider
      value={{ artifacts: [], load, open: mock(), version: 1, identity: "same-owner" }}
    >
      <ArtifactPreview path={path} />
    </ArtifactHostProvider>
  )
  const view = rtl.render(tree(file))
  await view.findByTestId("artifact-page-frame")
  view.rerender(tree(gone))
  await view.findByText(/The requested page is not in this share/)
  expect(load).toHaveBeenCalledTimes(2)
  expect(load).toHaveBeenLastCalledWith(gone)
  expect(view.queryByTestId("artifact-page-frame")).toBeNull()
})

test("a different owner at the same file and version must read its own page", async () => {
  const load = mock(async () => "<title>Owner A</title>")
  const denied = mock(async () => {
    throw new Error("Owner B cannot read this page")
  })
  const tree = (identity: string, read: (page: string) => Promise<string>) => (
    <ArtifactHostProvider value={{ artifacts: [], load: read, open: mock(), version: 1, identity }}>
      <ArtifactPreview path={file} />
    </ArtifactHostProvider>
  )
  const view = rtl.render(tree("owner-a", load))
  await view.findByTestId("artifact-page-frame")
  view.rerender(tree("owner-b", denied))
  await view.findByText(/Owner B cannot read this page/)
  expect(denied).toHaveBeenCalledTimes(1)
  expect(view.queryByTestId("artifact-page-frame")).toBeNull()
  expect(view.container.textContent).not.toContain("Owner A")
})

test("standalone read scopes withhold old content while pending and bind identical replacement HTML", async () => {
  const old = mock(async () => "<title>Shared page</title>")
  const pending = Promise.withResolvers<string>()
  const next = mock(async () => pending.promise)
  const tree = (read: (name: string) => Promise<string>) => (
    <ArtifactPreview path={file} load={read} loadScope={read} />
  )
  const view = rtl.render(tree(old))
  await view.findByTestId("artifact-page-frame")
  expect(view.container.textContent).toContain("Shared page")
  view.rerender(tree(old))
  await rtl.act(async () => {})
  expect(old).toHaveBeenCalledTimes(1)
  view.rerender(tree(next))
  expect(view.queryByTestId("artifact-page-frame")).toBeNull()
  expect(view.container.textContent).not.toContain("Shared page")
  await rtl.act(async () => pending.resolve("<title>Shared page</title>"))
  await view.findByTestId("artifact-page-frame")
  expect(next).toHaveBeenCalledTimes(1)
  const changed = mock(async () => "<title>Updated shared page</title>")
  view.rerender(tree(changed))
  await view.findByText("Updated shared page")
  expect(changed).toHaveBeenCalledTimes(1)
})

test("host-owned reads ignore a changed standalone scope token", async () => {
  const load = mock(async () => "<title>Hosted page</title>")
  const tree = (scope: (file: string) => Promise<string>) => (
    <ArtifactHostProvider
      value={{ artifacts: [], load, open: mock(), version: 1, identity: "hosted" }}
    >
      <ArtifactPreview path={file} loadScope={scope} />
    </ArtifactHostProvider>
  )
  const view = rtl.render(tree(async () => "unused"))
  await view.findByTestId("artifact-page-frame")
  view.rerender(tree(async () => "different-unused"))
  await rtl.act(async () => {})
  expect(load).toHaveBeenCalledTimes(1)
})

test("a new standalone scope discards an old focused section label while its read is pending", async () => {
  const old = async () => "<title>Previous</title>"
  const pending = Promise.withResolvers<string>()
  const next = async () => pending.promise
  const tree = (read: (name: string) => Promise<string>) => (
    <ArtifactPreview path={`${file}#workflow-planning`} load={read} loadScope={read} />
  )
  const view = rtl.render(tree(old))
  report((await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement, [part])
  expect(view.container.textContent).toContain("Planning settings")
  view.rerender(tree(next))
  expect(view.container.textContent).not.toContain("Planning settings")
  await rtl.act(async () => pending.resolve("<title>Current</title>"))
})

test("late metadata establishes the revision so a subsequent dependency edit refreshes the preview", async () => {
  const load = mock(async () => "<title>Preview</title>")
  const artifact = {
    file,
    title: "Preview",
    updated: 10,
    revision: "first",
    comments: 0,
  } as import("../../src/core/artifact/format.ts").Artifact
  const tree = (artifacts: (typeof artifact)[]) => (
    <ArtifactHostProvider
      value={{ artifacts, load, open: mock(), version: 1, identity: "same-project" }}
    >
      <ArtifactPreview path={file} />
    </ArtifactHostProvider>
  )
  const view = rtl.render(tree([]))
  await view.findByTestId("artifact-page-frame")
  expect(load).toHaveBeenCalledTimes(1)
  view.rerender(tree([artifact]))
  await rtl.act(async () => {})
  expect(load).toHaveBeenCalledTimes(1)
  view.rerender(tree([{ ...artifact, revision: "dependency-edit" }]))
  await rtl.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
})
type Part = {
  id: string
  label: string
  top: number
  left: number
  width: number
  height: number
  focus?: { top: number; left: number; width: number; height: number }
  ink?: { left: number; width: number }
}
const part: Part = {
  id: "workflow-planning",
  label: "Planning settings",
  top: 1200,
  left: 400,
  width: 600,
  height: 320,
}
function report(frame: HTMLIFrameElement, parts: Part[]) {
  rtl.act(() =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: {
          type: "ql:artifact",
          kind: "layout",
          size: { width: 1440, height: 2400 },
          sections: parts,
        },
      }),
    ),
  )
}

test("a section that fits shows whole and opens in a card, which carries Open full size", async () => {
  const open = mock((_file: string, _section?: string) => {})
  const load = mock(async (_file: string) => "<title>App Model</title><p>Registered source</p>")
  const view = rtl.render(
    <ArtifactHostProvider value={{ artifacts: [], load, open }}>
      <ArtifactPreview path={`${file}#workflow-planning`} />
    </ArtifactHostProvider>,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  report(frame, [part])
  expect(view.getByTestId("artifact-preview").textContent).toContain("Planning settings")
  expect(frame.parentElement?.style.left).toBe("-400px")
  expect(frame.parentElement?.style.top).toBe("-1200px")
  expect(frame.style.transform).toBe("scale(1)")
  expect(view.container.querySelector<HTMLElement>(".shot")?.style.height).toBe("320px")
  // One control inline: Open in card, with its icon. The picture opens the card too. No full size inline.
  const card = view.getByRole("button", { name: "Open in card" })
  expect(card.querySelector("svg")).not.toBeNull()
  expect(card.textContent).toBe("Open in card")
  expect(view.queryByRole("button", { name: "Open full size" })).toBeNull()
  expect(view.getByRole("button", { name: "Enlarge Planning settings" })).toBeTruthy()
  expect(view.getByTestId("artifact-page-frame")).toBe(frame)
  rtl.fireEvent.click(card)
  const overlay = await view.findByTestId("artifact-preview-overlay")
  expect(open).not.toHaveBeenCalled()
  const full = rtl.within(overlay).getByRole("button", { name: "Open full size" })
  expect(full.querySelector("svg")).not.toBeNull()
  rtl.fireEvent.click(full)
  expect(load).toHaveBeenCalledWith(file)
  expect(open).toHaveBeenCalledWith(file, "workflow-planning")
  await rtl.waitFor(() => expect(view.queryByTestId("artifact-preview-overlay")).toBeNull())
})

test("a section wider than its column scales to fit both, never below 0.6", async () => {
  const view = rtl.render(
    <ArtifactPreview
      path={`${file}#workflow-planning`}
      load={async () => "<title>App Model</title>"}
    />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  // 1000 x 400 in 680 px of column and a 320 px cap: 0.68 shows the whole section.
  report(frame, [{ ...part, width: 1000, height: 400 }])
  expect(frame.style.transform).toBe("scale(0.68)")
  expect(view.getByTestId("artifact-preview").getAttribute("data-mode")).toBe("whole")
  expect(view.container.querySelector<HTMLElement>(".shot")?.style.height).toBe("272px")
  expect(view.queryByText("Focus area")).toBeNull()
})

test("a section that would need less than 0.6 shows its marked focus area at 0.6 or more", async () => {
  const view = rtl.render(
    <ArtifactPreview
      path={`${file}#workflow-planning`}
      load={async () => "<title>App Model</title>"}
    />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  // 1400 x 900 would be 0.36 here; the split button and its open menu are 350 x 228 and fit at 1.
  report(frame, [
    {
      ...part,
      width: 1400,
      height: 900,
      focus: { top: 1260, left: 900, width: 350, height: 228 },
    },
  ])
  const scale = Number(/scale\(([\d.]+)\)/.exec(frame.style.transform)?.[1])
  expect(scale).toBeGreaterThanOrEqual(0.6)
  expect(view.getByTestId("artifact-preview").getAttribute("data-mode")).toBe("focus")
  expect(frame.parentElement?.style.left).toBe("-900px")
  expect(frame.parentElement?.style.top).toBe("-1260px")
  // The picture is the focus area plus its padding and its cue, not the 900 px of the section.
  expect(view.container.querySelector<HTMLElement>(".shot")?.style.height).toBe("276px")
  expect(view.getByText("Focus area")).toBeTruthy()
})

test("a section needing less than 0.6 and marking no focus shows its top, scaled to the card so nothing is cut at the side", async () => {
  const view = rtl.render(
    <ArtifactPreview
      path={`${file}#workflow-planning`}
      load={async () => "<title>App Model</title>"}
    />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  report(frame, [{ ...part, width: 1400, height: 900 }])
  // The 680-wide column holds 1400 at 680/1400, below the floor: the whole width fits, not its left part.
  const scale = COLUMN / 1400
  expect(frame.style.transform).toBe(`scale(${scale})`)
  expect(view.getByTestId("artifact-preview").getAttribute("data-mode")).toBe("top")
  expect(Number.parseFloat(frame.parentElement?.style.top ?? "")).toBeCloseTo(-1200 * scale, 3)
  expect(view.container.querySelector<HTMLElement>(".shot")?.style.height).toBe("320px")
  expect(view.getByTestId("artifact-preview-viewport").getAttribute("data-scrolls")).toBeNull()
})

test("missing and ambiguous focused anchors explicitly withhold the whole-page fallback", async () => {
  const view = rtl.render(
    <ArtifactPreview
      path={`${file}#workflow-planning`}
      load={async () => "<title>App Model</title>"}
    />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  report(frame, [])
  expect(view.getByRole("status").textContent).toContain("unavailable on this page")
  expect(frame.parentElement?.parentElement?.style.visibility).toBe("hidden")
  expect(
    (view.getByRole("button", { name: "Enlarge App Model" }) as HTMLButtonElement).disabled,
  ).toBe(true)
  expect((view.getByRole("button", { name: "Open in card" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  report(frame, [part, { ...part, top: 1800 }])
  expect(view.getByRole("status").textContent).toContain("More than one section")
  expect(frame.parentElement?.parentElement?.style.visibility).toBe("hidden")
  expect(
    (view.getByRole("button", { name: "Enlarge App Model" }) as HTMLButtonElement).disabled,
  ).toBe(true)
  expect(view.queryByRole("button", { name: "Open full size" })).toBeNull()
})

test("a failed authorized refresh withholds retained HTML from the card and closes its overlay", async () => {
  let denied = false
  const load = mock(async () => {
    if (denied) throw new Error("Access changed")
    return "<title>Private fixture</title><p>Previously readable fixture</p>"
  })
  const render = (version: number) => (
    <ArtifactHostProvider
      value={{ artifacts: [], load, open: mock(), identity: "fixture-owner", version }}
    >
      <ArtifactPreview path={`${file}#workflow-planning`} />
    </ArtifactHostProvider>
  )
  const view = rtl.render(render(0))
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  report(frame, [part])
  rtl.fireEvent.click(view.getByRole("button", { name: "Enlarge Planning settings" }))
  await view.findByTestId("artifact-preview-overlay")
  denied = true
  view.rerender(render(1))
  await view.findByText(/Preview unavailable/)
  expect(load).toHaveBeenCalledTimes(2)
  // The refused page has no picture left to enlarge.
  expect(view.queryByRole("button", { name: "Enlarge Planning settings" })).toBeNull()
  expect(view.queryByTestId("artifact-preview-overlay")).toBeNull()
  expect(view.queryByTestId("artifact-page-frame")).toBeNull()
})

test("a remount at the same version asks again, and a read now denied withholds the retained page", async () => {
  let denied = false
  const cache = previewCache({}, "fixture-owner")
  const fetch = mock(async () => {
    if (denied) throw new Error("Access changed")
    return "<title>Private fixture</title><p>Previously readable fixture</p>"
  })
  const tree = (
    <ArtifactHostProvider
      value={{
        artifacts: [],
        load: (page) => cache.load(page, fetch),
        open: mock(),
        identity: "fixture-owner",
        version: 3,
        cache,
      }}
    >
      <ArtifactPreview path={`${file}#workflow-planning`} />
    </ArtifactHostProvider>
  )
  const first = rtl.render(tree)
  report((await first.findByTestId("artifact-page-frame")) as HTMLIFrameElement, [part])
  expect(cache.read(file)?.text).toContain("Previously readable")
  first.unmount()
  // Back from full size at the same version, with the person's access gone meanwhile.
  denied = true
  const again = rtl.render(tree)
  await again.findByText(/Preview unavailable/)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(again.queryByTestId("artifact-page-frame")).toBeNull()
  expect(again.queryByRole("button", { name: "Enlarge Planning settings" })).toBeNull()
  expect(again.queryByTestId("artifact-preview-overlay")).toBeNull()
  expect(cache.read(file)).toBeUndefined()
})

test("a page that cannot be read says so, and Open in card goes on to the artifact itself", async () => {
  const open = mock((_file: string, _section?: string) => {})
  const load = mock(async (_file: string): Promise<string> => {
    throw new Error("Not found")
  })
  const view = rtl.render(
    <ArtifactHostProvider value={{ artifacts: [], load, open, identity: "reader" }}>
      <ArtifactPreview path={`${file}#workflow-planning`} />
    </ArtifactHostProvider>,
  )
  const note = await view.findByText(/Preview unavailable/)
  expect(note.textContent).toContain("Open in card")
  expect(view.queryByTestId("artifact-page-frame")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open in card" }))
  expect(view.queryByTestId("artifact-preview-overlay")).toBeNull()
  expect(open).toHaveBeenCalledWith(file, "workflow-planning")
})

test("closing a card returns focus to the picture or the button that opened it", async () => {
  const view = rtl.render(
    <ArtifactPreview
      path={`${file}#workflow-planning`}
      load={async () => "<title>Fixture</title>"}
    />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  report(frame, [part])
  const triggers = [
    view.getByRole("button", { name: "Enlarge Planning settings" }),
    view.getByRole("button", { name: "Open in card" }),
  ]
  for (const trigger of triggers) {
    trigger.focus()
    rtl.fireEvent.click(trigger)
    await view.findByTestId("artifact-preview-overlay")
    rtl.fireEvent.click(view.getByRole("button", { name: "Close fullscreen" }))
    await rtl.waitFor(() => expect(view.queryByTestId("artifact-preview-overlay")).toBeNull())
    await rtl.waitFor(() => expect(document.activeElement).toBe(trigger))
  }
})

test("the task artifact host confines canonical reads and jumps to the task's own project", async () => {
  const world = stepPageApi("plan")
  const loaded = mock(async (_where: unknown, _file: string) => "<title>Settings</title>")
  world.api.artifactPage = loaded
  const opened = mock()
  function Host() {
    const state = useTaskArtifacts(world.api, world.task(), 1, opened)
    return (
      <ArtifactHostProvider value={state.host}>
        <ArtifactPreview path={`${file}#workflow-planning`} />
      </ArtifactHostProvider>
    )
  }
  const view = rtl.render(<Host />)
  await view.findByTestId("artifact-page-frame")
  expect(loaded).toHaveBeenCalledWith({ scope: "project", id: world.task().project }, file)
  report((await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement, [part])
  rtl.fireEvent.click(view.getByRole("button", { name: "Open in card" }))
  const overlay = await view.findByTestId("artifact-preview-overlay")
  rtl.fireEvent.click(rtl.within(overlay).getByRole("button", { name: "Open full size" }))
  expect(opened).toHaveBeenCalledWith(
    { scope: "project", id: world.task().project },
    { file },
    "workflow-planning",
  )
})

test("Reader markers preserve focused identity and the page bridge validates optional fragments", () => {
  const blocks = toBlocks(`<!-- ql:artifact ${file}#workflow-planning -->\n<!-- /ql:artifact -->`, {
    artifacts: true,
  })
  expect(blocks.find((block) => block.kind === "artifact")).toMatchObject({
    path: `${file}#workflow-planning`,
  })
  expect(
    readBridge({
      type: "ql:artifact",
      kind: "page",
      page: "settings.html",
      section: "workflow-planning",
    }),
  ).toEqual({ kind: "page", page: "settings.html", section: "workflow-planning" })
  expect(
    readBridge({
      type: "ql:artifact",
      kind: "page",
      page: "../settings.html",
      section: "workflow-planning",
    }),
  ).toBeNull()
  expect(
    readBridge({ type: "ql:artifact", kind: "page", page: "settings.html", section: "../wrong" }),
  ).toBeNull()
})

test("the bridge's focus area is kept when it is a real box and dropped when it is not", () => {
  const said = (focus: unknown) =>
    readBridge({
      type: "ql:artifact",
      kind: "layout",
      size: { width: 1440, height: 2400 },
      sections: [{ ...part, focus }],
    })
  const focus = { top: 1260, left: 900, width: 350, height: 228 }
  expect(said(focus)).toMatchObject({ layout: { parts: [{ id: part.id, focus }] } })
  for (const bad of [undefined, { ...focus, width: 0 }, { ...focus, top: "1" }, "box", null])
    expect((said(bad) as { layout: { parts: Part[] } }).layout.parts[0]?.focus).toBeUndefined()
})

test("a whole page referenced without a section fits the cap at rest and never scrolls inside", async () => {
  // Plan decision d14: an inline preview stays compact with no inner scroll at rest; the card opens
  // the rest. A whole page that scrolled past the cap inside the Plan is the defect this rejects.
  const view = rtl.render(
    <ArtifactPreview path={file} load={async () => "<title>App Model</title>"} />,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  report(frame, [])
  expect(view.getByTestId("artifact-preview-viewport").getAttribute("data-scrolls")).toBeNull()
  expect(view.queryByText("Scroll for the rest")).toBeNull()
  const height = Number.parseFloat(
    view.container.querySelector<HTMLElement>(".shot")?.style.height ?? "",
  )
  expect(height).toBeGreaterThan(0)
  expect(height).toBeLessThanOrEqual(320)
  // The page is never cut at the side: its whole width fits the column (a 1440 page at 680 is 0.47),
  // and a wider card holds the 0.6 floor.
  const scale = Number(/scale\(([\d.]+)\)/.exec(frame.style.transform)?.[1])
  expect(scale).toBeGreaterThan(0.4)
  expect(1440 * scale).toBeLessThanOrEqual(COLUMN + 1)
})

test("a preview in a hidden tab keeps the layout it has when its frame reports zero-size parts", async () => {
  // A frame whose tab is being hidden can still report the section at 0 x 0 (seen in Chrome on Linux).
  // That report must not replace the real layout: the preview would lose its section's name and focus.
  const tree = (hidden: boolean) => (
    <div hidden={hidden}>
      <ArtifactPreview path={`${file}#workflow-planning`} load={async () => "<title>App</title>"} />
    </div>
  )
  const view = rtl.render(tree(false))
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  const preview = view.getByTestId("artifact-preview")
  report(frame, [part])
  expect(preview.getAttribute("data-focus-resolved")).toBe("true")
  view.rerender(tree(true))
  report(frame, [{ ...part, width: 0, height: 0 }])
  expect(preview.getAttribute("data-focus-resolved")).toBe("true")
  expect(preview.textContent).toContain("Planning settings")
  // Shown again, its frame's reports count.
  view.rerender(tree(false))
  report(frame, [{ ...part, label: "Planning settings, moved", top: 1300 }])
  expect(preview.textContent).toContain("Planning settings, moved")
})

test("a section is fitted to what it draws, so a box that runs empty to the page's edge does not shrink it", async () => {
  const load = mock(async (_file: string) => "<title>Panel plan review</title>")
  const view = rtl.render(
    <ArtifactHostProvider value={{ artifacts: [], load, open: () => {} }}>
      <ArtifactPreview path={`${file}#workflow-planning`} />
    </ArtifactHostProvider>,
  )
  const frame = (await view.findByTestId("artifact-page-frame")) as HTMLIFrameElement
  // A 1200-wide section whose card is drawn 20..820: fitted with 16 px of air (4..836, 832 px), it
  // shows whole at the column's width instead of its top at the floor.
  report(frame, [{ ...part, left: 0, width: 1200, ink: { left: 20, width: 800 } }])
  const preview = view.getByTestId("artifact-preview")
  expect(preview.dataset.mode).toBe("whole")
  expect(Number.parseFloat(frame.parentElement?.style.left ?? "")).toBeCloseTo(-4 * (680 / 832), 3)
  expect(Number.parseFloat(frame.style.transform.replace("scale(", ""))).toBeCloseTo(680 / 832, 3)
})

test("in a gallery each screen's figure card carries its preview's age and Open in card; the card has no header", async () => {
  const { GalleryTabs } = await import("../../src/ui/step-page/kit/GalleryTabs.tsx")
  const load = mock(async (_file: string) => "<title>App Model</title>")
  const screen = (section: string) => <ArtifactPreview path={`${file}#${section}`} />
  const view = rtl.render(
    <ArtifactHostProvider value={{ artifacts: [], load, open: () => {} }}>
      <GalleryTabs
        named
        label="Interface"
        tabs={[
          { id: "a", icon: null, label: "Plan reviewers", panel: screen("workflow-planning") },
          { id: "b", icon: null, label: "Panel plan review", panel: screen("panel-folded-in") },
        ]}
      />
    </ArtifactHostProvider>,
  )
  await view.findByTestId("artifact-page-frame")
  const heads = () => [...view.container.querySelectorAll<HTMLElement>(".gal-fig-head")]
  // Its accessible name says which screen; on screen it reads Open in card, in the figure card's head.
  const card = rtl
    .within(heads()[0] as HTMLElement)
    .getByRole("button", { name: /^Open .+ in card$/ })
  expect(card.textContent).toBe("Open in card")
  expect(view.getByTestId("artifact-preview").querySelector(".bar")).toBeNull()
  rtl.fireEvent.click(view.getByRole("tab", { name: "Panel plan review" }))
  await rtl.waitFor(() =>
    expect(
      rtl.within(heads()[1] as HTMLElement).getAllByRole("button", { name: /^Open .+ in card$/ }),
    ).toHaveLength(1),
  )
})

test("a gallery that does not name screens leaves each preview its own header", async () => {
  const { GalleryTabs } = await import("../../src/ui/step-page/kit/GalleryTabs.tsx")
  const load = mock(async (_file: string) => "<title>App Model</title>")
  const view = rtl.render(
    <ArtifactHostProvider value={{ artifacts: [], load, open: () => {} }}>
      <GalleryTabs
        label="Screens"
        tabs={[
          { id: "a", icon: null, label: "One", panel: <ArtifactPreview path={file} /> },
          { id: "b", icon: null, label: "Two", panel: <p>two</p> },
        ]}
      />
    </ArtifactHostProvider>,
  )
  await view.findByTestId("artifact-page-frame")
  expect(view.container.querySelector(".gal-act")).toBeNull()
  expect(view.getByTestId("artifact-preview").querySelector(".bar")).not.toBeNull()
})

test("the drawn span stays inside the section and never shrinks it below its floor", () => {
  const box = { left: 0, width: 1000 }
  // A span the page reports outside the section is ignored.
  expect(fitToInk({ ...box, ink: { left: 8000, width: 8000 } })).toEqual({
    ...box,
    ink: { left: 8000, width: 8000 },
  })
  // A lone 120 px label widens evenly to 40 % of the section.
  const label = fitToInk({ ...box, ink: { left: 440, width: 120 } })
  expect(label.width).toBe(400)
  expect(label.left).toBe(300)
  // A wide drawing keeps its 16 px of air.
  expect(fitToInk({ ...box, ink: { left: 20, width: 800 } })).toMatchObject({ left: 4, width: 832 })
})
