// The step pages of a three-step task, in the App: each step's document rendered with its live parts
// over the marked sections, the Needs-you index that jumps to each item, and every control wired to
// the action that exists. Snapshot and plain mode render the same document without a control that
// acts.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { splitSections } from "../../src/server/doc-sections-split.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"
import { AT, pageOf, SLUG, stepTask } from "../helpers/stepPageFixture.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { StepPage } = await import("../../src/ui/step-page/StepPage.tsx")
const { StepTools } = await import("../../src/ui/step-page/StepTools.tsx")
const { setDocumentRecord } = await import("../../src/ui/docs/mode.ts")
const { PlanNowContext } = await import("../../src/ui/docs/context.ts")
const { stepDocumentOf } = await import("../../src/ui/step-page/document.ts")
const { stepState } = await import("../../src/ui/step-page/state.ts")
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
const startupRequest = "Keep Teams questions across a restart without interrupting Slack."
const initialPlan = (await import("../fixtures/ui/initial-plan-scaffold.json")).default
const startupMarkdown = `# A connected question flow\n\n## Problem\n\n> ${startupRequest}\n\n## Done means\n\n<!-- fill: one heading per point -->\n\n## Decided with you\n\n<!-- ql:decided-by-you -->\n<!-- /ql:decided-by-you -->\n\n## Scope\n\n<!-- fill: two bullet lists, in and out -->\n`
function startupDocument(markdown = startupMarkdown) {
  const task = stepTask("asking")
  task.title = "A connected question flow"
  task.question = null
  task.answeredQuestions = []
  task.items = []
  task.session = null
  task.parts = { plan: { inScope: [], outOfScope: [], decided: [], assumptions: [] } }
  const document = {
    step: "plan" as const,
    file: "01-plan.md",
    markdown,
    ...pageOf(markdown),
  }
  return { task, document }
}

test("the real producer scaffold stays calm until authored lead content appears", () => {
  const { task, document } = startupDocument(initialPlan.body)
  task.title = "Write the first Plan"
  task.request = "Write the first Plan"
  task.items = initialPlan.items as typeof task.items
  task.answeredQuestions = initialPlan.answered
  const view = rtl.render(
    <StepPage document={document} state={stepState(task, document, { now: AT })} mode="live" />,
  )
  expect(view.getByTestId("step-quiet").textContent).toContain(
    "The Plan opens here when it is ready.",
  )
  expect(view.queryByText("Being written")).toBeNull()
  const decidedMarkdown = `${initialPlan.body}\n## Decided with you\n\nUse the existing API.\n`
  task.answeredQuestions = [
    {
      id: "q-initial",
      number: 1,
      question: "Which API?",
      choice: "The existing API",
      at: AT,
      via: "app",
    },
  ]
  const decided = { ...document, markdown: decidedMarkdown, ...pageOf(decidedMarkdown) }
  view.rerender(
    <StepPage document={decided} state={stepState(task, decided, { now: AT })} mode="live" />,
  )
  expect(view.getByTestId("step-quiet")).toBeTruthy()
  const markdown = initialPlan.body.replace(
    "## Summary\n\n",
    "## Summary\n\nThe command prints the package version.\n\n",
  )
  const written = { ...document, markdown, ...pageOf(markdown) }
  view.rerender(
    <StepPage document={written} state={stepState(task, written, { now: AT })} mode="live" />,
  )
  expect(view.queryByTestId("step-quiet")).toBeNull()
  expect(view.getByText("The command prints the package version.")).toBeTruthy()
  expect(view.queryByRole("heading", { name: "Done means" })).toBeNull()
  expect(view.queryByRole("heading", { name: "Approach" })).toBeNull()
  expect(view.queryByText("Being written")).toBeNull()
})
test("a scaffold-only Plan keeps the actual request in a calm preparation surface", () => {
  const { task, document } = startupDocument()
  const view = rtl.render(
    <StepPage document={document} state={stepState(task, document, { now: AT })} mode="live" />,
  )
  expect(view.getByTestId("plan-preparing").textContent).toContain(startupRequest)
  expect(view.container.textContent).not.toContain("Not written yet")
  expect(view.container.textContent).not.toContain("is preparing")
  expect(view.queryByTestId("needs-index")).toBeNull()
})

test("current Your request scaffold preserves exact saved words in a collapsed pending disclosure", () => {
  const { task, document } = startupDocument(
    startupMarkdown.replace("## Problem", "## Your request"),
  )
  task.request = "First line with `code`\n\n  Indented <literal> text\nLast line."
  const state = stepState(task, document, { now: AT })
  expect(state.preparing?.request).toBe(task.request)
  const view = rtl.render(<StepPage document={document} state={state} mode="live" />)
  expect(view.getByRole("heading", { name: "Draft" })).toBeTruthy()
  expect(view.container.textContent).toContain("The Plan opens here when it is ready.")
  const request = view.getByTestId("original-request")
  expect(request.querySelector("details")?.open).toBe(false)
  expect(request.querySelector("pre")?.textContent).toBe(task.request)
  expect(request.querySelector("literal")).toBeNull()
  expect(view.queryByTestId("step-summary")).toBeNull()
})
test("actual partial Plan content immediately replaces preparation without suppressing its first paragraph", () => {
  const { task, document } = startupDocument()
  const view = rtl.render(
    <StepPage document={document} state={stepState(task, document, { now: AT })} mode="live" />,
  )
  expect(view.getByTestId("plan-preparing")).toBeTruthy()
  const markdown = startupMarkdown.replace(
    `> ${startupRequest}`,
    `Teams loses pending questions when its process restarts.\n\n> ${startupRequest}`,
  )
  const written = { ...document, markdown, ...pageOf(markdown) }
  view.rerender(
    <StepPage document={written} state={stepState(task, written, { now: AT })} mode="live" />,
  )
  expect(view.queryByTestId("plan-preparing")).toBeNull()
  expect(view.getByText("Teams loses pending questions when its process restarts.")).toBeTruthy()
  expect(view.container.textContent).not.toContain("Not written yet")
})
test("the Plan while it asks never invents an index target for a genuine question owned by Your turn", () => {
  const task = stepTask("asking")
  const document = stepDocumentOf(task, "plan")
  if (!document) throw new Error("the fixture needs its Plan document")
  const state = stepState(task, document, { now: AT })
  expect(state.needs.entries).toEqual([])
  const view = rtl.render(<StepPage document={document} state={state} mode="live" />)
  expect(view.queryByTestId("needs-index")).toBeNull()
})
test("a Plan file that exists but is still empty shows the being-written state, not a blank page", () => {
  const task = stepTask("plan")
  const written = stepDocumentOf(task, "plan")
  if (!written) throw new Error("the fixture needs its Plan document")
  for (const markdown of ["", "\n  \n"]) {
    const document = { ...written, file: "01-plan.md", markdown, ...pageOf(markdown) }
    const view = rtl.render(
      <StepPage document={document} state={stepState(task, document, { now: AT })} mode="live" />,
    )
    const quiet = view.getByTestId("step-quiet")
    expect(quiet.getAttribute("data-kind")).toBe("writing")
    expect(quiet.querySelector("h1")?.textContent).toBe("Writing the Plan")
    expect(view.queryByTestId("step-page")).toBeNull()
    view.unmount()
  }
  // A Plan with words in it is the page, not the quiet state.
  const view = rtl.render(
    <StepPage document={written} state={stepState(task, written, { now: AT })} mode="live" />,
  )
  expect(view.queryByTestId("step-quiet")).toBeNull()
  expect(view.getByTestId("step-page")).toBeTruthy()
})
test("managed Markdown marks name the passages and diagrams once from their actual source", async () => {
  const markdown =
    "# A connected question flow\n\n## Problem\n\nAn authored problem is already present.\n\n```mermaid\nflowchart LR\nTeams-->Slack\n```\n"
  const { task, document } = startupDocument(markdown)
  const live = {
    mark: mock(),
    markSource: markdown,
    theme: "light",
    busy: false,
  } as unknown as import("../../src/ui/step-page/live.ts").StepLive
  const view = rtl.render(
    <StepPage
      document={document}
      state={stepState(task, document, { now: AT })}
      mode="live"
      live={live}
    />,
  )
  // The comment gutters are gone: marking is by selection, which the quick field answers.
  expect(view.queryByRole("button", { name: "Give feedback on this block" })).toBeNull()
  expect(view.queryByRole("button", { name: /Give feedback on this diagram/ })).toBeNull()
  const sources = [...view.container.querySelectorAll("[data-comment-source]")].map((node) =>
    node.getAttribute("data-comment-source"),
  )
  expect(sources).toEqual([
    "## Problem",
    "An authored problem is already present.",
    "```mermaid flowchart LR Teams-->Slack ```",
  ])
  expect(new Set(sources).size).toBe(sources.length)
})

test("a step's page title is the step's question, whatever the document's own title", () => {
  const { task, document } = startupDocument(
    "# Count lines with `--lines`\n\n## Problem\n\nThe CLI counts words only.\n",
  )
  const view = rtl.render(
    <StepPage document={document} state={stepState(task, document, { now: AT })} mode="live" />,
  )
  const title = view.getByRole("heading", { level: 1 })
  expect(title.textContent).toBe("Plan")
  expect(view.queryByRole("heading", { level: 1, name: /Count lines with/ })).toBeNull()
})

test("App task cards carry the objective and the Done when lines, in the App only", () => {
  const task = stepTask("implement")
  const first = task.timeline?.slices[0]?.tasks[0]
  if (!task.timeline || !first) throw new Error("the fixture needs a task card")
  first.objective = "A task-only objective"
  first.dod = ["First complete outcome", "Second complete outcome"]
  task.evidence = ["task-check.txt", "another-check.txt"]
  task.verification = [
    {
      n: 1,
      result: "pass",
      judge: "fixture helper",
      verdicts: [
        {
          verdict: "PASS",
          kind: "check",
          subject: first.id,
          text: "Saved output: `evidence/task-check.txt`; `records/not-saved.txt`",
        },
        {
          verdict: "PASS",
          kind: "check",
          subject: "another-task",
          text: "Saved output: `evidence/another-check.txt`",
        },
      ],
    },
  ]
  task.timeline.notes = [
    {
      task: first.id,
      kind: "tactical",
      text: "Recorded task note",
      line: 1,
    },
  ]
  const document = stepDocumentOf(task, "implement")
  if (!document) throw new Error("the fixture needs its Implement document")
  const state = stepState(task, document, { mode: "live", now: AT })
  const card = state.implement?.slices[0]?.cards?.[0]
  expect(card?.objective).toBe("A task-only objective")
  // Done when: the card's lines, the verify command last; notes and evidence are the agents' file's.
  expect(card?.dod.slice(0, 2)).toEqual(["First complete outcome", "Second complete outcome"])
  for (const mode of ["plain"] as const) {
    const shared = stepState(task, document, { mode, now: AT })
    expect(shared.implement?.slices[0]?.cards).toBeUndefined()
    expect(JSON.stringify(shared)).not.toContain("A task-only objective")
  }
})

describe("each step is its document, with the live parts in place", () => {
  test("a Plan with a ready Now card moves its index, decision controls and approval there", () => {
    const task = stepTask("plan")
    const doc = stepDocumentOf(task, "plan")
    if (doc === null) throw new Error("missing Plan document")
    const view = rtl.render(
      <PlanNowContext value={true}>
        <StepPage
          document={doc}
          state={stepState(task, doc, { mode: "live", now: AT })}
          mode="live"
        />
      </PlanNowContext>,
    )
    expect(view.queryByTestId("needs-index")).toBeNull()
    expect(view.queryByTestId("approve-plan")).toBeNull()
    expect(view.queryByRole("button", { name: "Agree" })).toBeNull()
    expect(view.queryByRole("button", { name: "Review in Your turn" })).toBeNull()
    expect(view.queryByText("Your call")).toBeNull()
    expect(view.queryByTestId("decide")).toBeNull()
  })
  test("documentary engineering proposals have no per-decision vote in an approved readonly Plan", () => {
    const task = stepTask("plan")
    task.stage = "implement"
    task.items = task.items?.map((item) =>
      item.kind === "decision" ? { ...item, call: undefined, uncounted: true } : item,
    )
    const doc = stepDocumentOf(task, "plan")
    if (!doc) throw new Error("missing Plan document")
    const state = stepState(task, doc, { mode: "live", now: AT })
    expect(
      Object.values(state.plan?.decisions ?? {}).every((card) => card.documentary === true),
    ).toBe(true)
    const view = rtl.render(<StepPage document={doc} state={state} mode="live" />)
    expect(view.queryByText("Your call")).toBeNull()
    expect(view.queryByRole("button", { name: "Review in Your turn" })).toBeNull()
    expect(view.queryByTestId("decide")).toBeNull()
  })

  test("proposed Done means with no questions are documentary in every reader mode", () => {
    const task = stepTask("asking")
    task.question = null
    task.items = task.items?.map((item) =>
      item.kind === "done"
        ? {
            ...item,
            children: item.children?.slice(0, 3).map((point) => ({
              ...point,
              state: "open" as const,
              answer: undefined,
              why: "Keep the published agent available while its draft changes.",
              answers: { options: [] },
            })),
          }
        : item,
    )
    const doc = stepDocumentOf(task, "plan")
    if (!doc) throw new Error("missing Plan document")
    for (const mode of ["live", "plain"] as const) {
      const state = stepState(task, doc, { mode, now: AT })
      expect(state.needs.entries).toEqual([])
      expect(state.headings["Done means"]?.side).toBeUndefined()
      expect(state.decided?.points.every((point) => point.documentary) ?? true).toBe(true)
      expect(state.decided?.points.every((point) => point.options.length === 0) ?? true).toBe(true)
      const view = rtl.render(<StepPage document={doc} state={state} mode={mode} />)
      expect(view.container.textContent).toContain("The Builder runs on main")
      expect(view.container.querySelector('[data-who="you"]')).toBeNull()
      expect(view.queryByTestId("needs-index")).toBeNull()
      expect(view.container.textContent).not.toContain("confirmed")
      expect(view.container.textContent).not.toContain("Waits for an answer")
      view.unmount()
    }
  })

  test("the Plan's recorded Done means stays readable once the build hides its live items", () => {
    const task = stepTask("implement")
    task.items = task.items?.filter((item) => item.step !== "plan")
    const doc = stepDocumentOf(task, "plan")
    if (doc === null) throw new Error("missing Plan document")
    const view = rtl.render(
      <StepPage
        document={doc}
        state={stepState(task, doc, { mode: "live", now: AT })}
        mode="live"
      />,
    )
    const done = view.getByTestId("step-page")
    expect(done.textContent).toContain("The Builder runs on main")
    expect(done.textContent).toContain("A published agent is edited without touching the live one")
    expect(done.textContent).toContain("Every call uses the signed-in person's org")
    expect(done.textContent).toContain("builder-stg-01 is gone")
  })

  test("Plan's preview opens in a card, then the full artifact viewer with zoom, then returns to the Plan", async () => {
    const { view, world } = open("plan")
    const root = await page(view)
    // The row that names the screen carries the age and Open in card; the slot holds the picture.
    const row = rtl.within(root).getByTestId("artifact-slot").closest(".gal") as HTMLElement
    await rtl.waitFor(() => expect(row.textContent).toContain("Updated just now"))
    const toCard = () =>
      rtl.within(row).getByRole("button", { name: /^Open .+ in card$/ }) as HTMLButtonElement
    await rtl.waitFor(() => expect(toCard().disabled).toBe(false))
    rtl.fireEvent.click(toCard())
    const card = await view.findByTestId("artifact-preview-overlay")
    rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Open full size" }))
    const artifact = await view.findByTestId("artifact-page")
    expect(view.queryByTestId("artifact-page-fullscreen")).toBeNull()
    expect(window.location.hash).toContain("artifacts%2Fbuilder-editor.html")
    // The Comment mode and its spot composer left with the Feedback tab: a click on a spot opens QuickAsk.
    expect(rtl.within(artifact).queryByTestId("artifact-comment-mode")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Zoom in" }))
    expect(view.getByTestId("artifact-zoom").textContent).toBe("125%")
    await rtl.waitFor(() => expect(world.named("artifactPage").length).toBeGreaterThan(1))
    rtl.fireEvent.click(view.getByRole("button", { name: "Back to the Plan" }))
    expect(await page(view)).toBeTruthy()
  })

  test("a page has no Look here band, whatever the document says: risk, doubt and prerequisites", () => {
    const task = stepTask("plan")
    const written = stepDocumentOf(task, "plan")
    if (!written) throw new Error("The fixture needs its Plan document")
    const markdown = `${written.markdown}\n### A forged event\n\nReject it.\n\n## Before the build\n\n| # | Prerequisite | Met by | Status |\n|---|---|---|---|\n| P2 | Provide the staging account | You | missing |\n`
    const doc = { ...written, markdown, ...pageOf(markdown) }
    const view = rtl.render(
      <StepPage
        document={doc}
        cut={{ name: doc.file, role: "plan", ...splitSections(markdown, []) }}
        state={stepState(task, doc, { mode: "live", now: AT })}
        mode="live"
      />,
    )
    expect(view.queryByTestId("look-here")).toBeNull()
    expect(view.queryByTestId("look-line")).toBeNull()
    expect(view.getByTestId("step-core").textContent).toContain("A forged event")
  })

  test("a diagram on a step page is a thumbnail that opens fitted to the screen, with zoom", async () => {
    const task = stepTask("plan")
    const written = stepDocumentOf(task, "plan")
    if (!written) throw new Error("The fixture needs its Plan document")
    const markdown = `${written.markdown}\n## Diagrams\n\n\`\`\`mermaid\nflowchart LR\n  a --> b\n\`\`\`\n`
    const doc = { ...written, markdown, ...pageOf(markdown) }
    const view = rtl.render(
      <StepPage
        document={doc}
        cut={{ name: doc.file, role: "plan", ...splitSections(markdown, []) }}
        state={stepState(task, doc, { mode: "live", now: AT })}
        mode="live"
      />,
    )
    const thumbnail = await rtl.waitFor(() => {
      const found = view.container.querySelector<HTMLElement>(
        '.sp-diagram .visual[data-enlarge="true"]',
      )
      if (found === null) throw new Error("not drawn yet")
      return found
    })
    // No zoom bar and no tab stop of its own: Enlarge is the one control, and a click opens the zoom view.
    expect(thumbnail.querySelector(".visual-bar")).toBeNull()
    expect(thumbnail.hasAttribute("tabindex")).toBe(false)
    rtl.fireEvent.click(rtl.within(thumbnail).getByRole("button", { name: "Enlarge the diagram" }))
    await rtl.waitFor(() =>
      expect(document.querySelector('[data-testid="diagram-fullscreen"]')).not.toBeNull(),
    )
    expect(rtl.within(document.body).getByRole("button", { name: "Zoom in" })).toBeTruthy()
  })

  test("the needs index is gone: nothing draws it, whatever waits", async () => {
    const { view } = open("implement")
    const root = await page(view)
    expect(rtl.within(root).queryByTestId("needs-index")).toBeNull()
  })
})

test("closed App documents keep read-only command copying without gutter write controls", () => {
  const { task, document } = startupDocument(
    "# A connected question flow\n\n## How to try it\n\n1. Run the local check: `bun test`\n",
  )
  task.archived = true
  const copy = mock()
  const quote = mock()
  const live = {
    copy,
    quote,
    theme: "light",
    busy: false,
  } as unknown as import("../../src/ui/step-page/live.ts").StepLive
  const view = rtl.render(
    <StepPage
      document={document}
      state={stepState(task, document, { now: AT })}
      mode="live"
      live={live}
    />,
  )
  expect(view.queryByRole("button", { name: "Give feedback on this block" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy" }))
  expect(copy).toHaveBeenCalledWith("bun test", "Copied the command")
  expect(quote).not.toHaveBeenCalled()
})

describe("plain", () => {
  const render = (step: "plan" | "implement" | "verify", mode: "plain") => {
    const task = stepTask(step)
    const doc = stepDocumentOf(task, step)
    if (doc === null) throw new Error("no document")
    return rtl.render(
      <StepPage document={doc} state={stepState(task, doc, { mode, now: AT })} mode={mode} />,
    )
  }

  test("plain: the document as GitHub reads it, the fallbacks in place", () => {
    const plan = render("plan", "plain")
    const root = plan.getByTestId("step-page")
    expect(root.dataset.mode).toBe("plain")
    expect(root.textContent).toContain("Waits for Max's approval.")
    expect(root.textContent).toContain("Who counts as staff on staging?")
    expect(root.textContent).not.toContain("ql:")
    expect(plan.queryByTestId("approve-plan")).toBeNull()
  })
})

// ── Copy and Sections stand beside every step's title ──

describe("the step title's Copy menu and Sections", () => {
  test("Sections uses the current document's exact anchor, real heading or title", async () => {
    const task = stepTask("plan")
    const doc = stepDocumentOf(task, "plan")
    if (!doc) throw new Error("Missing Plan fixture")
    const fake = document.createElement("aside")
    fake.innerHTML = '<h2 id="bd-sec-special-status">Special status</h2>'
    document.body.prepend(fake)
    const view = rtl.render(
      <div className="sp-page">
        <h1>Plan</h1>
        <StepTools
          doc={{
            ...doc,
            markdown:
              "# Plan\n\n## Summary\n\nText.\n\n## Special status\n\nText.\n\n## Exact section\n\nText.",
          }}
          cut={null}
          live={undefined}
        />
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
    ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
      static supports = () => true
    }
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
      <StepPage
        document={written}
        cut={{ name: written.file, role: step, ...splitSections(written.markdown, []) }}
        state={stepState(task, written, { mode: "live", now: AT })}
        mode="live"
        {...(stepLive !== undefined ? { live: stepLive } : {})}
      />,
    )
  }

  const items = () => rtl.screen.getAllByRole("menuitem")
  const names = () => items().map((item) => item.querySelector("b")?.textContent)

  test("the Plan's Copy menu holds five items, and Copy branch name copies the branch", async () => {
    const stepLive = live({ branch: "dev", forAgent: "Continue the task", planExport: true })
    const view = pageOfStep("plan", stepLive)
    const row = view.container.querySelector(".bd-gist-title-row") as HTMLElement
    expect(row.querySelector("h1")?.textContent).toBe("Plan")
    const copy = rtl.within(row).getByRole("button", { name: "Copy document" })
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
    const row = view.container.querySelector(".bd-gist-title-row") as HTMLElement
    const sections = rtl.within(row).getByRole("button", { name: "On this page" })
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
