import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test"
import { taskFiles } from "../../src/core/docs/names.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const render = async (element: Parameters<typeof rtl.render>[0]) => {
  let view!: ReturnType<typeof rtl.render>
  await rtl.act(async () => {
    view = rtl.render(element)
  })
  return view
}
const { DocumentWorkspace } = await import("../../src/ui/docs/DocumentWorkspace.tsx")
const { RecordReader } = await import("../../src/ui/docs/RecordReader.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
const { TaskArtifactsTab } = await import("../../src/ui/artifact/TaskArtifact.tsx")
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { AgentTurn } = await import("../../src/ui/shell/AgentTurn.tsx")
const { setDocumentFullSize, setDocumentRecord, setDocumentReturn } = await import(
  "../../src/ui/docs/mode.ts"
)
const { api, interactionApi } = await import("../../src/ui/api.ts")
const { PlanWork } = await import("../../src/ui/docs/PlanWork.tsx")
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")
const { publishTurn, resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
afterEach(() => {
  rtl.cleanup()
  setDocumentFullSize(false)
  setDocumentRecord(null)
  setDocumentReturn(null)
  resetTurnProjection()
})
afterAll(() => unmountDom(rtl))

test("an open record refreshes after an agent write without dropping the prior content", async () => {
  let finish: ((value: { text: string }) => void) | undefined
  const pending = new Promise<{ text: string }>((resolve) => {
    finish = resolve
  })
  let calls = 0
  const route = spyOn(interactionApi, "taskRoute").mockImplementation(
    async (_id, _scope, action) => {
      expect(action).toBe("record?path=reviews%2Fplan.md")
      calls++
      return (calls === 1 ? { text: "## Review\n\nThe initial findings." } : await pending) as never
    },
  )
  try {
    const surface = {
      task: detail(),
      version: 0,
      theme: "light",
      api,
    } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
    const view = await render(<RecordReader surface={surface} path="reviews/plan.md" />)
    await view.findByText("The initial findings.")
    view.rerender(<RecordReader surface={{ ...surface, version: 1 }} path="reviews/plan.md" />)
    await rtl.waitFor(() => expect(calls).toBe(2))
    expect(view.getByText("The initial findings.")).toBeTruthy()
    expect(view.queryByText("Reading the record…")).toBeNull()
    await rtl.act(async () => {
      finish?.({ text: "## Review\n\nThe updated findings." })
      await pending
    })
    expect(await view.findByText("The updated findings.")).toBeTruthy()
    expect(view.queryByText("The initial findings.")).toBeNull()
  } finally {
    route.mockRestore()
  }
})

for (const full of [false, true])
  test(`the Plan reuses the supplied reader, jump and focus in ${full ? "full" : "normal"} size`, async () => {
    const task = detail({ id: `supplied-plan-${full}` })
    const read = mock(async () => ({ markdown: "A duplicate reader would lose the context" }))
    setDocumentFullSize(full)
    const reader = (
      <section id="kept-reader-focus" tabIndex={-1}>
        <DocReader
          markdown={"## Scope\n\nKeep the loaded reader context."}
          unfolded
          theme="light"
          at="scope"
          jumpKey={1}
          loadArtifact={async () => ""}
        />
      </section>
    )
    const props = {
      task,
      view: "01-plan.md",
      api: { doc: read },
      live: {},
      theme: "light",
      version: 0,
      documentReader: reader,
    } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
    const view = await render(<PlanWork {...props} />)
    const focus = view.container.querySelector("#kept-reader-focus") as HTMLElement
    focus.focus()
    expect(view.container.querySelector(".jump-target")).toBeTruthy()
    rtl.act(() =>
      publishTurn(task.id, {
        batch: null,
        questions: [],
        answered: [],
        links: [],
        items: [],
        agreements: [],
        receipts: [],
      }),
    )
    expect(view.container.querySelector("#kept-reader-focus")).toBe(focus)
    expect(document.activeElement).toBe(focus)
    expect(read).not.toHaveBeenCalled()
  })

test("the full-size Plan keeps the complete document when the turn snapshot arrives", async () => {
  const task = detail()
  const read = mock(async () => ({ markdown: "# Summary" }))
  const props = {
    task,
    view: "01-plan.md",
    api: { doc: read },
    live: {},
    theme: "light",
    version: 0,
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  setDocumentFullSize(true)
  const view = await render(
    <PlanWork {...props}>
      <section id="sp-done-means" tabIndex={-1}>
        The complete Plan document
      </section>
    </PlanWork>,
  )
  const reader = view.getByText("The complete Plan document")
  reader.focus()
  rtl.act(() =>
    publishTurn(task.id, {
      batch: null,
      questions: [],
      answered: [],
      links: [],
      items: [],
      agreements: [],
      receipts: [],
    }),
  )
  expect(view.getByText("The complete Plan document")).toBe(reader)
  expect(document.activeElement?.id).toBe("sp-done-means")
  expect(read).not.toHaveBeenCalled()
})

test("Files lists the three documents and owns the selected path", async () => {
  const opened: string[] = []
  const task = detail({
    stage: "plan",
    files: taskFiles("fixture", "task", "feature", () => true),
  })
  await render(<FilesTab task={task} view="01-plan.md" onOpen={(v) => opened.push(v)} />)
  expect(rtl.screen.getByText("Documents")).toBeTruthy()
  expect(rtl.screen.getAllByTestId("document-row")).toHaveLength(3)
  expect(rtl.screen.queryByText("for the agent")).toBeNull()
  expect(rtl.screen.getByTestId("selected-file-path").textContent).toContain("01-plan.md")
  rtl.fireEvent.click(rtl.screen.getByText("01-plan.md"))
  expect(opened).toEqual(["01-plan.md"])
  const path = document.querySelector('[data-file="01-plan.md"] > button')
  expect(path?.getAttribute("title")).toBe(`${task.dir}/01-plan.md`)
  expect(rtl.screen.getByTestId("selected-file-path").textContent).not.toContain(task.dir)
  rtl.act(() => setDocumentFullSize(false))
  expect(rtl.screen.getByTestId("selected-file-path").textContent).toContain("01-plan.md")
})

test("the compact Artifacts group keeps names, comments and every artifact without rich metadata", async () => {
  const where = { scope: "task", id: "fixture" } as const
  const artifacts = Array.from({ length: 8 }, (_, i) => ({
    file: `artifacts/surface-${i + 1}.html`,
    name: `surface-${i + 1}`,
    title: `Surface ${i + 1}`,
    scope: "task",
    purpose: "Private artifact purpose",
    changed: "A detailed update",
    updated: 1,
    sections: [],
    width: null,
    thumb: null,
    comments: i === 0 ? 2 : 0,
  }))
  const state = {
    list: { data: { task: artifacts }, loading: false, error: null },
    groups: [{ key: "task", label: "This task", where, artifacts }],
    host: { version: 0 },
  } as unknown as import("../../src/ui/artifact/task-artifacts.ts").TaskArtifactState
  const opened: string[] = []
  const view = await render(
    <TaskArtifactsTab
      state={state}
      current={null}
      onOpen={(_where, artifact) => opened.push(artifact.file)}
    />,
  )
  expect(view.getAllByTestId("artifact-row")).toHaveLength(5)
  expect(view.getByText("8")).toBeTruthy()
  expect(view.getByText("2 comments")).toBeTruthy()
  expect(view.queryByText("Private artifact purpose")).toBeNull()
  expect(view.queryByText("A detailed update")).toBeNull()
  expect(view.container.querySelector(".dg-priv, img")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "3 more" }))
  expect(view.getAllByTestId("artifact-row")).toHaveLength(8)
  rtl.fireEvent.click(view.getByRole("button", { name: "surface-8" }))
  expect(opened).toEqual(["artifacts/surface-8.html"])
})

test("Files current-step attention follows questions, folding and closed state", async () => {
  const task = detail({
    id: "files-attention",
    stage: "plan",
    openItems: 12,
    files: taskFiles("fixture", "task", "feature", () => true),
  })
  const q = {
    id: "q1",
    number: 1,
    question: "Choose the outcome",
    choices: [{ label: "One" }],
    recommended: 0,
    asked: 1,
    agent: "codex",
    why: "One reason",
  } as import("../../src/core/task/question.ts").Question
  const batch = {
    id: "files-batch",
    asked: 1,
    agent: "codex",
    session: null,
    questions: [q],
    links: [{ questionId: q.id, points: [1] }],
  }
  const turn = {
    batch,
    questions: [q],
    answered: [],
    links: batch.links,
    items: [],
    agreements: [],
    receipts: [],
  } as import("../../src/interaction/contracts.ts").TurnSnapshot
  publishTurn(task.id, turn)
  const view = await render(<FilesTab task={task} view="01-plan.md" onOpen={() => {}} />)
  const current = () =>
    view.container.querySelector('[data-testid="document-row"][data-step="plan"]') as HTMLElement
  expect(current().dataset.state).toBe("your turn")
  rtl.act(() =>
    publishTurn(task.id, {
      ...turn,
      questions: [],
      answered: [{ id: q.id, number: 1, question: q.question, choice: "One", at: 2, via: "app" }],
    }),
  )
  expect(current().dataset.state).toBe("being written")
  view.rerender(
    <FilesTab task={{ ...task, stage: "shipped" }} view="01-plan.md" onOpen={() => {}} />,
  )
  expect(current().dataset.state).toBe("done")
})

test("the Plan artifact viewer names the agent and leaves the task's cost to its menu", async () => {
  const world = stepPageApi("plan")
  const task = {
    ...world.task(),
    session: {
      agent: "codex",
      phase: "plan",
      state: "busy",
      since: Date.now(),
      heartbeat: Date.now(),
      checkout: "/fixture",
    },
  } as import("../../src/ui/api.ts").TaskDetail
  const cost = {
    steps: [],
    helpers: [],
    checks: null,
    missing: 0,
    note: "Estimate",
    total: {
      usd: 1.25,
      all: 40,
      ms: 0,
      tokens: { input: 40, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
    },
  }
  const view = await render(
    <TaskView
      task={task}
      doc="artifacts/builder-editor.html"
      version={1}
      theme="light"
      api={{ ...world.api, cost: async () => cost }}
      go={() => {}}
      reload={() => {}}
      onCopy={() => {}}
      railOpen
      onRail={() => {}}
    />,
  )
  const chip = await view.findByTestId("interaction-agent-chip")
  expect(chip.getAttribute("aria-label")).toContain("Codex")
  rtl.fireEvent.click(chip)
  expect(await view.findByTestId("interaction-status-panel")).toBeTruthy()
  // What it cost stands in the More menu; the artifact's own tools stand in the task's second row.
  expect(view.getByTestId("task-head").textContent).not.toContain("$")
  expect(view.getByTestId("page-tools").contains(view.getByRole("group", { name: "Zoom" }))).toBe(
    true,
  )
})

test("the document has no duplicate path chip or full-size controls", async () => {
  const props = {
    task: detail(),
    view: "01-plan.md",
    onOpen: () => {},
    onSidebar: () => {},
    onCopy: () => {},
    api: {},
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  await render(
    <DocumentWorkspace {...props}>
      <p>The document</p>
      <input aria-label="Note" />
    </DocumentWorkspace>,
  )
  expect(rtl.screen.queryByTestId("doc-file-chip")).toBeNull()
  expect(rtl.screen.queryByRole("button", { name: /full size/i })).toBeNull()
  rtl.screen.getByLabelText("Note").focus()
  rtl.fireEvent.keyDown(window, { key: "f" })
  expect(rtl.screen.getByTestId("document-workspace").dataset.fullSize).toBe("false")
})

test("a task's Markdown record renders fully and returns to the Plan", async () => {
  const route = spyOn(interactionApi, "taskRoute").mockImplementation(
    async (_task, _scope, action) =>
      action === "files"
        ? ({ documents: [] } as never)
        : ({
            text: "## Findings\n\nThe agent's **Plan details**.\n\n| File | Check |\n| --- | --- |\n| server.ts | passed |",
          } as never),
  )
  try {
    const task = detail({
      stage: "implement",
      files: taskFiles("fixture", "task", "feature", () => true),
    })
    const opened: string[] = []
    const props = {
      task,
      view: "01-plan.md",
      version: 0,
      theme: "light",
      live: {},
      api,
      onOpen: (view: string) => opened.push(view),
      onSidebar: () => {},
      onCopy: () => {},
    } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
    const view = await render(
      <TaskBars>
        <TaskWorkspace now={<AgentTurn {...props} />}>
          <DocumentWorkspace {...props}>
            <p>The human Plan</p>
          </DocumentWorkspace>
        </TaskWorkspace>
      </TaskBars>,
    )
    const path = "reviews/plan.md"
    rtl.act(() => setDocumentRecord({ taskId: task.id, path }))
    expect(await view.findByText("Findings")).toBeTruthy()
    expect(view.getByTestId("doc-reader").textContent).toContain("server.ts")
    expect(view.getByText("Plan details").tagName).toBe("STRONG")
    expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("false")
    expect(view.queryByTestId("agent-work")).toBeNull()
    const back = view.getByRole("button", { name: "Back to the step" })
    expect(back.textContent).toBe("reviews/plan.md")
    rtl.fireEvent.click(back)
    expect(view.getByText("The human Plan")).toBeTruthy()
    expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("false")
    expect(opened).toEqual([])
  } finally {
    route.mockRestore()
  }
})

test("Files navigates to document context without a full-size control", async () => {
  const task = detail({
    stage: "verify",
    verifyMode: "yours",
    files: taskFiles("fixture", "task", "feature", () => true),
  })
  const opened: string[] = []
  const props = {
    task,
    view: "verify",
    api,
    version: 0,
    theme: "light",
    live: {},
    onSidebar: () => {},
    onCopy: () => {},
    onOpen: (next: string) => {
      opened.push(next)
      setDocumentFullSize(false)
      setDocumentReturn(null)
    },
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  const view = await render(
    <>
      <FilesTab {...props} />
      <DocumentWorkspace {...props}>
        <p>The reader</p>
      </DocumentWorkspace>
    </>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: /03-verify.md/ }))
  expect(opened).toEqual(["03-verify.md"])
  expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("true")
  expect(view.queryByRole("button", { name: /full size/i })).toBeNull()
})

test("Files reads the actual three documents rather than the live step routes", async () => {
  const files = taskFiles("fixture", "task", "feature", () => true)
  const task = detail({ stage: "verify", verifyMode: "yours", files })
  const opened: string[] = []
  const view = await render(
    <FilesTab task={task} view="verify" onOpen={(next) => opened.push(next)} />,
  )
  for (const file of files) {
    rtl.fireEvent.click(
      view.getByRole("button", { name: new RegExp(file.name.replaceAll(".", "\\.")) }),
    )
    expect(opened.at(-1)).toBe(file.name)
  }
  expect(opened).toHaveLength(3)
})

test("Files opens document context through normal navigation", async () => {
  const task = detail({
    stage: "verify",
    verifyMode: "yours",
    files: taskFiles("fixture", "task", "feature", () => true),
  })
  const opened: string[] = []
  setDocumentFullSize(true)
  setDocumentReturn({ taskId: task.id, view: "verify" })
  const props = {
    task,
    view: "verify",
    api,
    version: 0,
    theme: "light",
    live: {},
    onSidebar: () => {},
    onCopy: () => {},
    onOpen: (next: string) => {
      opened.push(next)
      setDocumentFullSize(false)
      setDocumentReturn(null)
    },
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  const view = await render(
    <>
      <FilesTab {...props} />
      <DocumentWorkspace {...props}>
        <p>The reader</p>
      </DocumentWorkspace>
    </>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: /01-plan.md/ }))
  expect(view.getByTestId("document-workspace").dataset.fullSize).toBe("true")
  expect(opened).toEqual(["01-plan.md"])
  expect(view.queryByRole("button", { name: /full size/i })).toBeNull()
})
