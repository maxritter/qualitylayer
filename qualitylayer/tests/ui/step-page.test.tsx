// Copy and Sections in the task's two rows where a stage shows the step's document, and what stays true of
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
const { copyRows, loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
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

// ── Every step has Copy as and Sections ──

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
      <TaskBars>
        <div className="sp-page">
          <h1>{STEP_TITLES[step]}</h1>
          <StepTools
            doc={written}
            cut={{ name: written.file, role: step, ...splitSections(written.markdown, []) }}
            live={stepLive}
            outline={written.markdown}
          />
        </div>
      </TaskBars>,
    )
  }

  const names = (rows: HTMLElement[]) => rows.map((row) => row.querySelector("b")?.textContent)
  const pathRow = (rows: HTMLElement[]) => {
    const row = rows.find((each) => each.textContent?.includes("Copy path"))
    if (row === undefined) throw new Error("The menu copies no path")
    return row
  }

  test("Copy as holds the Plan's four ways to copy it, each with its icon", async () => {
    pageOfStep("plan", live({ forAgent: "Continue the task", planExport: true }))
    const rows = await copyRows(rtl)
    expect(names(rows)).toEqual([
      "Copy as Markdown",
      "Copy formatted",
      "For another agent",
      "Copy path",
    ])
    for (const row of rows) expect(row.querySelector("svg")).not.toBeNull()
  })

  test("Copy path copies the file in the task folder", async () => {
    const stepLive = live({ planExport: true })
    pageOfStep("plan", stepLive)
    rtl.fireEvent.click(pathRow(await copyRows(rtl)))
    expect(stepLive.copy).toHaveBeenCalledWith(
      "/repo/docs/plans/2026-10-04-builder-converge/01-plan.md",
      "Copied the path",
    )
  })

  test("Copy path removes a long mixed run of trailing separators without changing the folder", async () => {
    const stepLive = live({})
    stepLive.dir = `/repo/docs/plans/task${"/\\".repeat(15000)}`
    pageOfStep("plan", stepLive)
    rtl.fireEvent.click(pathRow(await copyRows(rtl)))
    expect(stepLive.copy).toHaveBeenCalledWith(
      "/repo/docs/plans/task/01-plan.md",
      "Copied the path",
    )
  })

  test("another step has the same rows without the Plan's build prompt", async () => {
    pageOfStep("implement", live({ forAgent: "ignored", planExport: false }))
    expect(names(await copyRows(rtl))).toEqual(["Copy as Markdown", "Copy formatted", "Copy path"])
  })

  test("a read-only page with no live task still copies the document", async () => {
    pageOfStep("verify", undefined)
    expect(names(await copyRows(rtl))).toEqual(["Copy as Markdown", "Copy formatted"])
  })

  test("Sections lists the page's sections and jumps to one", async () => {
    const view = pageOfStep("plan", live({ planExport: true }))
    const sections = view.getByRole("button", { name: "On this page" })
    rtl.fireEvent.click(sections)
    const list = await rtl.screen.findByTestId("outline-scroll")
    expect(rtl.screen.getByTestId("doc-path").textContent).toBe("01-plan.md")
    const entries = [...list.querySelectorAll("button")].map((b) => b.textContent)
    expect(entries.length).toBeGreaterThanOrEqual(3)
    expect(entries).toContain("Engineering decisions")
  })

  test("the task's rows have no lone copy icon on a step page", async () => {
    const { view } = open("plan")
    await page(view)
    expect(await copyRows(rtl)).not.toHaveLength(0)
    const row = rtl.within(view.getByTestId("task-head"))
    expect(row.queryByRole("button", { name: /^Copy/ })).toBeNull()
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
