// The Implement start card: attachments, where the agent runs, then the App's choices or the prompt
// to copy, and the main button.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { ClipboardText } from "../../src/ui/clipboard.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { layOutScroll } from "../helpers/scroll-layout.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { ImplementStart } = await import("../../src/ui/ImplementStart.tsx")
const { StartContext } = await import("../../src/ui/start-context.ts")
const { setBranchApi } = await import("../../src/ui/start-branch.ts")
const { detail } = await import("../helpers/uiFixtures.ts")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")

import type { TaskDetail } from "../../src/ui/api.ts"

afterEach(() => {
  rtl.cleanup()
  setBranchApi(null)
})
afterAll(() => unmountDom(rtl))

const SLUG = "2026-10-11-role-adaptive"
const BRANCH = "ql/role-adaptive"

function card(
  options: {
    /** False: git cannot be read here, as on a machine that holds no checkout. */
    branchReads?: boolean
    native?: boolean
    artifacts?: import("../../src/ui/implement-start-parts.tsx").BuildArtifacts
    task?: Partial<TaskDetail>
    planApproved?: boolean
    installed?: import("../../src/core/agents/ids.ts").NativeAgent[]
  } = {},
) {
  setBranchApi({
    read: async () => {
      if (options.branchReads === false) throw new Error("No checkout here")
      return { branch: BRANCH, base: "main", onBase: false, suggested: BRANCH }
    },
    create: async () => ({ branch: BRANCH, base: "main", onBase: false, suggested: BRANCH }),
  })
  const task = detail({
    id: crypto.randomUUID(),
    slug: SLUG,
    projectName: "acme",
    ...options.task,
  })
  const body = (
    <StartContext.Provider
      value={{
        task,
        installed: options.installed ?? ["claude-code", "codex"],
        config: DEFAULT_CONFIG,
        ...(options.native
          ? { runSupport: { supported: true, canStart: true, canConfigure: true } }
          : {}),
        saveConfig: async () => {},
        recordStart: async () => {},
      }}
    >
      <ImplementStart
        task={SLUG}
        planned="claude-code"
        flow={null}
        onCopy={async () => true}
        artifacts={options.artifacts}
        planApproved={options.planApproved}
      />
    </StartContext.Provider>
  )
  const view = rtl.render(
    options.native ? <RunProvider adapter={createDemoRunAdapter()}>{body}</RunProvider> : body,
  )
  return { view, id: task.id }
}

test("both run locations keep a compact summary and expose every file through the keyboard popover", async () => {
  const long = `artifacts/${"long-folder-".repeat(12)}/page-23.html`
  const artifact = {
    file: "artifacts/design/index.html",
    title: "Checkout",
    name: "design",
    scope: "task" as const,
    purpose: "",
    changed: null,
    updated: 1,
    sections: [],
    width: null,
    thumb: null,
    comments: 0,
    pages: [
      { file: "artifacts/design/index.html", page: "index.html", title: "Checkout", thumb: null },
      ...Array.from({ length: 23 }, (_, i) => ({
        file: i === 22 ? long : `artifacts/design/page-${i + 1}.html`,
        page: `page-${i + 1}.html`,
        title: `Screen ${i + 1}`,
        thumb: null,
      })),
    ],
  }
  using _ = layOutScroll(".q-build-files-list", { content: 700, shown: 260 })
  for (const native of [false, true]) {
    const { view } = card({ native, artifacts: { data: [artifact], error: null, loading: false } })
    expect(view.queryByRole("list", { name: "Artifact files" })).toBeNull()
    expect(view.getByText("25 files")).toBeTruthy()
    expect(view.getByText("24 artifacts")).toBeTruthy()
    expect(view.queryByText("The Plan and task documents are included.")).toBeNull()
    expect(view.queryByText("Task prompt")).toBeNull()
    const trigger = view.getByRole("button", { name: "View files" })
    trigger.focus()
    rtl.fireEvent.click(trigger)
    const popup = await view.findByRole("dialog", { name: "Files for implementation" })
    const list = rtl.within(popup).getByRole("list", { name: "Artifact files" })
    expect(list.children).toHaveLength(24)
    expect(
      rtl
        .within(popup)
        .getByRole("region", { name: "Implementation files" })
        .getAttribute("tabindex"),
    ).toBe("0")
    expect(rtl.within(popup).getByRole("list", { name: "Task documents" }).textContent).toContain(
      "01-plan.md",
    )
    expect(view.getByTitle(long).textContent).toContain("page-23.html")
    expect(view.queryByText(long)).toBeNull()
    rtl.fireEvent.keyDown(popup, { key: "Escape" })
    await rtl.waitFor(() =>
      expect(view.queryByRole("dialog", { name: "Files for implementation" }) === null).toBe(true),
    )
    await rtl.waitFor(() => expect(document.activeElement).toBe(trigger))
    rtl.cleanup()
  }
})

test("artifact loading, failure and empty states never invent files", async () => {
  const loading = card({ artifacts: { data: null, loading: true, error: null } })
  expect(loading.view.getByRole("status").textContent).toContain("Loading artifact files")
  rtl.cleanup()
  const reload = mock(() => {})
  const failed = card({
    artifacts: { data: null, loading: false, error: new Error("Files unavailable"), reload },
  })
  rtl.fireEvent.click(failed.view.getByRole("button", { name: "View files" }))
  const popup = await failed.view.findByRole("dialog", { name: "Files for implementation" })
  expect(rtl.within(popup).getByRole("alert").textContent).toContain("Files unavailable")
  rtl.fireEvent.click(failed.view.getByRole("button", { name: "Try again" }))
  expect(reload).toHaveBeenCalledTimes(1)
  rtl.cleanup()
  const empty = card({ artifacts: { data: [], loading: false, error: null } })
  expect(empty.view.getByText("0 artifacts")).toBeTruthy()
})

test("existing workflow documents and exact canonical Plan references are deduplicated and labelled truthfully", async () => {
  const canonical = ".qualitylayer/artifacts/app-model/main.html"
  const marker = (reference: string) => ({
    name: "artifact",
    args: [reference],
    fallback: "",
    line: 1,
    endLine: 2,
    section: null,
    key: reference,
    edited: false,
  })
  for (const approved of [false, true]) {
    const { view } = card({
      planApproved: approved,
      artifacts: { data: [], loading: false, error: null },
      task: {
        stage: "plan",
        docs: [
          { name: "01-plan.md", label: "Plan", exists: true, status: "draft", approved: false },
          {
            name: "02-implement.md",
            label: "Implement",
            exists: false,
            status: "",
            approved: false,
          },
        ],
        pages: [
          {
            step: "plan",
            name: "01-plan.md",
            exists: true,
            writer: "agent",
            body: "```artifact\nartifacts/legacy/page.html\n```",
            markers: [
              marker(`${canonical}#launch`),
              marker(`${canonical}#another`),
              marker("artifacts/../outside.html"),
            ],
            blocks: [],
            problems: [],
            edited: false,
          },
        ],
      },
    })
    expect(view.getByText("Files for implementation")).toBeTruthy()
    // The Plan and the two artifacts it names; the unwritten Implement file and the path outside are left out.
    expect(view.getByText("3 files")).toBeTruthy()
    expect(view.getByText(approved ? "Approved Plan" : "Plan", { exact: true })).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: "View files" }))
    const popup = await view.findByRole("dialog", { name: "Files for implementation" })
    expect(view.queryByText("02-implement.md")).toBeNull()
    expect(view.queryByText("outside.html")).toBeNull()
    expect(view.getByTitle(canonical).textContent).toContain("Referenced in Plan")
    expect(rtl.within(popup).getByRole("list", { name: "Artifact files" }).children).toHaveLength(2)
    expect(
      rtl.within(popup).getByRole("list", { name: "Task documents" }).children[0]?.textContent,
    ).toContain("01-plan.md")
    rtl.cleanup()
  }
})

test("a two-file Plan's written build context is handed over second; older or unwritten ones are not listed", async () => {
  const docs = [
    { name: "01-plan.md", label: "Plan", exists: true, status: "draft", approved: true },
  ]
  for (const support of [
    { context: "written" as const, assets: [] },
    { context: "missing" as const, assets: [] },
    undefined,
  ]) {
    const { view } = card({
      planApproved: true,
      artifacts: { data: [], loading: false, error: null },
      task: { stage: "implement", docs, ...(support ? { support } : {}) },
    })
    const written = support?.context === "written"
    expect(view.getByText(written ? "2 files" : "1 file")).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: "View files" }))
    const popup = await view.findByRole("dialog", { name: "Files for implementation" })
    const listed = [
      ...rtl.within(popup).getByRole("list", { name: "Task documents" }).children,
    ].map((row) => row.textContent ?? "")
    expect(listed[0]).toContain("01-plan.md")
    if (written) expect(listed[1]).toContain("agents/01-plan.md")
    else expect(listed.join(" ")).not.toContain("agents/01-plan.md")
    rtl.cleanup()
  }
})

test("approval confirmation owns the boundary, locks picks and starts the exact prepared request once", async () => {
  setBranchApi({
    read: async () => ({ branch: BRANCH, base: "main", onBase: false, suggested: BRANCH }),
    create: async () => {
      throw new Error("Must not create before Start")
    },
  })
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const approval = Promise.withResolvers<void>()
  let selected: import("../../src/ui/ImplementStart.tsx").BuildLaunchSelection | undefined
  const confirm = mock(
    async (
      launch: () => Promise<void>,
      selection: import("../../src/ui/ImplementStart.tsx").BuildLaunchSelection,
    ) => {
      selected = selection
      await approval.promise
      await launch()
    },
  )
  const task = detail({
    slug: SLUG,
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: 1,
      since: 1,
      checkout: "/tmp/demo",
    },
  })
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, list: async () => [], start }}>
      <StartContext.Provider
        value={{
          task,
          config: { ...DEFAULT_CONFIG, perm: "bypass" },
          installed: ["claude-code", "codex"],
          runSupport: { supported: true, canStart: true, canConfigure: true },
          saveConfig: async () => {},
          recordStart: async () => {},
        }}
      >
        <ImplementStart
          task={SLUG}
          planned="claude-code"
          flow={null}
          onCopy={() => {}}
          onConfirmStart={confirm}
        />
      </StartContext.Provider>
    </RunProvider>,
  )
  await rtl.waitFor(() =>
    expect(
      (view.getByRole("button", { name: "Approve & start" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  )
  expect(view.queryByText("How agent sessions show")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(start).not.toHaveBeenCalled()
  expect((view.getByRole("combobox", { name: "Build: agent" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  expect(selected).toMatchObject({
    agent: "claude-code",
    works: "checkout",
    runWhere: "app",
    continuation: "new",
  })
  await rtl.act(async () => approval.resolve())
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    purpose: { kind: "task", task: task.id },
    works: "checkout",
  })
  // Even with a bypass default in Settings the card names no permission: the server applies the default.
  expect(start.mock.calls[0]?.[0].settings).not.toHaveProperty("perm")
  expect(start.mock.calls[0]?.[0].confirmBypass).toBeUndefined()
})

test("refused approval starts nothing and preserves the chosen fields for recovery", async () => {
  setBranchApi({
    read: async () => ({ branch: BRANCH, base: "main", onBase: false, suggested: BRANCH }),
    create: async () => {
      throw new Error("No branch mutation")
    },
  })
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const task = detail({ slug: SLUG })
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, list: async () => [], start }}>
      <StartContext.Provider
        value={{
          task,
          config: DEFAULT_CONFIG,
          installed: ["claude-code"],
          runSupport: { supported: true, canStart: true, canConfigure: true },
          saveConfig: async () => {},
          recordStart: async () => {},
        }}
      >
        <ImplementStart
          task={SLUG}
          planned="claude-code"
          flow={null}
          onCopy={() => {}}
          onConfirmStart={async () => {
            throw new Error("Plan revision changed; review it again")
          }}
        />
      </StartContext.Provider>
    </RunProvider>,
  )
  await rtl.waitFor(() =>
    expect(
      (view.getByRole("button", { name: "Approve & start" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
  expect((await view.findByRole("alert")).textContent).toContain("Plan revision changed")
  expect(start).not.toHaveBeenCalled()
  expect(view.getByRole("combobox", { name: "Build: agent" }).textContent).toContain("Claude Code")
})

test("the terminal card has one prompt for the planning session or a fresh one, and no Continue picker", async () => {
  const task = detail({
    slug: SLUG,
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: 1,
      since: 1,
      checkout: "/tmp/demo",
    },
  })
  const copy = mock(async (text: ClipboardText, _note: string) => {
    await text
    return true
  })
  const config = { ...DEFAULT_CONFIG, runWhere: "terminal" as const }
  const view = rtl.render(
    <StartContext.Provider
      value={{
        task,
        config,
        installed: ["claude-code"],
        saveConfig: async () => {},
        recordStart: async () => {},
      }}
    >
      <ImplementStart task={SLUG} planned="claude-code" flow={null} onCopy={copy} />
    </StartContext.Provider>,
  )
  expect(view.queryByRole("combobox", { name: "Build: continuation" })).toBeNull()
  expect(view.queryByText("In this external session")).toBeNull()
  expect(view.queryByRole("combobox", { name: "Build: lead" })).toBeNull()
  expect(view.queryByTestId("start-note")).toBeNull()
  // In my own agent: one prompt box with Copy, a folder chip and one line; nothing else.
  const outside = view.getByTestId("outside-continue")
  expect(outside.textContent).toContain("Paste into any agent, or ask in your own words.")
  expect(outside.textContent).not.toContain("For example")
  expect(outside.textContent).not.toContain("Copy a prepared request")
  expect(outside.querySelector("details")).toBeNull()
  expect(view.queryByTestId("step-main")).toBeNull()
  await rtl.act(async () =>
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy this prompt", hidden: true })),
  )
  expect(copy).toHaveBeenCalledTimes(1)
  expect(copy.mock.calls[0]?.[0]).toBe(
    `Using QualityLayer in the terminal, implement the approved task ${SLUG}.`,
  )
})

test("the card goes straight to where the agent runs; nobody else is offered the build", () => {
  const { view } = card()
  expect(view.queryByRole("radio", { name: "Who builds" })).toBeNull()
  expect(view.queryByRole("radio", { name: "Hand to the team" })).toBeNull()
  expect(view.queryByTestId("hand-pane")).toBeNull()
  expect(view.getByText("Where the agent runs")).toBeTruthy()
  expect(view.getByTestId("start-command")).toBeTruthy()
})

const pickAgent = async (view: ReturnType<typeof card>["view"], name: RegExp) => {
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "Build: agent" }), { key: "ArrowDown" })
  const list = await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, rtl.within(list).getByRole("option", { name }))
}

test("the card names one Build model and says, per agent, who writes the code and what differs", async () => {
  const { view } = card({ native: true, installed: ["claude-code", "codex", "cursor"] })
  const model = await view.findByRole("combobox", { name: "Build: build model" })
  expect(model).toBeTruthy()
  expect(view.queryByRole("combobox", { name: "Build: lead" })).toBeNull()
  // One agent row (b58bdb343): the model's role is the picker's name, no separate label.
  expect(view.queryByText("Lead", { exact: true })).toBeNull()
  // Claude Code: nothing differs from the model the rest of the App describes.
  expect(view.getByTestId("build-who").textContent).toBe(
    "Independent parts may go to subagents on Sonnet 5.6.",
  )
  expect(view.queryByTestId("build-different")).toBeNull()
  // The subagent model waits in a closed fold, and its value is still a launch field.
  const fold = view.getByTestId("subagent-fold") as HTMLDetailsElement
  expect(fold.open).toBe(false)
  expect(fold.textContent).toContain("Subagent model")
  expect(rtl.within(fold).getByRole("combobox", { name: "Build subagent model" })).toBeTruthy()

  await pickAgent(view, /^Codex/)
  expect(view.getByTestId("build-who").textContent).toBe(
    "Independent parts may go to subagents on GPT-6.2 Sol.",
  )
  expect(view.queryByTestId("build-different")).toBeNull()
  expect(view.getByTestId("subagent-fold").textContent).toContain("GPT-6.2 Sol")

  await pickAgent(view, /^Cursor/)
  expect(view.getByTestId("build-who").textContent).toContain("Cursor decides")
  const different = view.getByTestId("build-different").textContent ?? ""
  expect(different).toContain("Effort is part of the model")
  expect(different).toContain("Questions as numbered choices")
  // Its effort lives in the model id, so there is no effort picker; the recommendation still shows.
  expect(view.queryByRole("combobox", { name: "Build: effort" })).toBeNull()
  expect(view.getByTestId("build-recommended").textContent).toContain("Opus 5.5 (High)")
})

test("the recommendation stays on the card when another build model is picked", async () => {
  // Someone new needs to know what is recommended even after picking something else, so a line shown
  // only when the pick matches the recommendation would hide it.
  const { view } = card({ native: true })
  rtl.fireEvent.keyDown(await view.findByRole("combobox", { name: "Build: build model" }), {
    key: "ArrowDown",
  })
  const list = await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, rtl.within(list).getByRole("option", { name: /^Sonnet/ }))
  expect(view.getByTestId("build-recommended").textContent).toContain("Opus 5.6")
})

test("Antigravity exposes the model family and its selected effort separately", async () => {
  const { view } = card({ native: true, installed: ["claude-code", "antigravity"] })
  await view.findByRole("combobox", { name: "Build: build model" })
  expect(view.getByRole("combobox", { name: "Build: effort" })).toBeTruthy()
  await pickAgent(view, /^Antigravity/)
  expect(view.getByTestId("build-different").textContent).not.toContain(
    "Effort is part of the model",
  )
  expect(view.getByRole("combobox", { name: "Build: build model" }).textContent).toBe(
    "Gemini 4 Neon",
  )
  expect(view.getByRole("combobox", { name: "Build: effort" }).textContent).toBe("High")
  expect(view.getByTestId("build-recommended").textContent).toContain("Recommended")
})

test("an agent that leads the build with its recommended model says so", async () => {
  const { view } = card({ native: true })
  await view.findByRole("combobox", { name: "Build: build model" })
  expect(view.getByTestId("build-recommended").textContent).toContain("Recommended")
  expect(view.getByTestId("build-recommended").textContent).toContain("Opus 5.6")
})

test("an adopted task's build files are its Plan and original", async () => {
  const base = detail()
  const { view } = card({
    task: {
      original: { file: "original-plan.md", sha256: "3f9c1a7e0b64", intact: true },
      docs: base.docs.map((doc) => ({ ...doc, exists: doc.name === "01-plan.md" })),
    },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "View files" }))
  const popup = await view.findByRole("dialog", { name: "Files for implementation" })
  const text = popup.textContent ?? ""
  expect(text).toContain("Original plan")
  expect(text).toContain("01-plan.md")
})
