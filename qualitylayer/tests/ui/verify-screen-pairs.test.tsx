import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { parseArtifactReference } from "../../src/core/artifact/reference.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { Screens, leadScreens } = await import("../../src/ui/timeline/Walkthrough.tsx")
const { ScreenTabs } = await import("../../src/ui/steps/verify/ScreenTabs.tsx")
const { ArtifactHostProvider } = await import("../../src/ui/artifact/ArtifactPreview.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const image = "data:image/png;base64,iVBORw0KGgo="

const matrixOf = (view: ReturnType<typeof rtl.render>) =>
  view.getByTestId("screen-matrix") as HTMLDetailsElement

// Verify's review: its Interface (Workflow model: verify.html), drawn like the Plan's Interface.
const html = {
  kind: "html" as const,
  source: "<!doctype html><title>Settings</title><p>Design</p>",
}
const tabScreen = (over: object = {}) => ({
  key: "settings/automations.html#automations-list",
  width: 1280,
  theme: "light" as const,
  outcome: "not captured" as const,
  stale: false,
  artifact: html,
  verdict: "No comparison recorded.",
  ...over,
})

test("Verify includes pinned Product evidence for the exact frozen screen", async () => {
  const key = "selection-0123456789abcdef0123#confirmation"
  const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      evidence: [
        {
          ref: "product:bookings",
          title: "Name the patient",
          text: "Show the selected person on every booking step.",
          source: "MakeKit · Vitalbook",
          role: "principle",
        },
      ],
    }),
  )
  try {
    const view = rtl.render(
      <ScreenTabs
        screens={[tabScreen({ key, image })]}
        loadEvidence={undefined}
        taskId="repo~booking"
      />,
    )
    const evidence = await view.findByRole("region", { name: "Product evidence" })
    expect(evidence.textContent).toContain("MakeKit · Vitalbook · principle")
    expect(evidence.textContent).toContain("Show the selected person on every booking step.")
    expect(fetch.mock.calls[0]?.[0]).toBe(
      "/api/tasks/repo~booking/artifacts/artifacts%2Fselection-0123456789abcdef0123.html%23confirmation/plan-still?v=0&evidence=1",
    )
  } finally {
    fetch.mockRestore()
  }
})

const references = [
  ["settings", "artifacts/settings.html", undefined],
  ["settings#Permissions", "artifacts/settings.html", "Permissions"],
  ["Settings_v2#Permissions", "artifacts/Settings_v2.html", "Permissions"],
  ["Settings_v2#Permissions_v2-0", "artifacts/Settings_v2.html", "Permissions_v2-0"],
  ["settings.v2#Permissions", "artifacts/settings.v2.html", "Permissions"],
  ["_settings#Permissions", "artifacts/_settings.html", "Permissions"],
  ["2settings-v2#Permissions", "artifacts/2settings-v2.html", "Permissions"],
  ["settings.html#Permissions", "artifacts/settings.html.html", "Permissions"],
  ["app/settings.html#Permissions", "artifacts/app/settings.html", "Permissions"],
  ["app/Settings_v2.html", "artifacts/app/Settings_v2.html", undefined],
  ["project/settings.html#Permissions", "artifacts/project/settings.html", "Permissions"],
  ["project/settings.v2.html", "artifacts/project/settings.v2.html", undefined],
  [
    "project/app-model/settings.html#Permissions",
    ".qualitylayer/artifacts/app-model/settings.html",
    "Permissions",
  ],
  [
    "project/app-model/Settings_v2.html",
    ".qualitylayer/artifacts/app-model/Settings_v2.html",
    undefined,
  ],
] as const

test.each(references)(
  "Review loads the canonical page and section for %s",
  async (key, file, section) => {
    expect(parseArtifactReference(`${file}${section ? `#${section}` : ""}`)?.key).toBe(key)
    const load = mock(async (path: string) => {
      if (path !== file) throw new Error(`Unexpected artifact page: ${path}`)
      return html.source
    })
    const view = rtl.render(
      <ArtifactHostProvider value={{ artifacts: [], load, open: mock() }}>
        <ScreenTabs screens={[tabScreen({ key })]} loadEvidence={undefined} />
      </ArtifactHostProvider>,
    )
    await rtl.waitFor(() => expect(load).toHaveBeenCalledWith(file))
    const preview = view.getByTestId("artifact-preview")
    expect(preview.getAttribute("data-file")).toBe(file)
    expect(preview.getAttribute("data-focus-section")).toBe(section ?? null)
    expect(view.container.textContent).not.toContain("Preview unavailable")
  },
)

test.each([
  ["settings#Permissions", "settings#Permissions"],
  ["design/Settings_v2.html#Permissions", "Settings_v2#Permissions"],
  ["design/app/settings.v2.html#Permissions", "app/settings.v2.html#Permissions"],
  [
    ".qualitylayer/designs/app-model/settings.v2.html#Permissions",
    "project/app-model/settings.v2.html#Permissions",
  ],
])("supported reference %s retains its canonical screen identity", (reference, key) => {
  expect(parseArtifactReference(reference)?.key).toBe(key)
})

test.each(references)(
  "Review opens the same canonical artifact reference for %s",
  (key, file, section) => {
    const onOpen = mock((_name: string) => {})
    const view = rtl.render(
      <ScreenTabs
        screens={[tabScreen({ key, outcome: "captured", built: image })]}
        loadEvidence={undefined}
        onOpen={onOpen}
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: /in card$/ }))
    expect(onOpen).toHaveBeenCalledWith(`${file}${section ? `#${section}` : ""}`)
  },
)

test("a design with no built picture stands alone: its card and Open in card, no switch and nothing under it", () => {
  const onOpen = mock((_name: string) => {})
  const view = rtl.render(
    <ScreenTabs
      screens={[tabScreen({ mode: "scripted", run: "it2" })]}
      loadEvidence={undefined}
      onOpen={onOpen}
    />,
  )
  const panel = view.getByTestId("screen-compare")
  // Named by its section, with an icon, never by the path.
  expect(view.container.querySelector(".gal-solo")?.textContent).toBe("Automations list")
  expect(view.container.querySelector(".gal-solo svg")).not.toBeNull()
  expect(panel.querySelector("[data-testid=artifact-preview]")).not.toBeNull()
  expect(view.getByRole("button", { name: "Open Automations list in card" })).toBeTruthy()
  expect(view.queryByRole("radio")).toBeNull()
  expect(view.queryByTestId("screen-verdict")).toBeNull()
  expect(panel.querySelector("p")).toBeNull()
  expect(view.container.textContent).not.toMatch(
    /Designed|Built|1280|px|light|scripted|it2|No comparison recorded|No picture/,
  )
})

test("a capture that was skipped or could not be made leaves the design alone on the live page", () => {
  const view = rtl.render(
    <ScreenTabs
      screens={[tabScreen({ outcome: "unavailable: needs a login", verdict: "Not compared." })]}
      loadEvidence={undefined}
    />,
  )
  expect(view.queryByRole("radio")).toBeNull()
  expect(view.getByTestId("screen-compare").querySelector("p")).toBeNull()
})

test("with a built picture the row carries the switch: Built first, one picture, its verdict or refresh line under it only", () => {
  const onOpen = mock((_name: string) => {})
  const view = rtl.render(
    <ScreenTabs
      screens={[
        tabScreen({
          outcome: "captured",
          built: image,
          stale: true,
          staleReason: "recorded build changed",
          verdict: "Field order matches.",
          mode: "real-session",
          run: "it3",
        }),
      ]}
      loadEvidence={undefined}
      onOpen={onOpen}
    />,
  )
  const head = view.container.querySelector(".gal-fig-head") as HTMLElement
  const sides = rtl.within(head).getAllByRole("radio")
  expect(sides.map((side) => side.textContent)).toEqual([
    "Before",
    "Split",
    "Side-by-Side",
    "After",
  ])
  expect(sides.map((side) => side.getAttribute("aria-checked"))).toEqual([
    "false",
    "false",
    "false",
    "true",
  ])
  // The switch stands before Open in card, which opens the design's artifact in the App.
  const open = rtl.within(head).getByRole("button", { name: "Open Automations list in card" })
  expect(
    (head.querySelector("[data-testid=screen-side]") as HTMLElement).compareDocumentPosition(open) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  rtl.fireEvent.click(open)
  expect(onOpen).toHaveBeenCalledWith("artifacts/settings/automations.html#automations-list")
  const panel = view.getByTestId("screen-compare")
  expect(rtl.within(panel).getAllByRole("img")).toHaveLength(1)
  expect(rtl.within(panel).getByRole("img", { name: "Built Automations list" })).toBeTruthy()
  expect(view.getByTestId("screen-verdict").textContent).toBe(
    "needs refresh · recorded build changed · Field order matches.",
  )
  expect(panel.textContent).not.toMatch(/1280|px|light|real agent session|it3/)
  // Designed: the card alone, the line gone.
  rtl.fireEvent.click(sides[0] as HTMLElement)
  expect(panel.querySelector("[data-testid=artifact-preview]")).not.toBeNull()
  expect(rtl.within(panel).queryByRole("img", { name: "Built Automations list" })).toBeNull()
  expect(view.queryByTestId("screen-verdict")).toBeNull()
  expect(panel.querySelector("p")).toBeNull()
})

test("a built picture with no recorded verdict and a current capture has no line under it", () => {
  const view = rtl.render(
    <ScreenTabs
      screens={[tabScreen({ outcome: "captured", built: image })]}
      loadEvidence={undefined}
    />,
  )
  expect(view.getByRole("img", { name: "Built Automations list" })).toBeTruthy()
  expect(view.queryByTestId("screen-verdict")).toBeNull()
  // No live host to open the artifact in: the row carries the switch alone.
  expect(view.queryByRole("button", { name: /in card/ })).toBeNull()
})

test("a size or theme captured more than once keeps its own tab, each with its own switch", () => {
  const view = rtl.render(
    <ScreenTabs
      screens={[
        tabScreen({ outcome: "captured", built: image, verdict: "Wide matches." }),
        tabScreen({ width: 390, theme: "dark", verdict: "No comparison recorded." }),
      ]}
      loadEvidence={undefined}
    />,
  )
  expect(view.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "Automations list · 1280 · light",
    "Automations list · 390 · dark",
  ])
  expect(view.getAllByRole("radio")).toHaveLength(4)
  rtl.fireEvent.click(view.getByRole("tab", { name: "Automations list · 390 · dark" }))
  expect(view.queryByRole("radio")).toBeNull()
})

test("a capture names its recorded viewport height and refresh cause", () => {
  const view = rtl.render(
    <Screens
      screens={[
        {
          key: "settings",
          width: 1024,
          height: 720,
          theme: "light",
          outcome: "captured",
          stale: true,
          staleReason: "recorded build changed",
          image,
          built: image,
          verdict: "Check again.",
        },
      ]}
    />,
  )
  const shot = view.getByTestId("screen-shot")
  expect(shot.textContent).toContain("1024 × 720 px · light")
  expect(shot.textContent).toContain("stale · recorded build changed")
})

test("Screens compared is one open picture per surface; unavailable and omitted ones say why, not show a picture", async () => {
  const screens = [
    {
      key: "settings",
      width: 840,
      theme: "light" as const,
      outcome: "captured" as const,
      stale: true,
      image,
      built: image,
      verdict: "Field order matches.",
    },
    {
      key: "login",
      width: 420,
      theme: "light" as const,
      outcome: "unavailable: needs a login" as const,
      stale: false,
      built: image,
      verdict: "No comparison recorded.",
    },
    {
      key: "large",
      width: 1280,
      theme: "dark" as const,
      outcome: "omitted: size" as const,
      stale: false,
      built: image,
      verdict: "No comparison recorded.",
    },
  ]
  const view = rtl.render(<Screens screens={screens} />)
  expect(view.getByRole("heading", { name: /^Screens compared/ })).toBeTruthy()
  // Open: the section is not a disclosure, and the matrix under it is not drawn until opened.
  const section = view.getByTestId("wt-screens")
  expect(section.closest("details")).toBeNull()
  expect(view.queryByTestId("screen-pair")).toBeNull()
  expect(section.parentElement?.textContent).toContain("3 surfaces")
  expect(section.parentElement?.textContent).toContain("stale captures need refresh")
  const shots = view.getAllByTestId("screen-shot")
  expect(shots.map((shot) => shot.getAttribute("data-surface"))).toEqual([
    "settings",
    "login",
    "large",
  ])
  expect(
    rtl.within(shots[0] as HTMLElement).getByRole("img", { name: "Built settings" }),
  ).toBeTruthy()
  expect(shots[0]?.textContent).toContain("840 px · light · captured by the independent review")
  expect(shots[0]?.textContent).toContain("stale · the artifact or build changed after capture")
  expect(shots[1]?.textContent).toContain("No picture. unavailable: needs a login")
  expect(shots[2]?.textContent).toContain("No picture. omitted: size")
  expect(view.queryByRole("img", { name: "Built login" })).toBeNull()
  expect(view.queryByRole("img", { name: "Built large" })).toBeNull()
  const open = view.getByRole("button", { name: "Open Built settings full size" })
  await rtl.act(async () => open.click())
  expect(view.getByRole("dialog", { name: "Built settings" })).toBeTruthy()
})

test("the matrix is the independent review's comparison: every size and theme, the artifact beside the capture", () => {
  const view = rtl.render(
    <Screens
      screens={[
        {
          key: "settings",
          width: 840,
          theme: "light",
          outcome: "captured",
          stale: false,
          image,
          built: image,
          verdict: "Field order matches.",
        },
        {
          key: "settings",
          width: 840,
          theme: "dark",
          outcome: "captured",
          stale: false,
          image,
          built: image,
          verdict: "Dark matches too.",
        },
      ]}
    />,
  )
  // One surface, two captures: one picture, and both in the matrix.
  expect(view.getAllByTestId("screen-shot")).toHaveLength(1)
  expect(view.getByTestId("wt-screens").parentElement?.textContent).toContain("1 surface")
  const matrix = matrixOf(view)
  expect(matrix.textContent).toContain("The independent review's comparison")
  expect(matrix.textContent).toContain("2 screens compared")
  rtl.fireEvent.click(matrix.querySelector("summary") as HTMLElement)
  expect(view.getAllByTestId("screen-pair")).toHaveLength(2)
  expect(view.getByText("Dark matches too.")).toBeTruthy()
  expect(view.getByRole("img", { name: "Built settings, 840 px, dark" })).toBeTruthy()
})

test("the lead capture of a surface: captured over none, current over stale, light over dark, the widest", () => {
  const screen = (over: object) => ({
    key: "home",
    width: 1024,
    theme: "light" as const,
    outcome: "captured" as const,
    stale: false,
    built: image,
    verdict: "",
    ...over,
  })
  const lead = (screens: ReturnType<typeof screen>[]) => {
    const [only] = leadScreens(screens)
    return `${only?.lead.width} ${only?.lead.theme}`
  }
  expect(lead([screen({}), screen({ width: 1440 })])).toBe("1440 light")
  expect(lead([screen({ width: 1440, theme: "dark" }), screen({})])).toBe("1024 light")
  expect(lead([screen({ width: 1440, stale: true }), screen({})])).toBe("1024 light")
  expect(
    lead([screen({ outcome: "not captured", built: undefined }), screen({ width: 420 })]),
  ).toBe("420 light")
  // Two surfaces keep their order of first appearance.
  expect(
    leadScreens([
      screen({ key: "b" }),
      screen({ key: "a" }),
      screen({ key: "b", width: 1440 }),
    ]).map((s) => s.key),
  ).toEqual(["b", "a"])
})

test("a share link without pictures shows the surface by its name", () => {
  const view = rtl.render(
    <Screens
      screens={[
        {
          key: "settings",
          width: 840,
          theme: "light",
          outcome: "captured",
          stale: false,
          verdict: "Recorded comparison.",
        },
      ]}
    />,
  )
  const shot = view.getByTestId("screen-shot")
  expect(shot.querySelector("img")).toBeNull()
  expect(shot.textContent).toContain("settings")
})

test("the local comparison reuses the wireframe's isolated preview and fullscreen controls", async () => {
  const view = rtl.render(
    <Screens
      screens={[
        {
          key: "settings",
          width: 840,
          theme: "light",
          outcome: "not captured",
          stale: false,
          artifact: {
            kind: "wireframe",
            source:
              'name: settings\nsurface: desktop\n\n<div class="screen"><h1>Settings</h1><button>Save</button></div>',
          },
          verdict: "No comparison recorded.",
        },
      ]}
    />,
  )
  // Nothing was captured: the surface stands as its name and why, and no preview is built until
  // the matrix is opened.
  expect(view.getByTestId("screen-shot").textContent).toContain("No picture. Not captured.")
  expect(view.container.querySelector("iframe")).toBeNull()
  rtl.fireEvent.click(matrixOf(view).querySelector("summary") as HTMLElement)
  const frame = view.container.querySelector("iframe")
  expect(frame?.getAttribute("sandbox")).toBe("allow-scripts")
  expect(frame?.getAttribute("srcdoc")).toContain("Settings")
  expect(view.getByRole("button", { name: /fullscreen/i })).toBeTruthy()
})

test("the lead picture loads once when the part draws; the matrix loads its own when opened and stays mounted through closing", async () => {
  const load = mock(async () => ({
    kind: "image" as const,
    name: "built.png",
    type: "image/png",
    base64: "iVBORw0KGgo=",
  }))
  const view = rtl.render(
    <Screens
      screens={[
        {
          key: "settings",
          width: 1440,
          theme: "light",
          outcome: "captured",
          stale: false,
          file: "evidence/built.png",
          verdict: "Recorded comparison.",
        },
      ]}
      loadEvidence={load}
    />,
  )
  await rtl.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
  expect(await view.findByRole("img", { name: "Built settings" })).toBeTruthy()
  const summary = matrixOf(view).querySelector("summary") as HTMLElement
  rtl.fireEvent.click(summary)
  await rtl.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  rtl.fireEvent.click(summary)
  rtl.fireEvent.click(summary)
  expect(load).toHaveBeenCalledTimes(2)
})

test("review keeps an unsent pin and unfinished note across every mode and guards approval", async () => {
  const { ReviewApproval } = await import("../../src/ui/steps/verify/ReviewApproval.tsx")
  const { detail } = await import("../helpers/uiFixtures.ts")
  const task = detail({ id: "verify-draft", stage: "verify", comments: [] })
  const approve = mock(async () => true)
  const surface = {
    task,
    api: {},
    live: { busy: false },
    reload: () => {},
    onReviewDecision: approve,
  } as unknown as Parameters<typeof ReviewApproval>[0]["surface"]
  const view = rtl.render(
    <>
      <ScreenTabs
        taskId={task.id}
        screens={[tabScreen({ outcome: "captured", built: image, image })]}
        loadEvidence={undefined}
      />
      <ReviewApproval surface={surface} />
    </>,
  )
  rtl.fireEvent.click(view.getByTestId("verify-annotate-toggle"))
  const add = (note: string) => {
    const overlay = view.getByTestId("verify-screen-annotator-overlay")
    overlay.getBoundingClientRect = () => new DOMRect(0, 0, 500, 500)
    rtl.fireEvent.click(overlay, { clientX: 50, clientY: 100 })
    rtl.fireEvent.change(view.getByLabelText("Your comment"), { target: { value: note } })
  }
  add("Keep the title")
  rtl.fireEvent.click(view.getByText("Add pin"))
  add("Still typing")
  for (const radio of rtl.within(view.getByTestId("screen-side")).getAllByRole("radio")) {
    rtl.fireEvent.click(radio)
    expect(view.getByText("2 unsent pins")).toBeTruthy()
  }
  expect((view.getByLabelText("Your comment") as HTMLInputElement).value).toBe("Still typing")
  expect(view.getByText("Keep the title")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
  expect(approve).not.toHaveBeenCalled()
  expect(view.getByText("Send feedback instead")).toBeTruthy()
  rtl.fireEvent.click(view.getByText("Discard notes and approve"))
  await rtl.waitFor(() => expect(approve).toHaveBeenCalledTimes(1))
  expect(view.queryByText("Keep the title")).toBeNull()
})
