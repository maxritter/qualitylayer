// The page of a stop as the App draws it: the drawn page at its full length with QualityLayer's own rows
// under it, or the same as a plain document; and the decision a factory's own stage takes in the header.

import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test"
import type { ExportInput } from "../../src/core/export/types.ts"
import type { StageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { KEPT_RED, RED_ON_BASE } from "../../src/core/stop/facts-words.ts"
import { unopenedVersion, versionMark } from "../../src/core/stop/page-stamp.ts"
import type { StopPage as DrawnStop, ProofRow, StopView } from "../../src/core/stop/types.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import type { Api, TaskDetail } from "../../src/ui/api.ts"
import type { ArtifactHostValue } from "../../src/ui/artifact/ArtifactPreview.tsx"
import type { QuickAskMark } from "../../src/ui/quick-ask/store.ts"
import type { StepLive } from "../../src/ui/step-page/live.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepTask } from "../helpers/stepPageFixture.ts"

const rtl = await mountDom()
const { copyRows, factButton, loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { StagePage } = await import("../../src/ui/steps/StagePage.tsx")
const { followIntent } = await import("../../src/ui/steps/stop/component-intent.ts")
const { StageDecision } = await import("../../src/ui/steps/stop/StageDecision.tsx")
const { stageView } = await import("../../src/ui/steps/stage-view.ts")
const { noteSeenPage, seenAtGate } = await import("../../src/ui/steps/stop/seen-page.ts")
const { useQuickAskMark } = await import("../../src/ui/quick-ask/store.ts")
const { StopFactsLine } = await import("../../src/ui/steps/stop/StopFactsLine.tsx")
const { stepDocumentOf } = await import("../../src/ui/step-page/document.ts")
const { useDrawnPage } = await import("../../src/ui/steps/stop/use-drawn-page.ts")
const { shareApi } = await import("../../src/ui/api-share.ts")
const { previewCache } = await import("../../src/ui/artifact/preview-cache.ts")

// The test DOM measures nothing: a page is drawn once its column has a width.
const measured = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 900,
  })
})
afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
  localStorage.clear()
})
afterAll(() => {
  if (measured) Object.defineProperty(HTMLElement.prototype, "clientWidth", measured)
  else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth")
  unmountDom(rtl)
})

const rows: ProofRow[] = [
  {
    point: 1,
    title: "No request is lost",
    how: "A load test sends a million requests.",
    state: "proven",
    words: "passed",
    evidence: [{ file: "evidence/load.txt", kind: "output" }],
  },
  {
    point: 2,
    title: "The invoice reads well",
    how: "Send yourself one.",
    state: "yours",
    words: "you check it",
    evidence: [],
  },
]
const page = (patch: Partial<DrawnStop> = {}): DrawnStop => ({
  name: "page-verify",
  file: "artifacts/page-verify.html",
  revision: "r1",
  drawnAt: 1,
  older: null,
  changedSinceApproval: false,
  compare: false,
  ...patch,
})
const stop = (patch: Partial<StopView> = {}): StopView => ({
  stop: "verify",
  gate: "final",
  ask: null,
  state: "open",
  page: null,
  facts: {
    points: { proven: 1, total: 2, failed: 0, yours: 1 },
    checks: { passed: 3, failed: 0 },
    notRun: [],
    red: [],
    moved: false,
    words: "1 of 2 proven, all checks passed",
  },
  proof: rows,
  ...patch,
})

/** What ran: the list behind `All checks passed`. */
const LANES = [
  { id: "checks", label: "Project checks", state: "done", result: "3 passed" },
] as never

const PLAN = "artifacts/page-plan.html"
const HTML = "<!doctype html><main><h1>Built</h1></main>"

function show(view: StopView, patch: Partial<TaskDetail> = {}, api?: Api) {
  const live = {
    theme: "light",
    dir: "/repo/task",
    busy: false,
    copy: mock(),
    answer: mock(),
    loadArtifact: async () => "",
    loadEvidence: async () => ({}),
    loadRecord: mock(async (name: string) => `output of ${name}`),
  } as unknown as StepLive
  const load = mock(async () => HTML)
  const host = { artifacts: [], load, open: mock(), theme: "light" } as ArtifactHostValue
  const draw = (at: StopView) => {
    const task: TaskDetail = {
      ...stepTask("verify"),
      verifyMode: "yours",
      stops: { verify: at },
      ...patch,
    }
    const seen = stageView(task, "verify")
    if (seen === null) throw new Error("Verify has a stage")
    return (
      <StagePage
        task={task}
        view={seen}
        document={stepDocumentOf(task, "verify")}
        sections={null}
        answers={{}}
        host={host}
        live={live}
        api={api}
        reload={mock()}
      />
    )
  }
  const shown = rtl.render(draw(view), { wrapper: TaskBars })
  return { shown, live, load, again: (next: StopView) => shown.rerender(draw(next)) }
}

/** What Copy as Markdown puts on the clipboard. */
async function copied(): Promise<string> {
  const writeText = mock(async (_text: string) => undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  const [markdown] = await copyRows(rtl)
  rtl.fireEvent.click(markdown as HTMLElement)
  await rtl.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
  // The menu is gone before it is asked for again.
  await rtl.waitFor(() => expect(rtl.screen.queryByRole("menu")).toBeNull())
  return writeText.mock.calls[0]?.[0] ?? ""
}

describe("a stop with a drawn page", () => {
  test("shows the page and, right under it, the rows QualityLayer keeps", async () => {
    const { shown } = show(stop({ page: page() }))
    const frame = await shown.findByTestId("artifact-page-frame")
    const proof = shown.getByTestId("stop-proof")
    expect(shown.getByTestId("stop-page").nextElementSibling).toBe(proof)
    expect(frame).toBeTruthy()
    expect(proof.querySelector("h2")?.textContent).toBe("How it was proven")
    expect(shown.queryByTestId("stop-document")).toBeNull()
  })

  /** Output is folded, and read only once somebody opens it. */
  const unfold = (dialog: Element) => {
    for (const fold of dialog.querySelectorAll("details")) {
      fold.open = true
      rtl.fireEvent(fold, new Event("toggle"))
    }
  }

  test("a row opens what was recorded for it, and says so when nothing was", async () => {
    const { shown, live } = show(stop({ page: page() }))
    await shown.findByTestId("artifact-page-frame")
    rtl.fireEvent.click(shown.getByRole("button", { name: /No request is lost/ }))
    const dialog = await rtl.screen.findByTestId("proof-dialog")
    expect(live.loadRecord).not.toHaveBeenCalled()
    unfold(dialog)
    await rtl.waitFor(() => expect(dialog.textContent).toContain("output of load.txt"))
    expect(live.loadRecord).toHaveBeenCalledTimes(1)
    expect(dialog.textContent).toContain("A load test sends a million requests.")
    rtl.fireEvent.keyDown(dialog, { key: "Escape" })
    await rtl.waitFor(() => expect(rtl.screen.queryByTestId("proof-dialog")).toBeNull())
    rtl.fireEvent.click(shown.getByRole("button", { name: /The invoice reads well/ }))
    expect((await rtl.screen.findByTestId("proof-dialog")).textContent).toContain(
      "No picture or output was recorded",
    )
  })

  test("a result opens step by step: what was tried, what had to come out, how it ran", async () => {
    const evidence = [{ file: "records/output-1.txt", kind: "output" as const }]
    const step = { expected: "It is counted once", evidence, ran: "Run by a script" }
    const steps = [
      { ...step, id: "A1", action: "Send a request twice" },
      { ...step, id: "A2", action: "Send it a third time", ran: "Run by an agent, for real" },
    ]
    const [first] = rows
    if (first === undefined) throw new Error("no rows")
    const { shown, live } = show(stop({ page: page(), proof: [{ ...first, evidence, steps }] }))
    await shown.findByTestId("artifact-page-frame")
    rtl.fireEvent.click(shown.getByRole("button", { name: new RegExp(first.title) }))
    const dialog = await rtl.screen.findByTestId("proof-dialog")
    unfold(dialog)
    const items = rtl.within(dialog).getAllByRole("listitem")
    expect(items.map((item) => item.querySelector(".stop-step-do")?.textContent)).toEqual([
      "Send a request twice",
      "Send it a third time",
    ])
    expect(items[0]?.textContent).toContain("Run by a script")
    expect(items[1]?.textContent).toContain("Run by an agent, for real")
    // What shows both steps stands once.
    expect(items.map((item) => item.querySelectorAll("pre").length)).toEqual([1, 0])
    await rtl.waitFor(() => expect(live.loadRecord).toHaveBeenCalledTimes(1))
  })

  test("is read again for a new version of it, never for a new result under it", async () => {
    const { shown, load, again } = show(stop({ page: page() }))
    await shown.findByTestId("artifact-page-frame")
    const reads = load.mock.calls.length
    again(stop({ page: page(), facts: null, proof: rows.slice(0, 1) }))
    expect(shown.getAllByTestId("artifact-page-frame")).toHaveLength(1)
    expect(shown.queryByTestId("stop-facts")).toBeNull()
    again(stop({ page: page({ revision: "r2" }) }))
    await rtl.waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(reads))
  })

  test("a decision names the version on the screen, not the newest the task knows", async () => {
    const [read, newer] = ["a".repeat(64), "b".repeat(64)]
    const task = { ...stepTask("verify"), gate: { target: "final" } } as unknown as TaskDetail
    const { shown, load, again } = show(stop())
    expect(seenAtGate(task)).toEqual({ pageDigest: null })
    load.mockImplementation(async () => `${HTML}${versionMark(read)}`)
    again(stop({ page: page({ revision: read }) }))
    await shown.findByTestId("artifact-page-frame")
    await rtl.waitFor(() => expect(seenAtGate(task)).toEqual({ pageDigest: read }))
    // The newer version is there, laid out behind the one the person reads.
    load.mockImplementation(async () => `${HTML}${versionMark(newer)}`)
    again(stop({ page: page({ revision: newer }) }))
    await rtl.waitFor(() => expect(shown.getAllByTestId("artifact-page-frame")).toHaveLength(2))
    expect(seenAtGate(task)).toEqual({ pageDigest: read })
  })

  test("Copy and a file give the version on the screen, not the newest the task knows", async () => {
    const titled = (words: string) => `<!doctype html><main><h1>${words}</h1></main>`
    const exportFile = mock(async (_input: ExportInput) => ({ name: "", type: "", base64: "" }))
    const check = spyOn(shareApi, "check").mockResolvedValue({})
    const { shown, load, again } = show(stop(), {}, { exportFile } as unknown as Api)
    load.mockImplementation(async () => titled("First version"))
    again(stop({ page: page() }))
    await shown.findByTestId("artifact-page-frame")
    await rtl.waitFor(async () => expect(await copied()).toContain("# First version"))
    // The newer version is there, laid out behind the one the person reads.
    load.mockImplementation(async () => titled("Second version"))
    const reads = load.mock.calls.length
    again(stop({ page: page({ revision: "r2" }) }))
    await rtl.waitFor(() => expect(shown.getAllByTestId("artifact-page-frame")).toHaveLength(2))
    // Read for the frame, and not once more for the tools.
    expect(load.mock.calls.length).toBe(reads + 1)
    expect(await copied()).toContain("# First version")
    rtl.fireEvent.click(shown.getByRole("button", { name: "Share" }))
    rtl.fireEvent.click(await rtl.screen.findByRole("radio", { name: "File" }))
    rtl.fireEvent.click(await rtl.screen.findByRole("radio", { name: /PDF/ }))
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Export PDF" }))
    await rtl.waitFor(() => expect(exportFile).toHaveBeenCalledTimes(1))
    expect(exportFile.mock.calls[0]?.[0].pages[0]?.html).toContain("First version")
    check.mockRestore()

    const behind = shown.getAllByTestId("artifact-page-frame")[1] as HTMLIFrameElement
    const data = { type: "ql:artifact", kind: "layout", size: { width: 900, height: 700 } }
    const said = new MessageEvent("message", { origin: "null", data })
    Object.defineProperty(said, "source", { value: behind.contentWindow })
    rtl.act(() => void window.dispatchEvent(said))
    await rtl.waitFor(async () => expect(await copied()).toContain("# Second version"))
  })

  test("Compare is there only when an earlier copy was kept, and an old page says it is old", async () => {
    const { shown, again } = show(stop({ page: page() }))
    await shown.findByTestId("artifact-page-frame")
    expect(shown.queryByTestId("stop-quiet")).toBeNull()
    again(stop({ page: page({ older: ["src/a.ts"] }) }))
    expect(shown.getByTestId("stop-quiet").textContent).toContain("older than the code: 1 file")
  })
})

describe("a page that does not open", () => {
  test("gives way to the document, and the decision says which of the two was read", async () => {
    const version = "a".repeat(64)
    const task = { ...stepTask("verify"), gate: { target: "final" } } as unknown as TaskDetail
    const { shown, load, again } = show(stop())
    load.mockImplementation(async () => {
      throw new Error("The server is not there")
    })
    again(stop({ page: page({ revision: version }) }))
    expect((await shown.findByTestId("stop-quiet")).textContent).toContain("did not open")
    expect(shown.getAllByTestId("stop-document")).toHaveLength(1)
    expect(shown.getAllByRole("heading", { name: "How it was proven" })).toHaveLength(1)
    expect(shown.queryByText("This page didn't open")).toBeNull()
    await rtl.waitFor(() =>
      expect(seenAtGate(task)).toEqual({ pageDigest: unopenedVersion(version) }),
    )
    // Copy gives the document the person reads here.
    expect(await copied()).toContain("## Why")
    load.mockImplementation(async () => `${HTML}${versionMark(version)}`)
    rtl.fireEvent.click(shown.getByRole("button", { name: "Try again" }))
    await shown.findByTestId("artifact-page-frame")
    expect(shown.queryByTestId("stop-document")).toBeNull()
    await rtl.waitFor(() => expect(seenAtGate(task)).toEqual({ pageDigest: version }))
  })
})

describe("a page that opens and shows nothing", () => {
  const paints = (shown: ReturnType<typeof show>["shown"], state: string) => {
    const frame = shown.getByTestId("artifact-page-frame") as HTMLIFrameElement
    const said = new MessageEvent("message", { origin: "null", data: { type: "ql:paint", state } })
    Object.defineProperty(said, "source", { value: frame.contentWindow })
    rtl.act(() => void window.dispatchEvent(said))
  }
  test("gives way to the document until it shows", async () => {
    const version = "b".repeat(64)
    const task = { ...stepTask("verify"), gate: { target: "final" } } as unknown as TaskDetail
    const { shown, load, again } = show(stop())
    load.mockImplementation(async () => `${HTML}${versionMark(version)}`)
    again(stop({ page: page({ revision: version }) }))
    await shown.findByTestId("artifact-page-frame")
    paints(shown, "blank")
    expect(shown.getByTestId("stop-quiet").textContent).toContain("did not open")
    expect(shown.getAllByTestId("stop-document")).toHaveLength(1)
    expect(shown.queryByTestId("blank-page")).toBeNull()
    await rtl.waitFor(() =>
      expect(seenAtGate(task)).toEqual({ pageDigest: unopenedVersion(version) }),
    )
    paints(shown, "drawn")
    expect(shown.queryByTestId("stop-document")).toBeNull()
    await rtl.waitFor(() => expect(seenAtGate(task)).toEqual({ pageDigest: version }))
    // Another try loads the page anew.
    paints(shown, "blank")
    const before = shown.getByTestId("artifact-page-frame")
    rtl.fireEvent.click(shown.getByRole("button", { name: "Try again" }))
    expect(shown.getByTestId("artifact-page-frame")).not.toBe(before)
    expect(shown.queryByTestId("stop-document")).toBeNull()
  })
})

describe("Compare", () => {
  const names = () =>
    rtl.screen
      .getAllByRole("region")
      .map((side) => side.getAttribute("aria-label"))
      .filter((name) => name !== "How it was proven")

  test("names the copy it shows, and says when the approved one is missing", async () => {
    const kept: Record<string, string> = { approved: HTML, seen: HTML }
    const artifactRevision = mock(async (_where: unknown, _file: string, copy: string) => {
      const html = kept[copy]
      if (html === undefined) throw new Error("No earlier version of this page is kept.")
      return html
    })
    const api = {
      artifactRevision,
      artifactPage: async () => HTML,
      walkthrough: async () => ({}),
    } as unknown as Api
    const { shown } = show(
      stop({ page: page({ changedSinceApproval: true, compare: true }) }),
      {},
      api,
    )
    const compare = async () => {
      rtl.fireEvent.click(shown.getByRole("button", { name: "View the change" }))
      const dialog = await rtl.screen.findByTestId("stop-compare")
      await rtl.waitFor(() =>
        expect(rtl.within(dialog).getAllByTestId("artifact-page-frame")).toHaveLength(2),
      )
      return dialog
    }
    expect((await compare()).textContent).toContain("As you approved it")
    expect(names()).toEqual(["As you approved it", "Now"])
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: /Close/ }))
    await rtl.waitFor(() => expect(rtl.screen.queryByTestId("stop-compare")).toBeNull())
    delete kept.approved
    const dialog = await compare()
    expect(names()).toEqual(["As you sent it back", "Now"])
    expect(dialog.textContent).toContain("The version you approved could not be read.")
    expect(dialog.textContent).not.toContain("As you approved it")
  })
})

describe("a review of somebody's change", () => {
  const REVIEW = { type: "review", stage: "chat", gate: null, factoryRun: undefined } as const
  const record = {
    source: { kind: "branch", branch: "b", base: "main" },
    head: "9f3c2a1",
    took: "14 min",
    mine: false,
    points: [
      { id: "P1", text: "It logs in", state: "holds", how: "ran" },
      { id: "P2", text: "It resets", state: "fails", how: "ran", seen: "It answers 500." },
    ],
    findings: [],
    checks: [{ name: "bun test", result: "passed", detail: "418 tests" }],
    comment: null,
  }
  const reviewed = (host: Partial<ArtifactHostValue> = {}, patch: object = {}) => {
    const task = {
      ...stepTask("verify"),
      ...REVIEW,
      reviewOnly: { start: null, record: { ...record, ...patch }, progress: null },
      stops: { review: stop({ stop: "review", gate: null, page: page(), proof: [] }) },
    } as unknown as TaskDetail
    const seen = stageView(task, "verify")
    if (seen === null) throw new Error("A review has a stage")
    return rtl.render(
      <StagePage
        task={task}
        view={seen}
        document={null}
        sections={null}
        answers={{}}
        host={{ artifacts: [], load: async () => HTML, open: mock(), theme: "light", ...host }}
        live={undefined}
        api={{ artifactComment: mock() } as unknown as Api}
        reload={mock()}
      />,
      { wrapper: TaskBars },
    )
  }

  test("each count opens what stands behind it, and is plain text where nothing does", () => {
    const shown = reviewed()
    rtl.fireEvent.click(shown.getByRole("button", { name: /All checks/ }))
    expect(shown.getByTestId("stop-checks").textContent).toContain("418 tests")
    rtl.fireEvent.click(shown.getByRole("button", { name: /1 of 2/ }))
    expect(shown.queryByTestId("stop-checks")).toBeNull()
    expect(shown.getByTestId("stop-points").textContent).toContain("Does not hold")
    shown.unmount()
    const bare = reviewed({}, { points: [] })
    expect(bare.queryByRole("button", { name: /1 of 2/ })).toBeNull()
    expect(bare.getByTestId("task-facts").textContent).toContain("1 of 2")
  })

  test("words on its page go to the agent: no decision would take them along", async () => {
    const ask = {
      task: "p~t",
      mark: (): QuickAskMark => ({
        kind: "artifact",
        place: "Review",
        quote: "",
        at: { x: 0, y: 0 },
        context: async () => ({}) as never,
      }),
    }
    const field = async (shown: ReturnType<typeof rtl.render>) => {
      const frame = (await shown.findByTestId("artifact-page-frame")) as HTMLIFrameElement
      const box = { x: 1, y: 1, width: 9, height: 9 }
      const at = { ...box, quote: "Built", boxes: [box] }
      const data = { type: "ql:artifact", kind: "selection", ...at }
      const said = new MessageEvent("message", { origin: "null", data })
      Object.defineProperty(said, "source", { value: frame.contentWindow })
      rtl.act(() => void window.dispatchEvent(said))
      rtl.fireEvent.click(await shown.findByRole("button", { name: /Comment/ }))
      return openMark.result.current
    }
    const openMark = rtl.renderHook(() => useQuickAskMark())
    const mark = await field(reviewed({ ask }))
    expect(mark?.kind).toBe("artifact")
    expect(mark?.keep).toBeUndefined()
  })
})

describe("a stop without a drawn page", () => {
  test("shows the document with the same rows in place of its Done means", () => {
    const { shown } = show(stop())
    const document = shown.getByTestId("stop-document")
    expect(rtl.within(document).getByRole("heading", { name: "How it was proven" })).toBeTruthy()
    expect(document.textContent).not.toContain("Done means")
    expect(
      rtl.within(document).getAllByRole("button", { name: /reads well|is lost/ }),
    ).toHaveLength(2)
    expect(shown.queryByTestId("artifact-page-frame")).toBeNull()
  })

  test("says once that its page is being drawn, in the task's first row", () => {
    const now = Date.now()
    const signals = {
      agent: "claude-code",
      hook: { at: now, event: "PreToolUse", words: "writes the page" },
      tool: { at: now, words: "writes the page" },
      transcript: now,
      cli: null,
      question: null,
      process: "alive",
      end: null,
      agents: [],
    }
    const live = { signals, needs: [], question: null, refusal: null }
    const { shown } = show(stop(), {
      pageDue: { since: now },
      live: live as never,
      question: null,
      batch: undefined,
    } as Partial<TaskDetail>)
    expect(shown.getByTestId("task-facts").textContent).toContain("page is being drawn")
    expect(shown.getByTestId("step-page").textContent).not.toContain("being drawn")
    expect(shown.getByTestId("stop-document")).toBeTruthy()
  })

  test("a factory's own panel opens a file, jumps to a section and hands words to the agent", async () => {
    const rows = [{ field: "file", label: "File", format: "file" }]
    const panel = {
      component: "acme/plan-block/threats",
      componentDigest: "d1",
      title: "Threats",
      data: { where: { file: "src/gate.ts" } },
      render: { tier: 1, tree: [{ as: "key-rows", from: "/where", rows }] },
    }
    const openFile = mock(async () => ({}))
    const api = { openFile } as unknown as Api
    const { shown, live } = show(
      stop(),
      { pageBlocks: [{ surface: "verify", title: "Threats", view: panel }] as never },
      api,
    )
    const at = { panel: shown.getByTestId("stop-component"), title: "Threats" }
    rtl.fireEvent.click(rtl.within(at.panel).getByRole("button", { name: /gate\.ts/ }))
    expect(openFile).toHaveBeenCalledWith(stepTask("verify").id, "src/gate.ts", "open")

    const mark = mock()
    const host = { taskId: "t", api, live: { ...live, mark, markSource: "# Result" } }
    followIntent(host, { intent: "stage-feedback-note", text: "Why is this open?" }, at)
    expect(mark.mock.calls[0]?.[0]).toMatchObject({
      passage: { quote: "Why is this open?", section: "threats" },
      source: "# Result",
    })
    const rowsHeading = shown.getByRole("heading", { name: "How it was proven" })
    followIntent(host, { intent: "open-anchor", anchor: "done-means" }, at)
    expect(document.activeElement?.contains(rowsHeading)).toBe(true)
    followIntent(host, { intent: "open-anchor", anchor: "threats" }, at)
    expect(document.activeElement?.textContent).toBe("Threats")
  })

  test("before the build a panel's way to Done means leads to the agreement's own section", () => {
    document.body.innerHTML = `<div class="stop-document"><h2>Scope</h2><h2>How we prove it</h2><section></section></div>`
    const at = { panel: document.querySelector("section") as Element, title: "Threats" }
    const host = { taskId: "t", api: undefined, live: undefined }
    followIntent(host, { intent: "open-anchor", anchor: "done-means" }, at)
    expect(document.activeElement?.textContent).toBe("How we prove it")
  })

  test("an old task without any stop record is readable the same way", () => {
    const { shown } = show(stop(), { stops: undefined, stage: "shipped" })
    expect(shown.getByTestId("stop-document").textContent?.trim()).not.toBe("")
    expect(shown.queryByTestId("stop-facts")).toBeNull()
  })
})

describe("the page's own facts", () => {
  test("recorded screens can be compared with their designs, also when no proof names them", () => {
    const api = { walkthrough: mock(async () => ({})) } as unknown as Api
    const none = show(stop(), { evidence: ["notes.png"] }, api)
    expect(factButton("stop-screens")).toBeNull()
    none.shown.unmount()
    show(stop(), { evidence: ["screen-0a1b2c3d.png"] }, api)
    expect(factButton("stop-screens")).not.toBeNull()
  })
})

describe("the facts in the task's first row", () => {
  test("open one thing at a time under it, the checks among them", async () => {
    const answered = [
      { number: 1, question: "Where is it read?", choice: "In package.json", at: 1 },
    ] as unknown as NonNullable<TaskDetail["answeredQuestions"]>
    const walkthrough = mock(async () => ({ screens: [] }))
    const api = { walkthrough } as unknown as Api
    const { shown } = show(
      stop(),
      {
        evidence: ["screen-0a1b2c3d.png"],
        answeredQuestions: answered,
        verifyLanes: LANES,
      },
      api,
    )
    const press = (key: string) => rtl.fireEvent.click(factButton(key) as HTMLElement)
    press("decided-with-you")
    expect((await shown.findByTestId("decided-with-you")).textContent).toContain("In package.json")
    // The screens are read when they are asked for.
    expect(walkthrough).not.toHaveBeenCalled()
    press("stop-screens")
    expect(await shown.findByTestId("stop-screens")).toBeTruthy()
    expect(shown.queryByTestId("decided-with-you")).toBeNull()
    await rtl.waitFor(() => expect(walkthrough).toHaveBeenCalledTimes(1))
    rtl.fireEvent.click(shown.getByRole("button", { name: /All checks/ }))
    expect(await shown.findByTestId("stop-checks")).toBeTruthy()
    expect(shown.queryByTestId("stop-screens")).toBeNull()
    press("decided-with-you")
    expect(await shown.findByTestId("decided-with-you")).toBeTruthy()
    expect(shown.queryByTestId("stop-checks")).toBeNull()
  })
})

describe("while the Plan is written", () => {
  test("the person's answers stay readable, before there is a page", () => {
    const answered = [
      { number: 1, question: "Where is it read?", choice: "In package.json", at: 1 },
    ] as unknown as NonNullable<TaskDetail["answeredQuestions"]>
    const task = {
      ...stepTask("plan"),
      stage: "plan",
      gate: null,
      helpers: [],
      items: [],
      stops: {},
      answeredQuestions: answered,
    } as TaskDetail
    const seen = stageView(task, "01-plan.md")
    if (seen === null) throw new Error("The Plan has a stage")
    expect(seen.body).toBe("list")
    const shown = rtl.render(
      <StagePage
        task={task}
        view={seen}
        document={null}
        sections={null}
        answers={{}}
        host={{ artifacts: [], load: async () => "", open: mock(), theme: "light" }}
        live={undefined}
        api={undefined}
        reload={mock()}
      />,
      { wrapper: TaskBars },
    )
    rtl.fireEvent.click(factButton("decided-with-you") as HTMLElement)
    const decided = shown.getByTestId("decided-with-you")
    expect(decided.textContent).toContain("Where is it read?")
    expect(decided.textContent).toContain("In package.json")

    // Opened, it still is when the page was drawn for a while and the list is back.
    const drawn = (body: typeof seen.body) => (
      <StagePage
        task={task}
        view={{ ...seen, body }}
        document={null}
        sections={null}
        answers={{}}
        host={{ artifacts: [], load: async () => "", open: mock(), theme: "light" }}
        live={undefined}
        api={undefined}
        reload={mock()}
      />
    )
    shown.rerender(drawn("page"))
    shown.rerender(drawn("list"))
    expect(shown.getByTestId("decided-with-you").textContent).toContain("In package.json")
  })
})

describe("the line of facts", () => {
  test("draws everything a stop can say at once", () => {
    const facts = {
      points: { proven: 4, total: 6, failed: 1, yours: 1 },
      checks: { passed: 8, failed: 1 },
      notRun: [{ name: "Browser", why: "no Chrome" }],
      red: [
        { name: "lint", why: RED_ON_BASE },
        { name: "types", why: KEPT_RED },
      ],
      moved: true,
      words: "",
    }
    const line = rtl.render(<StopFactsLine facts={facts} behind={{}} />, { wrapper: TaskBars })
    const said = [...line.getByTestId("task-facts").querySelectorAll(":scope > [data-fact]")].map(
      (each) => each.textContent,
    )
    expect(said).toEqual([
      "4 of 6proven",
      "1 checkfailed",
      "1 checknot run",
      "1 checkred before this change",
      "1 checkkept red by you",
      "Code changedsince this was checked",
    ])
  })

  test("its checks open under the row and close again", () => {
    const { shown } = show(stop(), { verifyLanes: LANES })
    const checks = shown.getByRole("button", { name: /All checks/ })
    expect(shown.queryByTestId("stop-checks")).toBeNull()
    rtl.fireEvent.click(checks)
    expect(checks.getAttribute("aria-expanded")).toBe("true")
    expect(shown.getByTestId("stop-checks")).toBeTruthy()
    rtl.fireEvent.click(checks)
    expect(shown.queryByTestId("stop-checks")).toBeNull()
  })
})

// ── The decision of a factory's own stage ────────────────────────────────────

type Kind = "approve" | "publish"

function hold(kind: Kind): { run: ResolvedFactoryRun; hold: StageGateHold } {
  const def = {
    id: "check-in",
    kind,
    final: false,
    prompt: "Review the reproduction.",
    ...(kind === "publish" ? { action: "pr.create" } : {}),
  }
  const stage = {
    id: "reproduce",
    displayName: "Reproduce",
    surface: "stage",
    gates: { [def.id]: def },
  }
  const gate = { gateId: def.id, kind, state: "pending", revisionDigest: "rev-1" }
  const attempt = { attemptId: "att-1", stageId: stage.id, candidate: null, gates: [gate] }
  return {
    run: { runId: "run-1", revision: 3 } as unknown as ResolvedFactoryRun,
    hold: { stage, attempt, gate, def } as unknown as StageGateHold,
  }
}

function decide(kind: Kind, api: Partial<Record<keyof Api, unknown>>, patch: object = {}) {
  const reload = mock()
  const task = { id: "p~t", files: [], comments: [], ...patch } as unknown as TaskDetail
  const view = rtl.render(
    <StageDecision task={task} {...hold(kind)} api={api as unknown as Api} reload={reload} />,
  )
  return { view, reload }
}

describe("an own stage's decision", () => {
  const drawn = {
    stops: { reproduce: stop({ stop: "reproduce", page: page({ file: "artifacts/r.html" }) }) },
  }

  test("Approve carries the page the person read", async () => {
    const factoryGate = mock(async (..._args: unknown[]) => ({}))
    const { view } = decide("approve", { factoryGate }, drawn)
    noteSeenPage("p~t", "reproduce", "the version read")
    rtl.fireEvent.click(view.getByTestId("stage-gate-approve"))
    await rtl.waitFor(() => expect(factoryGate).toHaveBeenCalledTimes(1))
    noteSeenPage("p~t", "reproduce", undefined)
    expect(factoryGate.mock.calls[0]?.[1]).toMatchObject({
      expectedRevision: 3,
      decision: "approved",
      pageDigest: "the version read",
      gateKey: { attemptId: "att-1", gateId: "check-in", revisionDigest: "rev-1" },
    })
  })

  test("a request for changes needs words, or a comment made on the page", async () => {
    const factoryGate = mock(async (..._args: unknown[]) => ({}))
    const { view } = decide("approve", { factoryGate })
    rtl.fireEvent.click(view.getByTestId("stage-gate-changes"))
    const send = (await rtl.screen.findByTestId("stage-gate-send")) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    rtl.fireEvent.change(rtl.screen.getByLabelText("What should change in Reproduce?"), {
      target: { value: "Use the winter date." },
    })
    rtl.fireEvent.click(send)
    await rtl.waitFor(() => expect(factoryGate).toHaveBeenCalledTimes(1))
    expect(factoryGate.mock.calls[0]?.[1]).toMatchObject({
      decision: "changes-requested",
      remark: "Use the winter date.",
    })
    view.unmount()

    const made = { id: "c1", doc: "artifacts/r.html", quote: "", remark: "Not this", created: 1 }
    const withComment = decide("approve", { factoryGate }, { ...drawn, comments: [made] })
    const button = withComment.view.getByTestId("stage-gate-changes")
    expect(button.textContent).toBe("Request changes1")
    rtl.fireEvent.click(button)
    expect(((await rtl.screen.findByTestId("stage-gate-send")) as HTMLButtonElement).disabled).toBe(
      false,
    )
  })

  test("a refused decision says why, reads the task again and keeps the controls", async () => {
    const factoryGate = async () => {
      throw new Error("The page was redrawn while you were reading it.")
    }
    const { view, reload } = decide("approve", { factoryGate }, drawn)
    rtl.fireEvent.click(view.getByTestId("stage-gate-approve"))
    expect((await view.findByRole("alert")).textContent).toContain("redrawn")
    expect((view.getByTestId("stage-gate-approve") as HTMLButtonElement).disabled).toBe(false)
    expect(reload).toHaveBeenCalled()
  })

  test("a publication can be left, and offers no Approve", async () => {
    const factoryPublish = mock(async (..._args: unknown[]) => ({}))
    const { view } = decide("publish", { factoryPublish })
    expect(view.queryByTestId("stage-gate-approve")).toBeNull()
    rtl.fireEvent.click(view.getByTestId("stage-gate-leave"))
    await rtl.waitFor(() => expect(factoryPublish).toHaveBeenCalledTimes(1))
    expect(factoryPublish.mock.calls[0]?.[1]).toMatchObject({
      gateId: "check-in",
      outcome: "declined",
    })
  })
})

test("a stop's page opened again starts from the person's version", async () => {
  const cache = previewCache({}, "me")
  const open = () =>
    rtl.renderHook(() =>
      useDrawnPage({
        host: { load: (file) => cache.load(file, async () => "first"), cache },
        file: "page-plan.html",
        signal: "0",
        isReading: () => true,
      }),
    )
  const first = open()
  await rtl.waitFor(() => expect(first.result.current.shown?.html).toBe("first"))
  rtl.act(() => first.result.current.adopt("mine", { redraw: false }))
  first.unmount()
  expect(open().result.current.shown?.html).toBe("mine")
})

test("a comment on the Plan's page that nobody got is said in its row, and Edit has it", async () => {
  const { useEditNotes, pageKey } = await import("../../src/ui/artifact/edit/note-store.ts")
  const task: TaskDetail = {
    ...stepTask("plan"),
    stops: {
      plan: stop({ stop: "plan", gate: "plan", page: page({ name: "page-plan", file: PLAN }) }),
    },
  }
  const view = stageView(task, "01-plan.md")
  if (view === null) throw new Error("Plan has a stage")
  const notes = rtl.renderHook(() =>
    useEditNotes(pageKey({ scope: "task", id: task.id }, PLAN)),
  ).result
  const host = {
    ...{ artifacts: [], load: async () => HTML, open: mock(), theme: "light" },
    ask: { task: task.id, mark: mock() },
  } as unknown as ArtifactHostValue
  const props = {
    ...{ task, view, document: stepDocumentOf(task, "plan"), sections: null, answers: {} },
    ...{ host, live: undefined, api: {} as Api, reload: mock() },
  }
  const shown = rtl.render(<StagePage {...props} />, { wrapper: TaskBars })
  await shown.findByTestId("stop-edit")
  expect(factButton("unsent-comments")).toBeNull()
  const note = { id: "n1", text: "Shorter", files: [], variation: false, places: [] }
  rtl.act(() => notes.current.save(note))
  await rtl.waitFor(() => expect(factButton("unsent-comments")?.textContent).toContain("1 comment"))
  expect(factButton("unsent-comments")?.textContent).toContain("not sent")
  rtl.act(() => notes.current.clear())
  await rtl.waitFor(() => expect(factButton("unsent-comments")).toBeNull())
})
