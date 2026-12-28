import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ArtifactHistory } from "../../src/core/artifact/workspace.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { openLine } from "../helpers/sandboxPage.ts"

const rtl = await mountDom()
const { PersonalDetails } = await import("../../src/ui/artifacts/ArtifactFacts.tsx")
const { ArtifactProvenance } = await import("../../src/ui/artifacts/ArtifactProvenance.tsx")
const { ArtifactRoute } = await import("../../src/ui/artifacts/ArtifactRoute.tsx")
const { TerminalLayoutProvider, TERMINAL_LAYOUT_KEY } = await import(
  "../../src/ui/agent-window/layout.tsx"
)
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { RunDock } = await import("../../src/ui/agent-window/Dock.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { demoRun } = await import("../../src/ui/demo/agent-window.ts")

function FixtureAgent({ file }: { file: string }) {
  return (
    <>
      <p>Artifact agent: {file}</p>
      <RunDock taskAgent agentRunId={demoRun("running").id} agentScopeKey={file} />
    </>
  )
}
afterEach(() => {
  rtl.cleanup()
  localStorage.removeItem(TERMINAL_LAYOUT_KEY)
})
afterAll(() => unmountDom(rtl))

const history: ArtifactHistory = {
  current: { revision: "saved-content", updated: 1_792_000_020_000 },
  revisions: [
    {
      id: "shown",
      file: "artifacts/home.html",
      revision: "saved-content",
      at: 1_792_000_020_000,
      action: "shown",
      title: "Home",
    },
    {
      id: "saved",
      file: "artifacts/home.html",
      revision: "saved-content",
      at: 1_792_000_000_000,
      action: "saved",
      title: "Home",
      recordedBy: {
        task: { id: "project~home", title: "Refine Home" },
        session: { agent: "codex", id: "native-codex-session" },
      },
    },
    {
      id: "before",
      file: "artifacts/home.html",
      revision: "old-content",
      at: 1_791_999_000_000,
      action: "write",
      title: "Old Home",
    },
  ],
}

test("a shown snapshot is not an edit; recorded task navigation and native session are truthful", () => {
  const open = mock((_id: string) => {})
  const view = rtl.render(
    <dl>
      <ArtifactProvenance history={history} onOpenTask={open} />
    </dl>,
  )
  const fact = view.getByText("Last recorded edit").closest("div")
  expect(fact?.querySelector("time")?.getAttribute("datetime")).toBe(
    new Date(1_792_000_000_000).toISOString(),
  )
  expect(view.getByText("The current source matches this recorded edit.")).toBeTruthy()
  // History is the App's shared disclosure: its name, a chevron before it and the count as a chip.
  const summary = view.getByText("History", { selector: "summary" })
  expect(summary.querySelector("svg")).not.toBeNull()
  const count = view.getByLabelText("3 snapshots")
  expect(count.textContent).toBe("3")
  expect(summary.contains(count)).toBe(true)
  expect(summary.closest("details")?.open).toBe(false)
  expect(
    view
      .getAllByRole("button", { name: "Refine Home" })
      .every((button) => button.closest("details") === summary.closest("details")),
  ).toBe(true)
  rtl.fireEvent.click(summary)
  const button = view.getAllByRole("button", { name: "Refine Home" })[0]
  if (!button) throw new Error("Task link is missing")
  rtl.fireEvent.click(button)
  expect(open).toHaveBeenCalledWith("project~home")
  expect(view.getAllByText("native-codex-session")).toHaveLength(2)
  expect(view.getByText("A preview snapshot; it does not identify the editor.")).toBeTruthy()
})

test("a preview's path and editor disclaimer form one provenance paragraph, separate from its facts", () => {
  const file =
    "docs/plans/2026-11-04-seamless-plan-to-build-handover/artifacts/handover-sidebar/index.html"
  const view = rtl.render(
    <dl>
      <ArtifactProvenance history={history} file={file} />
    </dl>,
  )
  const path = view.getByText(file, { selector: "code" })
  const paragraph = path.closest("p")
  expect(paragraph?.textContent).toBe(
    `History of ${file}. A preview snapshot; it does not identify the editor.`,
  )
  expect(paragraph?.parentElement?.tagName).toBe("LI")
  const facts = view.getByText("Last recorded edit").closest("dl")
  expect(facts?.contains(paragraph)).toBe(false)
  expect(facts?.querySelectorAll("dt")).toHaveLength(2)
  for (const term of facts?.querySelectorAll("dt") ?? []) {
    expect(term.nextElementSibling?.tagName).toBe("DD")
    expect(term.nextElementSibling?.textContent?.trim()).not.toBe("")
  }
})

test("Details is a label and value grid; the not-recorded note is its own line under the date", () => {
  const view = rtl.render(
    <PersonalDetails
      title="Home"
      purpose="The landing page"
      file="artifacts/home.html"
      history={{
        ...history,
        current: { revision: "external-content", updated: 1_792_000_020_000 },
      }}
    />,
  )
  const facts = view.getByTestId("artifact-details")
  expect(facts.classList.contains("ds-grid")).toBe(true)
  // Every fact is a label (dt) and its value (dd) side by side, in the one grid.
  const labels = [...facts.querySelectorAll(":scope > .ds-fact > dt")].map((dt) => dt.textContent)
  // History is the shared fold that closes the list (details-tab.html).
  expect(labels).toEqual(["Name", "Updated", "What it shows", "Where it is", "History"])
  const updated = [...facts.querySelectorAll(":scope > .ds-fact")].find(
    (fact) => fact.querySelector("dt")?.textContent === "Updated",
  )
  const note = updated?.querySelector("dd > .ds-note")
  expect(note?.textContent).toBe("Editor not recorded for this version.")
  // The note follows the time as a sibling element, not inside it.
  expect(note?.previousElementSibling?.tagName).toBe("TIME")
})

test("external byte changes keep recorded history but do not claim its writer edited current source", () => {
  const view = rtl.render(
    <dl>
      <ArtifactProvenance
        history={{
          ...history,
          current: { revision: "external-content", updated: 1_792_000_020_000 },
        }}
      />
    </dl>,
  )
  expect(
    view.getByText(
      "The current editor was not recorded. File time can also change when an artifact is shown.",
    ),
  ).toBeTruthy()
  expect(view.queryByText("The current source matches this recorded edit.")).toBeNull()
  expect(view.queryByRole("button", { name: "Refine Home" })).toBeNull()
})

test("old shown-only history and failed reads never invent an edit or author", () => {
  const view = rtl.render(
    <dl>
      <ArtifactProvenance history={{ revisions: history.revisions.slice(0, 1) }} />
    </dl>,
  )
  expect(view.getByText("No edits recorded.")).toBeTruthy()
  expect(view.queryByText(/Task not recorded/)).toBeNull()
  view.rerender(
    <dl>
      <ArtifactProvenance loading />
    </dl>,
  )
  expect(view.getByRole("status").getAttribute("aria-label")).toBe("Opening the history")
  view.rerender(
    <dl>
      <ArtifactProvenance error="Permission denied" />
    </dl>,
  )
  expect(view.getByRole("alert").textContent).toContain("Permission denied")
  expect(view.queryByText("Last recorded edit")).toBeNull()
})

test("Files retains project source history after leaving a lasting artifact", async () => {
  localStorage.setItem(TERMINAL_LAYOUT_KEY, JSON.stringify({ position: "right" }))
  const world = createDemoApi()
  const data = await world.api.artifactsOverview()
  const lasting = data.projects.find((p) => p.id === "web")?.lasting[0]
  if (!lasting || !("pages" in lasting) || !lasting.pages[0])
    throw new Error("Missing lasting artifact fixture")
  const readHistory = mock(async (_where: unknown, _file: string) => ({
    current: { revision: "draft-content", updated: 1_792_000_020_000 },
    revisions: [],
  }))
  const props = {
    api: { ...world.api, artifactProvenance: readHistory },
    overview: { data, error: null, loading: false, reload: () => {} },
    projects: [],
    tasks: [],
    looks: { order: [], projects: {} },
    version: 1,
    go: () => {},
    width: 1440,
    compact: false,
    railSize: { width: 320, min: 260, max: 400, setWidth: () => {}, reset: () => {} },
    resizing: false,
    onResizing: () => {},
    fullScreen: false,
    onFullScreen: () => {},
    menu: null,
    artifactAgent: (input: { address: { file: string } }) => (
      <FixtureAgent file={input.address.file} />
    ),
  }
  const adapter = { ...world.runs, list: async () => [demoRun("running")] }
  const renderRoute = (file: string) => (
    <RunProvider adapter={adapter}>
      <TerminalLayoutProvider>
        <ArtifactRoute {...props} route={{ view: "artifact", project: "web", file }} />
      </TerminalLayoutProvider>
    </RunProvider>
  )
  const view = rtl.render(renderRoute(lasting.pages[0].file))
  const openSidebar = () => {
    const button = view.queryByRole("button", { name: /Show the agent and files/ })
    if (button) rtl.fireEvent.click(button)
  }
  await view.findByTestId("artifact-header")
  openSidebar()
  await view.findByRole("tab", { name: CONVERSATION_TAB })
  expect(view.getByRole("tab", { name: CONVERSATION_TAB }).id).toBe("artifact-tab-conversation")
  expect(view.getByRole("tab", { name: "Terminal" }).id).toBe("artifact-tab-terminal")
  rtl.fireEvent.click(view.getByRole("tab", { name: "Files" }))
  expect(view.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("true")
  expect(readHistory).not.toHaveBeenCalled()

  view.rerender(renderRoute("artifacts/draft.html"))
  openSidebar()
  expect(view.getByRole("tab", { name: "Files" }).getAttribute("aria-selected")).toBe("true")
  await rtl.waitFor(() => {
    const visible = view
      .queryAllByText("No edits recorded.")
      .filter((node) => node.closest("[hidden]") === null)
    expect(visible).toHaveLength(1)
  })
  expect(readHistory).toHaveBeenCalledWith({ scope: "project", id: "web" }, "artifacts/draft.html")
  expect(view.queryByRole("status", { name: "Opening the history" })).toBeNull()

  expect(view.queryByRole("tab", { name: "Feedback" })).toBeNull()
  expect(view.queryByRole("button", { name: "Ask agent about a spot" })).toBeNull()
  const frame = view.getByTestId("artifact-page-frame") as HTMLIFrameElement
  expect(openLine(frame)).toContainEqual(
    expect.objectContaining({ type: "ql:artifact", kind: "mode", armed: false, mark: true }),
  )
  view.rerender(renderRoute("artifacts/another-draft.html"))
  openSidebar()
  await rtl.act(async () => {})
  await rtl.waitFor(() =>
    expect(readHistory.mock.calls.some((call) => call[1] === "artifacts/another-draft.html")).toBe(
      true,
    ),
  )
  rtl.fireEvent.click(view.getByRole("tab", { name: CONVERSATION_TAB }))
  view.rerender(renderRoute("artifacts/terminal-draft.html"))
  openSidebar()
  await rtl.act(async () => {})
  expect(view.getByRole("tab", { name: CONVERSATION_TAB }).getAttribute("aria-selected")).toBe(
    "true",
  )
  expect(view.getByText("Artifact agent: artifacts/terminal-draft.html")).toBeTruthy()
  await rtl.waitFor(() =>
    expect(readHistory.mock.calls.some((call) => call[1] === "artifacts/terminal-draft.html")).toBe(
      true,
    ),
  )
})
