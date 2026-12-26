// Copy and Sections beside a stage's title where it shows the step's document, and what stays true of
// the page around them.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { splitSections } from "../../src/server/doc-sections-split.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"
import { SLUG, stepTask } from "../helpers/stepPageFixture.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { StepTools } = await import("../../src/ui/step-page/StepTools.tsx")
const { setDocumentRecord } = await import("../../src/ui/docs/mode.ts")
const { stepDocumentOf } = await import("../../src/ui/step-page/document.ts")
const { STEP_TITLES } = await import("../../src/ui/step-page/titles.ts")
const { loadMermaidFrom } = await import("../../src/ui/reader/MermaidBlock.tsx")

loadMermaidFrom(
  async () =>
    ({
      default: {
        initialize: () => {},
        render: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }),
      },
    }) as never,
)

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
  setDocumentRecord(null)
})
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})

const ID = `proj~${SLUG}`
const VIEW = {
  plan: "01-plan.md",
  implement: "checkpoint",
  verify: "verify",
} as const

function open(step: keyof typeof VIEW, patch?: Parameters<typeof stepPageApi>[1]) {
  const world = stepPageApi(step, patch)
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(ID)}/${VIEW[step]}`)
  const view = rtl.render(<App api={world.api} events={false} />)
  return { world, view }
}

const page = (view: ReturnType<typeof rtl.render>) => view.findByTestId("step-page")

// ── Copy and Sections stand beside every step's title ──

describe("the step title's Copy menu and Sections", () => {
  test("Sections uses the current document's exact anchor, real heading or title", async () => {
    const task = stepTask("plan")
    const doc = stepDocumentOf(task, "plan")
    if (!doc) throw new Error("Missing Plan fixture")
    const markdown =
      "# Plan\n\n## Summary\n\nText.\n\n## Special status\n\nText.\n\n## Exact section\n\nText."
    const fake = document.createElement("aside")
    fake.innerHTML = '<h2 id="bd-sec-special-status">Special status</h2>'
    document.body.prepend(fake)
    const view = rtl.render(
      <div className="sp-page">
        <h1>Plan</h1>
        <StepTools doc={{ ...doc, markdown }} cut={null} live={undefined} outline={markdown} />
        <details>
          <summary>Status</summary>
          <h2>Special status</h2>
        </details>
        <h2>Exact section</h2>
        <div id="bd-sec-exact-section">Exact destination</div>
      </div>,
    )
    const title = view.getByRole("heading", { name: "Plan" })
    const heading = rtl
      .within(view.container)
      .getByRole("heading", { name: "Special status", hidden: true })
    const exact = view.getByText("Exact destination")
    for (const [name, target] of [
      ["Summary", title],
      ["Special status", heading],
      ["Exact section", exact],
    ] as const) {
      const scroll = mock()
      Object.defineProperty(target, "scrollIntoView", { configurable: true, value: scroll })
      rtl.fireEvent.click(view.getByRole("button", { name: "On this page" }))
      const list = await rtl.screen.findByTestId("outline-scroll")
      rtl.fireEvent.click(rtl.within(list).getByRole("button", { name }))
      await rtl.waitFor(() => expect(document.activeElement).toBe(target))
      expect(scroll).toHaveBeenCalledTimes(1)
    }
    expect(view.container.querySelector("details")?.open).toBe(true)
    expect(fake.querySelector("h2")?.hasAttribute("tabindex")).toBe(false)
  })
  const savedItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem
  beforeEach(() => {
    ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = Object.assign(class {}, {
      supports: () => true,
    })
  })
  afterEach(() => {
    ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = savedItem
  })

  const live = (copyDoc: Record<string, unknown>) =>
    ({
      copy: mock(() => {}),
      quote: mock(() => {}),
      theme: "light",
      busy: false,
      dir: "/repo/docs/plans/2026-10-04-builder-converge/",
      loadArtifact: async () => "",
      copyDoc,
    }) as unknown as import("../../src/ui/step-page/live.ts").StepLive

  function pageOfStep(
    step: "plan" | "implement" | "verify",
    stepLive: ReturnType<typeof live> | undefined,
  ) {
    const task = stepTask(step)
    const written = stepDocumentOf(task, step)
    if (!written) throw new Error("The fixture needs its document")
    return rtl.render(
      <div className="sp-page">
        <h1>{STEP_TITLES[step]}</h1>
        <StepTools
          doc={written}
          cut={{ name: written.file, role: step, ...splitSections(written.markdown, []) }}
          live={stepLive}
          outline={written.markdown}
        />
      </div>,
    )
  }

  const items = () => rtl.screen.getAllByRole("menuitem")
  const names = () => items().map((item) => item.querySelector("b")?.textContent)

  test("the Plan's Copy menu holds five items, and Copy branch name copies the branch", async () => {
    const stepLive = live({ branch: "dev", forAgent: "Continue the task", planExport: true })
    const view = pageOfStep("plan", stepLive)
    const copy = view.getByRole("button", { name: "Copy document" })
    expect(copy.textContent).toContain("Copy")
    rtl.fireEvent.click(copy)
    await rtl.waitFor(() => expect(items()).toHaveLength(5))
    expect(names()).toEqual([
      "Copy as Markdown",
      "Copy formatted",
      "For another agent",
      "Copy path",
      "Copy branch name",
    ])
    // Each item leads with its icon.
    for (const item of items()) expect(item.querySelector("svg")).not.toBeNull()
    rtl.fireEvent.click(items()[4] as HTMLElement)
    expect(stepLive.copy).toHaveBeenCalledWith("dev", "Copied the branch name")
  })

  test("Copy path copies the file in the task folder", async () => {
    const stepLive = live({ branch: "dev", planExport: true })
    const view = pageOfStep("plan", stepLive)
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    await rtl.waitFor(() => expect(items().length).toBeGreaterThan(0))
    rtl.fireEvent.click(items().find((i) => i.textContent?.includes("Copy path")) as HTMLElement)
    expect(stepLive.copy).toHaveBeenCalledWith(
      "/repo/docs/plans/2026-10-04-builder-converge/01-plan.md",
      "Copied the path",
    )
  })

  test("Copy path removes a long mixed run of trailing separators without changing the folder", async () => {
    const stepLive = live({})
    stepLive.dir = `/repo/docs/plans/task${"/\\".repeat(15000)}`
    const view = pageOfStep("plan", stepLive)
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    await rtl.waitFor(() => expect(items().length).toBeGreaterThan(0))
    rtl.fireEvent.click(
      items().find((item) => item.textContent?.includes("Copy path")) as HTMLElement,
    )
    expect(stepLive.copy).toHaveBeenCalledWith(
      "/repo/docs/plans/task/01-plan.md",
      "Copied the path",
    )
  })

  test("another step has the same menu without the Plan's build prompt", async () => {
    const view = pageOfStep(
      "implement",
      live({ branch: "dev", forAgent: "ignored", planExport: false }),
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    await rtl.waitFor(() => expect(items().length).toBeGreaterThan(0))
    expect(names()).toEqual(["Copy as Markdown", "Copy formatted", "Copy path", "Copy branch name"])
  })

  test("a read-only page with no live task still copies the document", async () => {
    const view = pageOfStep("verify", undefined)
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    await rtl.waitFor(() => expect(items().length).toBeGreaterThan(0))
    expect(names()).toEqual(["Copy as Markdown", "Copy formatted"])
  })

  test("Sections lists the page's sections beside the title and jumps to one", async () => {
    const view = pageOfStep("plan", live({ branch: "dev", planExport: true }))
    const sections = view.getByRole("button", { name: "On this page" })
    rtl.fireEvent.click(sections)
    const list = await rtl.screen.findByTestId("outline-scroll")
    expect(rtl.screen.getByTestId("doc-path").textContent).toBe("01-plan.md")
    const entries = [...list.querySelectorAll("button")].map((b) => b.textContent)
    expect(entries.length).toBeGreaterThanOrEqual(3)
    expect(entries).toContain("Engineering decisions")
  })

  test("the task header has no lone copy icon on a step page", async () => {
    const { view } = open("plan")
    const root = await page(view)
    expect(rtl.within(root).getByRole("button", { name: "Copy document" })).toBeTruthy()
    expect(view.queryByRole("button", { name: "Copy branch name" })).toBeNull()
  })
})

// ── The column keeps its left inset, and the Summary's bullets stay whole ──

describe("the step-page column", () => {
  const ui = join(import.meta.dir, "../../src/ui")
  const MEASURED = ["step-page/step-page.css", "steps/steps.css", "question-card.css"]

  test("stands left in free space: nothing on the page's measure is centred by auto margins", () => {
    const centred: string[] = []
    for (const file of MEASURED) {
      for (const [rule] of readFileSync(join(ui, file), "utf8").matchAll(/[^{}]*\{[^{}]*\}/g)) {
        if (!rule.includes("--sp-measure")) continue
        if (/margin(?:-inline)?:[^;]*\bauto\b/.test(rule)) centred.push(`${file}: ${rule.trim()}`)
      }
    }
    expect(centred).toEqual([])
  })
})
