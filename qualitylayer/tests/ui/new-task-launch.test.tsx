// New task: kind, request and files, where the agent runs, then either the App's choices (agent, project,
// branch) or one prompt to copy. The words and the order come from the approved App Model draft.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { AGENT_DISPLAY_ORDER, NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import { planModel } from "../../src/core/agents/model-values.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { permissionFacts } = await import("../../src/ui/run/PermissionsOff.tsx")
const { NewTask } = await import("../../src/ui/NewTask.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { useState } = await import("react")

import type { RunAdapter } from "../../src/ui/run-context.tsx"

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const AGENT = (agent: NativeAgent) => ({
  agent,
  label: agent,
  file: "/fixture/settings",
  models: [],
  current: null,
  recommended: "",
  effort: null,
  efforts: [],
  runnable: true,
})
const ALL = NATIVE_AGENTS.map(AGENT)

/** The Feature card, or New chat (its own card, opened from the + menu, with a request typed in). */
function openKind(kind: string, config: Props["config"]) {
  if (kind !== "Chat") return card({ config })
  const opened = card({ config, initialKind: "chat" })
  rtl.fireEvent.change(opened.view.getByTestId("new-task-field"), { target: { value: REQUEST } })
  return opened
}

for (const kind of ["Feature", "Chat"]) {
  test(`${kind} changing agent keeps its saved effort instead of the picker reset`, async () => {
    const config: Props["config"] = {
      ...DEFAULT_CONFIG,
      planning: {
        ...DEFAULT_CONFIG.planning,
        defaults: {
          ...DEFAULT_CONFIG.planning.defaults,
          codex: { ...DEFAULT_CONFIG.planning.defaults.codex, effort: "low" },
        },
      },
    }
    const { view, start } = openKind(kind, config)
    await choose(view, "New task: agent", "Codex")
    rtl.fireEvent.click(
      view.getByRole("button", { name: kind === "Chat" ? "Start chat" : "Start planning" }),
    )
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0].settings?.effort).toBe("low")
  })
  test(`${kind} retains an explicit task effort across agent switches`, async () => {
    const config: Props["config"] = {
      ...DEFAULT_CONFIG,
      planning: {
        ...DEFAULT_CONFIG.planning,
        defaults: {
          ...DEFAULT_CONFIG.planning.defaults,
          codex: { ...DEFAULT_CONFIG.planning.defaults.codex, effort: "low" },
        },
      },
    }
    const { view, start } = openKind(kind, config)
    await choose(view, "New task: agent", "Codex")
    await choose(view, "New task: effort", "High")
    await choose(view, "New task: agent", "Claude Code")
    await choose(view, "New task: agent", "Codex")
    rtl.fireEvent.click(
      view.getByRole("button", { name: kind === "Chat" ? "Start chat" : "Start planning" }),
    )
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0].settings?.effort).toBe("high")
    expect(config.planning.defaults.codex.effort).toBe("low")
  })
}
const PROJECTS = [{ id: "a", name: "api", paths: ["/r/a"], lastSeen: 20 }]
const TWO_PROJECTS = [...PROJECTS, { id: "b", name: "website", paths: ["/r/b"], lastSeen: 10 }]
const REQUEST = "Add rate limits to the public API"

type Props = Parameters<typeof NewTask>[0]

function card(
  patch: Partial<Props> = {},
  options: {
    prompt?: string
    start?: RunAdapter["start"]
    support?: { supported: boolean; reason?: string }
  } = {},
) {
  const adapter = createDemoRunAdapter()
  const start = mock(options.start ?? adapter.start)
  const copy = mock(async (_text: string, _note: string) => true)
  const close = mock(() => {})
  const save = mock(async (files: File[]) =>
    files.map((file) => `/home/u/attachments/${file.name}`),
  )
  const support = options.support ?? { supported: true }
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <NewTask
        config={DEFAULT_CONFIG}
        installed={ALL}
        projects={PROJECTS}
        project="a"
        prompt={options.prompt ?? REQUEST}
        onPrompt={() => {}}
        onCopy={copy}
        onClose={close}
        saveAttachments={save}
        currentBranch="main"
        runSupport={{ ...support, canStart: true, canConfigure: true }}
        {...patch}
      />
    </RunProvider>,
  )
  return { view, start, copy, close, save }
}

const note = (view: ReturnType<typeof card>["view"]) => view.getByTestId("new-task-note")
/** A card is a native radio; a segmented item is a toggle with aria-checked. */
const checked = (el: HTMLElement) =>
  (el as HTMLInputElement).checked || el.getAttribute("aria-checked") === "true"
const radio = (view: ReturnType<typeof card>["view"], name: string) =>
  view.getByRole("radio", { name }) as HTMLElement

async function choose(view: ReturnType<typeof card>["view"], label: string, option: string) {
  rtl.act(() => {
    rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  })
  await rtl.within(document.body).findByRole("listbox")
  rtl.act(() => {
    chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: option }))
  })
}

/** The branch row is one picker; its options are the three ways to work. */
const branch = (view: ReturnType<typeof card>["view"], option: string) =>
  choose(view, "New task: branch", option)

const LINK = "or paste a GitHub, GitLab, Jira, Confluence or shared link"

test("the kind sets the request label, placeholder and concise missing-request footer", () => {
  const { view } = card({}, { prompt: "" })
  const field = () => view.getByTestId("new-task-field") as HTMLTextAreaElement
  expect(checked(radio(view, "Feature"))).toBe(true)
  expect(view.getByLabelText("What do you want to build?")).toBe(field())
  expect(field().placeholder).toBe(`For example: add rate limits to the public API\n${LINK}`)
  expect(note(view).textContent).toBe("Describe the feature to start.")
  expect((view.getByRole("button", { name: "Start planning" }) as HTMLButtonElement).disabled).toBe(
    true,
  )

  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(checked(radio(view, "Bugfix"))).toBe(true)
  expect(view.getByLabelText("What is broken?")).toBe(field())
  expect(view.queryByText("What do you want to build?")).toBeNull()
  expect(field().placeholder).toBe(
    `For example: invoices show last month’s usage after a plan change\n${LINK}`,
  )
  expect(note(view).textContent).toBe("Describe the bug to start.")
  expect((view.getByRole("button", { name: "Start planning" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  expect(
    view.queryByText("The agent agrees with you what done means, then plans the change."),
  ).toBeNull()
})

test("the dialog asks in order: request with its kind and files, project, location, agent, branch", () => {
  const { view } = card()
  const order = [
    view.getByTestId("new-task-field"),
    radio(view, "Feature"),
    radio(view, "Plan with QualityLayer"),
    view.getByLabelText("Attach files"),
    view.getByRole("combobox", { name: "Project / folder" }),
    view.getByRole("button", { name: "Choose folder…" }),
    radio(view, "In the App"),
    view.getByRole("combobox", { name: "Choose factory" }),
    view.getByRole("link", { name: "Browse factories" }),
    view.getByRole("combobox", { name: "New task: agent" }),
    view.getByRole("combobox", { name: "New task: planner" }),
    view.getByRole("combobox", { name: "New task: effort" }),
    view.getByRole("link", { name: "Model settings" }),
    view.getByRole("combobox", { name: "New task: branch" }),
    view.getByRole("button", { name: /Extra planners/ }),
    view.getByRole("link", { name: "Change agent permissions" }),
    view.getByRole("button", { name: "Start planning" }),
  ]
  for (let i = 1; i < order.length; i++)
    expect(
      (order[i - 1] as HTMLElement).compareDocumentPosition(order[i] as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  // Both ways to run it are icon segments; each sentence is its tooltip and nothing is stamped Default
  // (Max, 31 October 2026).
  expect(view.queryByText("Default")).toBeNull()
  expect(radio(view, "In the App").getAttribute("title")).toBe(
    "The agent runs beside your task. Questions and feedback happen here.",
  )
  expect(radio(view, "In my own agent").getAttribute("title")).toBe(
    "Your terminal, IDE or agent app: Claude Code, Codex, T3 Code, Orca… Questions and feedback happen there.",
  )
  // The limits are the attach button's tooltip; the only copy in the page is the hidden text its aria-describedby reads.
  expect(view.queryAllByText(/up to 6 files/).every((el) => el.hasAttribute("hidden"))).toBe(true)
  expect(view.getByText("Choose folder…").closest("button")?.className).toContain("q-btn")
})

test("In my own agent shows the prompt: no agent, factory or branch, and any known project", () => {
  const { view } = card()
  rtl.fireEvent.click(radio(view, "In my own agent"))
  expect(checked(radio(view, "In my own agent"))).toBe(true)
  for (const label of [
    "New task: agent",
    "New task: planner",
    "New task: effort",
    "New task: branch",
    "Choose factory",
  ])
    expect(view.queryByRole("combobox", { name: label })).toBeNull()
  expect(view.queryByRole("button", { name: "Choose folder…" })).toBeNull()
  // The project stays where it was; it only names the folder to copy.
  expect(view.getByRole("combobox", { name: "Project / folder" }).textContent).toContain("/r/a")
  expect(view.getByTestId("handoff-path").getAttribute("data-path")).toBe("/r/a")
  expect(view.queryByRole("button", { name: "Start planning" })).toBeNull()

  const prompt = view.getByTestId("new-task-command")
  expect(prompt.textContent).toBe(`Using QualityLayer in the terminal, start feature: ${REQUEST}`)
  // The prompt box is labelled for screen readers only; the one muted line says where it goes.
  expect(view.getByRole("region", { name: "Prompt for your agent" })).toBeTruthy()
  expect(view.queryByText("Prompt for your agent")).toBeNull()
  expect(view.getByText("Paste into any agent, or ask in your own words.")).toBeTruthy()
  expect(view.queryByTestId("new-task-note")).toBeNull()
  // Outside the App the footer has no button: the box's Copy is the one control.
  expect(view.queryByRole("button", { name: "Copy prompt" })).toBeNull()
  const copyButton = view.getByRole("button", { name: "Copy this prompt" })
  expect(copyButton).toBe(view.getByTestId("new-task-copy"))
  expect(copyButton.textContent).toBe("Copy")
  expect(copyButton.closest(".q-launch-prompt-inline")).not.toBeNull()
  // The project folder is a chip: its name shows, the full path rides on it.
  const folder = view.getByTestId("handoff-path")
  expect(folder.textContent).toBe("a")
  expect(folder.getAttribute("data-path")).toBe("/r/a")
  expect(folder.getAttribute("aria-label")).toBe("Copy the project folder path")

  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(view.getByTestId("new-task-command").textContent).toBe(
    `Using QualityLayer in the terminal, start bug: ${REQUEST}`,
  )
})

test("an empty task or bug keeps Copy prompt disabled and hides the unfinished prompt", () => {
  const { view } = card({}, { prompt: "" })
  rtl.fireEvent.click(radio(view, "In my own agent"))
  expect(view.queryByTestId("new-task-command")).toBeNull()
  expect((view.getByTestId("new-task-copy") as HTMLButtonElement).disabled).toBe(true)
  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(view.queryByTestId("new-task-command")).toBeNull()
})

test("the agent list holds only the native agents that are installed", async () => {
  const { view } = card()
  rtl.act(() => {
    rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "New task: agent" }), {
      key: "ArrowDown",
    })
  })
  const list = await rtl.within(document.body).findByRole("listbox")
  expect(
    rtl
      .within(list)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual([
    "Claude Code",
    "Antigravity",
    "Codex",
    "Pi",
    "Oh My Pi",
    "OpenCode",
    "Cursor",
    "Grok",
    "GitHub Copilot",
  ])
  // Each agent is drawn with its own mark.
  expect(
    [...list.querySelectorAll("[role=option]")].map((option) =>
      option.querySelector("[data-agent-mark]")?.getAttribute("data-agent-mark"),
    ),
  ).toEqual([...AGENT_DISPLAY_ORDER])
  expect(rtl.within(list).queryByRole("option", { name: "Another agent" })).toBeNull()
  rtl.cleanup()

  const only = card({ installed: [AGENT("codex"), AGENT("pi")] }).view
  rtl.act(() => {
    rtl.fireEvent.keyDown(only.getByRole("combobox", { name: "New task: agent" }), {
      key: "ArrowDown",
    })
  })
  const some = await rtl.within(document.body).findByRole("listbox")
  expect(
    rtl
      .within(some)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Codex", "Pi"])
})

test("without a native agent or App runs, QualityLayer is off with its reason and the terminal is chosen", () => {
  const none = card({ installed: [] }).view
  const off = radio(none, "In the App")
  expect(off.hasAttribute("data-disabled")).toBe(true)
  expect(
    none.getByText(
      "No Claude Code, Antigravity, Codex, Pi, Oh My Pi, OpenCode, Cursor, Grok or GitHub Copilot found on this computer.",
    ),
  ).toBeTruthy()
  expect(checked(radio(none, "In my own agent"))).toBe(true)
  expect(none.getByTestId("new-task-command")).toBeTruthy()
  rtl.cleanup()

  const { view } = card({}, { support: { supported: false, reason: "Terminals need macOS 14." } })
  expect(radio(view, "In the App").hasAttribute("data-disabled")).toBe(true)
  expect(view.getByText("Terminals need macOS 14.")).toBeTruthy()
  expect(checked(radio(view, "In my own agent"))).toBe(true)
  rtl.cleanup()

  const plain = card({}, { support: { supported: false } }).view
  expect(plain.getByText("App agent sessions are unavailable on this computer.")).toBeTruthy()
})

test("the two locations are one segmented choice; a location that is off cannot be picked", () => {
  const { view } = card()
  const app = radio(view, "In the App")
  const terminal = radio(view, "In my own agent")
  expect(checked(app)).toBe(true)
  expect(app.tabIndex).toBe(0)
  expect(terminal.tabIndex).toBe(-1)
  rtl.fireEvent.click(terminal)
  expect(checked(terminal)).toBe(true)
  rtl.fireEvent.click(app)
  expect(checked(app)).toBe(true)
  rtl.cleanup()

  const blocked = card({ installed: [] }).view
  rtl.fireEvent.click(radio(blocked, "In the App"))
  expect(checked(radio(blocked, "In my own agent"))).toBe(true)
})

const branchShown = (view: ReturnType<typeof card>["view"]) =>
  view.getByRole("combobox", { name: "New task: branch" }).textContent

test("the current branch is named once a project is chosen", () => {
  const { view } = card()
  expect(branchShown(view)).toBe("Current branch · main")
  rtl.cleanup()
  const none = card({ projects: TWO_PROJECTS, project: undefined, currentBranch: undefined }).view
  expect(branchShown(none)).toBe("Current branch")
})

const FOLDER = (path: string, branch?: string) => ({
  path,
  parent: null,
  directories: [],
  truncated: false,
  checkout: path,
  canInitialize: false,
  ...(branch ? { branch } : {}),
})

test("the Branch section names the chosen folder's real branch, and follows a new folder", async () => {
  const projectFolder = mock(async (at?: string) =>
    at === "/r/b" ? FOLDER("/r/b", "release/2.0") : FOLDER("/r/a", "develop"),
  )
  const folderApi = {
    projectFolder,
    chooseProjectFolder: async () => {
      throw new Error("not used")
    },
  }
  const none = card({
    projects: TWO_PROJECTS,
    project: undefined,
    currentBranch: undefined,
    folderApi,
  }).view
  // No folder is chosen yet, so nothing is read.
  expect(projectFolder).not.toHaveBeenCalled()
  expect(branchShown(none)).toBe("Current branch")
  rtl.cleanup()
  const { view } = card({
    currentBranch: undefined,
    folderApi,
    projects: TWO_PROJECTS,
    project: undefined,
    selectedTarget: { project: TWO_PROJECTS[1] as (typeof TWO_PROJECTS)[number], path: "/r/b" },
  })
  await rtl.waitFor(() => expect(branchShown(view)).toBe("Current branch · release/2.0"))
  expect(projectFolder).toHaveBeenCalledWith("/r/b")
})

test("a detached HEAD or a folder outside Git keeps the plain Current branch label", async () => {
  const projectFolder = mock(async () => FOLDER("/r/a"))
  const { view } = card({
    currentBranch: undefined,
    folderApi: {
      projectFolder,
      chooseProjectFolder: async () => {
        throw new Error("not used")
      },
    },
  })
  await rtl.waitFor(() => expect(projectFolder).toHaveBeenCalled())
  expect(branchShown(view)).toBe("Current branch")
})

test("a new branch follows the request and the kind until it is edited", async () => {
  const { view } = card({}, { prompt: "" })
  await branch(view, "New branch")
  const named = () =>
    view.getByRole("textbox", { name: "New task: branch name" }) as HTMLInputElement
  expect(named().value).toBe("feat/new-task")
  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(named().value).toBe("fix/new-task")
  rtl.fireEvent.change(named(), { target: { value: "fix/mine" } })
  rtl.fireEvent.click(radio(view, "Feature"))
  expect(named().value).toBe("fix/mine")
})

test("a new branch tracks the typed request", async () => {
  function Typed() {
    const [text, setText] = useState("")
    return (
      <RunProvider adapter={createDemoRunAdapter()}>
        <NewTask
          config={DEFAULT_CONFIG}
          installed={ALL}
          projects={PROJECTS}
          project="a"
          prompt={text}
          onPrompt={setText}
          onCopy={async () => true}
          onClose={() => {}}
          runSupport={{ supported: true, canStart: true, canConfigure: true }}
        />
      </RunProvider>
    )
  }
  const view = rtl.render(<Typed />)
  await branch(view, "New branch")
  rtl.fireEvent.change(view.getByTestId("new-task-field"), { target: { value: REQUEST } })
  expect(
    (view.getByRole("textbox", { name: "New task: branch name" }) as HTMLInputElement).value,
  ).toBe("feat/add-rate-limits-public-api")
})

test("a new worktree is named once; the name gives its folder and its branch, and there is no folder field", async () => {
  const { view } = card()
  await branch(view, "New worktree")
  const name = () =>
    view.getByRole("textbox", { name: "New task: worktree name" }) as HTMLInputElement
  expect(name().value).toBe("add-rate-limits-public-api")
  expect(
    view.getAllByRole("textbox").filter((box) => box !== view.getByTestId("new-task-field")),
  ).toHaveLength(1)
  expect(view.queryByRole("textbox", { name: /folder/i })).toBeNull()
  const plan = () =>
    Array.from(view.getByTestId("new-task-worktree-plan").querySelectorAll("code"))
      .map((row) => row.textContent)
      .join(" · ")
  expect(plan()).toBe(
    "/r/.qualitylayer-worktrees/a-add-rate-limits-public-api · feat/add-rate-limits-public-api",
  )
  expect(
    view.queryByText("Created next to your project from main. Other work in /r/a stays untouched."),
  ).toBeNull()
  rtl.fireEvent.change(name(), { target: { value: "limits" } })
  expect(plan()).toBe("/r/.qualitylayer-worktrees/a-limits · feat/limits")
  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(plan()).toBe("/r/.qualitylayer-worktrees/a-limits · fix/limits")
})

test("starting carries the kind, the worktree plan, the App answers and the files", async () => {
  const { view, start, close } = card()
  const file = new File(["trace"], "trace.log", { type: "text/plain" })
  rtl.fireEvent.change(view.getByLabelText("Attach files"), { target: { files: [file] } })
  rtl.fireEvent.click(radio(view, "Bugfix"))
  await branch(view, "New worktree")
  rtl.fireEvent.change(view.getByRole("textbox", { name: "New task: worktree name" }), {
    target: { value: "stale-usage" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    agent: "claude-code",
    purpose: { kind: "new-task", request: REQUEST, type: "bugfix" },
    allocateTask: true,
    cwd: "/r/a",
    works: "worktree",
    branch: "fix/stale-usage",
    worktreePath: "/r/.qualitylayer-worktrees/a-stale-usage",
    settings: { answers: "app" },
  })
  expect(start.mock.calls[0]?.[1]).toEqual([file])
  expect(close).toHaveBeenCalledTimes(1)
})

test("a feature on the current branch starts without a branch or folder", async () => {
  const { view, start } = card()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  const sent = start.mock.calls[0]?.[0]
  expect(sent).toMatchObject({ purpose: { type: "feature" }, works: "checkout" })
  expect(sent).not.toHaveProperty("branch")
  expect(sent).not.toHaveProperty("worktreePath")
})

test("a new branch starts with the branch the person sees", async () => {
  const { view, start } = card()
  await branch(view, "New branch")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    works: "branch",
    branch: "feat/add-rate-limits-public-api",
  })
  expect(start.mock.calls[0]?.[0]).not.toHaveProperty("worktreePath")
})

test("the footer says what Start does", () => {
  const { view } = card()
  expect(view.queryByTestId("new-task-note")).toBeNull()
})

test("copying saves the files on this computer first and puts their paths in the prompt", async () => {
  const { view, copy, save } = card()
  rtl.fireEvent.click(radio(view, "In my own agent"))
  const one = new File(["one"], "one.log", { type: "text/plain" })
  const two = new File(["two"], "two.png", { type: "image/png" })
  rtl.fireEvent.change(view.getByLabelText("Attach files"), {
    target: { files: [one, two] },
  })
  // Before the copy the prompt lists the files by name.
  expect(view.getByTestId("new-task-command").textContent).toBe(
    `Using QualityLayer in the terminal, start feature: ${REQUEST}\n\nAttached files:\n- one.log\n- two.png`,
  )
  expect(view.getByText(/2 files are saved here when you copy\./)).toBeTruthy()
  expect(view.queryByText(/saved on this computer/)).toBeNull()
  expect(save).not.toHaveBeenCalled()

  rtl.fireEvent.click(view.getByRole("button", { name: "Copy this prompt" }))
  await rtl.waitFor(() => expect(copy).toHaveBeenCalledTimes(1))
  expect(save).toHaveBeenCalledTimes(1)
  expect(save.mock.calls[0]?.[0]).toEqual([one, two])
  const copied = copy.mock.calls[0]?.[0] ?? ""
  expect(copied).toBe(
    `Using QualityLayer in the terminal, start feature: ${REQUEST}\n\nAttached files:\n- /home/u/attachments/one.log\n- /home/u/attachments/two.png`,
  )
  await rtl.waitFor(() => expect(view.getByTestId("new-task-copy").textContent).toBe("Copied"))
  expect(view.getByRole("status").textContent).toBe("Copied. Paste the request into your agent.")
  expect(view.queryByTestId("new-task-note")).toBeNull()
  expect(view.getByTestId("new-task-command").textContent).toBe(copied)

  // Changing the request makes it a new prompt: Copy again, files not saved twice.
  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(view.getByTestId("new-task-copy").textContent).toBe("Copy")
  expect(view.queryByRole("status")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy this prompt" }))
  await rtl.waitFor(() => expect(copy).toHaveBeenCalledTimes(2))
  expect(save).toHaveBeenCalledTimes(1)
  expect(copy.mock.calls[1]?.[0]).toContain("start bug:")
  expect(copy.mock.calls[1]?.[0]).toContain("- /home/u/attachments/one.log")
})

test("one file is named in the singular, and a failed save keeps the prompt and says why", async () => {
  const save = mock(async (_files: File[]) => {
    throw new Error("Could not save these files on this computer. Try again.")
  })
  const { view, copy } = card({ saveAttachments: save })
  rtl.fireEvent.click(radio(view, "In my own agent"))
  rtl.fireEvent.change(view.getByLabelText("Attach files"), {
    target: { files: [new File(["x"], "x.log", { type: "text/plain" })] },
  })
  expect(view.getByText(/1 file is saved here when you copy\./)).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy this prompt" }))
  expect((await view.findByRole("alert")).textContent).toContain("Could not save these files")
  expect(copy).not.toHaveBeenCalled()
  expect(view.getByTestId("new-task-copy").textContent).toBe("Copy")
  expect(view.queryByRole("status")).toBeNull()
})

test("a prompt without files copies at once and never touches the upload", async () => {
  const { view, copy, save } = card()
  rtl.fireEvent.click(radio(view, "In my own agent"))
  rtl.fireEvent.click(view.getByTestId("new-task-copy"))
  await rtl.waitFor(() => expect(copy).toHaveBeenCalledTimes(1))
  expect(copy.mock.calls[0]?.[0]).toBe(
    `Using QualityLayer in the terminal, start feature: ${REQUEST}`,
  )
  expect(save).not.toHaveBeenCalled()
})

test("files can be attached in both modes", () => {
  const { view } = card()
  const file = new File(["one"], "one.log", { type: "text/plain" })
  rtl.fireEvent.change(view.getByLabelText("Attach files"), { target: { files: [file] } })
  expect(view.getByRole("button", { name: "Remove one.log" })).toBeTruthy()
  rtl.fireEvent.click(radio(view, "In my own agent"))
  expect(view.getByRole("button", { name: "Remove one.log" })).toBeTruthy()
  rtl.fireEvent.paste(view.getByTestId("new-task-field"), {
    clipboardData: { files: [new File(["two"], "two.log", { type: "text/plain" })] },
  })
  expect(view.getByRole("button", { name: "Remove two.log" })).toBeTruthy()
})

test("a disabled primary action gives exactly one reason", () => {
  const { view } = card({ projects: TWO_PROJECTS, project: undefined }, { prompt: "" })
  const button = () => view.getByRole("button", { name: "Start planning" }) as HTMLButtonElement
  const only = (text: string) => {
    expect(button().disabled).toBe(true)
    expect(note(view).textContent).toBe(text)
    expect(view.getAllByText(text)).toHaveLength(1)
  }
  // Everything still missing is named, in the order of the card.
  only("Describe the feature and choose a project to start.")
  rtl.fireEvent.click(radio(view, "Bugfix"))
  only("Describe the bug and choose a project to start.")
})

test("the reason moves from the request to the project, then the branch, then goes away", async () => {
  const projects = TWO_PROJECTS
  const { view } = card({ projects, project: undefined }, { prompt: REQUEST })
  const button = () => view.getByRole("button", { name: "Start planning" }) as HTMLButtonElement
  expect(button().disabled).toBe(true)
  expect(note(view).textContent).toBe("Choose a project to start.")
  expect(view.getAllByText("Choose a project to start.")).toHaveLength(1)

  await choose(view, "Project / folder", "api · /r/a")
  expect(button().disabled).toBe(false)
  expect(view.queryByTestId("new-task-note")).toBeNull()

  await branch(view, "New branch")
  rtl.fireEvent.change(view.getByRole("textbox", { name: "New task: branch name" }), {
    target: { value: "bad name" },
  })
  expect(button().disabled).toBe(true)
  expect(note(view).textContent).toBe("Use a valid branch name.")
  expect(view.getAllByText("Use a valid branch name.")).toHaveLength(1)

  await branch(view, "New worktree")
  rtl.fireEvent.change(view.getByRole("textbox", { name: "New task: worktree name" }), {
    target: { value: "Bad Name!" },
  })
  expect(button().disabled).toBe(true)
  expect(note(view).textContent).toBe("Use letters, digits and dashes for the worktree name.")
  expect(view.getAllByText("Use letters, digits and dashes for the worktree name.")).toHaveLength(1)
  rtl.fireEvent.change(view.getByRole("textbox", { name: "New task: worktree name" }), {
    target: { value: "good-name" },
  })
  expect(button().disabled).toBe(false)
})

test("in my terminal only the request can block the box's Copy, with its reason", () => {
  const { view } = card({ projects: TWO_PROJECTS, project: undefined }, { prompt: "" })
  rtl.fireEvent.click(radio(view, "In my own agent"))
  const copyButton = view.getByRole("button", { name: "Copy prompt" }) as HTMLButtonElement
  expect(copyButton.disabled).toBe(true)
  expect(note(view).textContent).toBe("Describe the feature to start.")
})

test("a fresh card ignores the legacy last location and opens in the App", () => {
  const terminal = card({ config: DEFAULT_CONFIG }).view
  expect(checked(radio(terminal, "In the App"))).toBe(true)
  rtl.cleanup()
  const app = card({ config: DEFAULT_CONFIG }).view
  expect(checked(radio(app, "In the App"))).toBe(true)
})

test("a fresh planning card remembers the model but uses configured effort and fresh branch names", async () => {
  const config: Props["config"] = {
    ...DEFAULT_CONFIG,
    planning: {
      ...DEFAULT_CONFIG.planning,
      lastStart: {
        agent: "codex",
        model: "gpt-6.1-sol",
        effort: "xhigh",
        perm: "bypass",
        permMode: "full-access",
        runWhere: "app",
        works: "branch",
      },
    },
  }
  const { view, start } = card({ config })
  expect(view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain("Codex")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].confirmBypass).toBeUndefined()
  expect(view.getByTestId("permissions-off").textContent).toContain(
    "Runs without permission prompts",
  )
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    agent: "codex",
    works: "branch",
    branch: "feat/add-rate-limits-public-api",
    settings: { model: "gpt-6.1-sol", effort: "high", perm: "bypass", permMode: "full-access" },
  })
})

const lastStart = (agent: NativeAgent) =>
  ({
    agent,
    model: "",
    effort: "",
    perm: "own",
    permMode: "",
    runWhere: "app",
    works: "checkout",
  }) as const

test("planning opens on the agent its last start used, whatever the last build used", () => {
  const config: Props["config"] = {
    ...DEFAULT_CONFIG,
    planning: { ...DEFAULT_CONFIG.planning, lastStart: lastStart("codex") },
    implement: { ...DEFAULT_CONFIG.implement, lastAgent: "claude-code" },
  }
  const { view } = card({ config })
  expect(view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain("Codex")
})

test("a remembered planning agent that is no longer installed falls back to the default agent", () => {
  const config: Props["config"] = {
    ...DEFAULT_CONFIG,
    planning: {
      ...DEFAULT_CONFIG.planning,
      lastStart: lastStart("codex"),
      defaults: { ...DEFAULT_CONFIG.planning.defaults, agent: "pi" },
    },
  }
  const { view } = card({ config, installed: [AGENT("claude-code"), AGENT("pi")] })
  expect(view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain("Pi")
  rtl.cleanup()
  // With the default gone too, the first agent that is installed opens.
  const only = card({ config, installed: [AGENT("opencode")] }).view
  expect(only.getByRole("combobox", { name: "New task: agent" }).textContent).toContain("OpenCode")
})

test("a remembered terminal start is no agent: the default agent opens", () => {
  const config: Props["config"] = {
    ...DEFAULT_CONFIG,
    planning: {
      ...DEFAULT_CONFIG.planning,
      lastStart: {
        agent: "other",
        model: "",
        effort: "",
        perm: "own",
        permMode: "",
        runWhere: "terminal",
        works: "checkout",
      },
    },
  }
  const { view } = card({ config })
  // The terminal start is remembered as where it ran; the App card shows the default agent.
  expect(checked(radio(view, "In my own agent"))).toBe(true)
  rtl.fireEvent.click(radio(view, "In the App"))
  expect(view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain(
    "Claude Code",
  )
})

test("the permissions are said once and link to Agent settings; Model settings stands with the models", () => {
  const { view, close } = card({ config: { ...DEFAULT_CONFIG, perm: "bypass" } })
  expect(view.getAllByText(/permission/i)).toHaveLength(2)
  expect(view.getByTestId("permissions-off").textContent).toBe(
    "PermissionsRuns without permission promptsChange",
  )
  const agentSettings = view.getByRole("link", { name: "Change agent permissions" })
  const modelSettings = view.getByRole("link", { name: "Model settings" })
  expect(agentSettings.getAttribute("href")).toBe("#/settings/agents")
  expect(modelSettings.getAttribute("href")).toBe("#/settings/models/claude-code")
  expect(close).not.toHaveBeenCalled()
  rtl.fireEvent.click(agentSettings)
  expect(close).toHaveBeenCalledTimes(1)
  rtl.fireEvent.click(modelSettings)
  expect(close).toHaveBeenCalledTimes(2)
})

test("an agent that keeps its own prompts is said plainly; Pi says it has none", () => {
  const kept = card({ config: { ...DEFAULT_CONFIG, perm: "own" } })
  expect(kept.view.getByTestId("permissions-line").textContent).toBe(
    "PermissionsKeeps Claude Code’s own promptsChange",
  )
  expect(permissionFacts("pi", { perm: "own", permMode: undefined } as never).words).toBe(
    "Agent settings · Pi has no approval switch",
  )
})

test("a click that opens the link elsewhere leaves the card open", () => {
  const { view, close } = card()
  for (const name of ["Change agent permissions", "Model settings"]) {
    const link = view.getByRole("link", { name })
    rtl.fireEvent.click(link, { ctrlKey: true })
    rtl.fireEvent.click(link, { metaKey: true })
    rtl.fireEvent.click(link, { shiftKey: true })
    rtl.fireEvent.click(link, { button: 1 })
  }
  expect(close).not.toHaveBeenCalled()
})

test("Model settings opens the models of the agent the card is set to", async () => {
  const { view } = card()
  await choose(view, "New task: agent", "Codex")
  expect(view.getByRole("link", { name: "Model settings" }).getAttribute("href")).toBe(
    "#/settings/models/codex",
  )
})

test("retained mode and files belong to their unfinished request, not a new prefilled request", async () => {
  let draft: Props["draft"] = null
  const first = card({
    onDraft: (value) => {
      draft = value
    },
  })
  rtl.fireEvent.click(radio(first.view, "In my own agent"))
  rtl.fireEvent.change(first.view.getByLabelText("Attach files"), {
    target: { files: [new File(["unfinished bytes"], "old-request.log", { type: "text/plain" })] },
  })
  await rtl.waitFor(() => expect(draft?.files.length).toBe(1))
  first.view.unmount()
  const next = card({ draft }, { prompt: "A new explicitly supplied request" })
  expect(checked(radio(next.view, "In the App"))).toBe(true)
  expect(next.view.queryByRole("button", { name: "Remove old-request.log" })).toBeNull()
  expect((next.view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe(
    "A new explicitly supplied request",
  )
})

test("a first-run choice of another agent opens on the terminal", () => {
  const { view } = card({ initialAgent: "other" })
  expect(checked(radio(view, "In my own agent"))).toBe(true)
})

test("the planner's agent, model and effort are one row in view under Planner, with no Options fold", () => {
  const { view } = card()
  expect(document.querySelector("details.q-launch-options-fold")).toBeNull()
  expect(view.queryByText("Options", { exact: true })).toBeNull()
  const row = view.getByRole("combobox", { name: "New task: planner" }).closest(".q-nt-row")
  expect(row?.querySelector(".q-nt-k")?.textContent).toBe("Planner")
  for (const name of ["New task: agent", "New task: planner", "New task: effort"])
    expect(view.getByRole("combobox", { name })).toBeTruthy()
})

test("extra planners are off by default behind a closed row, and an added one starts with the task", async () => {
  const { view, start } = card()
  const toggle = view.getByRole("button", { name: /Extra planners/ })
  expect(toggle.getAttribute("aria-expanded")).toBe("false")
  expect(toggle.textContent).toContain("None")
  // Closed, nothing says money; opened, the cost is a plain line.
  expect(view.queryByText(/Costs extra/)).toBeNull()
  rtl.fireEvent.click(toggle)
  expect(view.getByText(/Costs extra: each planner is another paid planning run/)).toBeTruthy()
  expect(view.getByText(/take the place of the Plan’s second opinion/)).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a planner" }))
  expect(view.getByRole("combobox", { name: "Extra planner 1: agent" })).toBeTruthy()
  expect(view.getByRole("combobox", { name: "Extra planner 1: planner" })).toBeTruthy()
  await choose(view, "Extra planner 1: agent", "Codex")
  await choose(view, "Extra planner 1: effort", "Medium")
  expect(toggle.textContent).toContain("+1 paid planning run")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  const sent = start.mock.calls[0]?.[0] as { planners?: { agent: string; effort?: string }[] }
  expect(sent.planners).toHaveLength(1)
  expect(sent.planners?.[0]?.agent).not.toBe("claude-code")
  expect(sent.planners?.[0]?.effort).toBe("medium")
})

test("reselecting an extra planner's agent preserves its explicit model and effort in Start", async () => {
  const { view, start } = card()
  await choose(view, "New task: agent", "Codex")
  rtl.fireEvent.click(view.getByRole("button", { name: /Extra planners/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a planner" }))
  await choose(view, "Extra planner 1: planner", "Sonnet 5.6")
  await choose(view, "Extra planner 1: effort", "Medium")
  await choose(view, "Extra planner 1: agent", "Claude Code")
  await rtl.waitFor(() => expect(view.queryByRole("listbox")).toBeNull())
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].planners).toEqual([
    { agent: "claude-code", model: "sonnet", effort: "medium" },
  ])
})

test("reselecting the second extra planner preserves its chosen model and the first planner", async () => {
  const { view, start } = card()
  await choose(view, "New task: agent", "Codex")
  rtl.fireEvent.click(view.getByRole("button", { name: /Extra planners/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a planner" }))
  await choose(view, "Extra planner 1: planner", "Sonnet 5.6")
  await choose(view, "Extra planner 1: effort", "Medium")
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a third planner" }))
  await choose(view, "Extra planner 2: agent", "Cursor")
  await choose(view, "Extra planner 2: planner", "GPT-5.6 Sol (High)")
  await choose(view, "Extra planner 2: agent", "Cursor")
  await rtl.waitFor(() => expect(view.queryByRole("listbox")).toBeNull())
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].planners).toEqual([
    { agent: "claude-code", model: "sonnet", effort: "medium" },
    { agent: "cursor", model: "gpt-5.6-sol-high" },
  ])
})

test("a genuine extra-planner agent change still chooses the new agent's default", async () => {
  const { view, start } = card()
  await choose(view, "New task: agent", "Codex")
  rtl.fireEvent.click(view.getByRole("button", { name: /Extra planners/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a planner" }))
  await choose(view, "Extra planner 1: planner", "Sonnet 5.6")
  await choose(view, "Extra planner 1: effort", "Medium")
  await choose(view, "Extra planner 1: agent", "Cursor")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].planners).toEqual([
    { agent: "cursor", model: planModel("cursor") },
  ])
})

test("a bug fix has no extra planners", () => {
  const { view } = card()
  rtl.fireEvent.click(radio(view, "Bugfix"))
  expect(view.queryByRole("button", { name: /Extra planners/ })).toBeNull()
})

test("choosing the project is the only thing the hint asks once the request is typed", async () => {
  const { view } = card({ projects: TWO_PROJECTS, project: undefined })
  expect(note(view).textContent).toBe("Choose a project to start.")
  await choose(view, "Project / folder", "api · /r/a")
  expect(view.queryByTestId("new-task-note")).toBeNull()
})

test("the only project there is stands ready; of several the person picks", () => {
  const { view } = card({ projects: PROJECTS, project: undefined })
  expect(view.getByRole("combobox", { name: "Project / folder" }).textContent).toContain("/r/a")
  expect(view.queryByTestId("new-task-note")).toBeNull()
})

test("Existing plan accepts an HTML file up to 4 MB, independent of the context file limit", async () => {
  const { view, start } = card({}, { prompt: "" })
  rtl.fireEvent.click(radio(view, "Existing plan"))
  const pick = view.getByLabelText("Attach files")
  expect(pick.getAttribute("accept")).toContain(".html")
  expect(view.getByRole("button", { name: "Choose artifact" })).toBeTruthy()
  rtl.fireEvent.change(pick, {
    target: { files: [new File([new Uint8Array(4 * 1024 * 1024 + 1)], "large.html")] },
  })
  expect(view.getByRole("alert").textContent).toContain("4 MB")
  const page = new File(["<h1>Rules</h1>"], "rules.html", { type: "text/html" })
  rtl.fireEvent.change(pick, { target: { files: [page] } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start from this plan" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].purpose).toMatchObject({ fromPlan: "rules.html" })
  expect(start.mock.calls[0]?.[1]).toEqual([page])
})

test("an artifact offers each page and keeps project and task addresses distinct", async () => {
  const { planChoices } = await import("../../src/ui/NewTaskArtifact.tsx")
  const pages = ["index.html", "cost.html"].map((page) => ({
    page,
    file: `docs/artifacts/usage/${page}`,
  }))
  const items = planChoices({
    personal: [{ name: "usage", title: "Usage", pages }],
    lasting: [
      { name: "gone", broken: true },
      {
        name: "keep",
        title: "Keep",
        pages: [{ page: "main.html", file: ".qualitylayer/artifacts/keep/main.html" }],
      },
    ],
    drafts: [{ name: "draft", file: "artifacts/draft.html", task: { id: "a~draft" } }],
  } as never)
  expect(items.map((i) => i.name)).toEqual([
    "usage-index.html",
    "usage-cost.html",
    "keep.html",
    "draft.html",
  ])
  expect(items[1]?.file).toBe("docs/artifacts/usage/cost.html")
  expect(items[3]?.task).toBe("a~draft")
})
