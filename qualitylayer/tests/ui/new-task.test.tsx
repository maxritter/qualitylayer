// New task (Implement Defaults 3e-3h): "+ New" beside the logo opens the card; it takes what the
// person wants, offers the planning picks from Settings' Planning defaults per agent, and either starts
// a native agent beside the task or gives one prompt to copy. A long prompt is shown whole in a
// scrollable block and Copy takes it whole.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { NewTask } = await import("../../src/ui/NewTask.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { keepRequest } = await import("../../src/ui/run/request-draft.ts")
const { useState } = await import("react")

type Props = Parameters<typeof NewTask>[0]

afterEach(() => {
  rtl.cleanup()
  keepRequest("new-chat", "")
})
afterAll(() => unmountDom(rtl))

const AGENT = (agent: "claude-code" | "codex") => ({
  agent,
  label: agent === "codex" ? "Codex" : "Claude Code",
  file: "/home/u/settings",
  models: [],
  current: null,
  recommended: "x",
  effort: null,
  efforts: [],
  runnable: true,
})
const PROJECTS = [
  { id: "a", name: "pilot-shell-qualitylayer", paths: ["/r/a"], lastSeen: 20 },
  { id: "b", name: "website", paths: ["/r/b"], lastSeen: 10 },
]
const PROMPT = "Add rate limits to the public API"
const SUPPORT = { supported: true, canStart: true, canConfigure: true }

/** The card with its prompt kept outside, as the App keeps it. */
function card(props: Partial<Props> & { text?: string } = {}) {
  const calls = {
    copy: mock((_t: string, _n: string) => {}),
    close: mock(() => {}),
  }
  function Harness() {
    const [prompt, setPrompt] = useState(props.text ?? "")
    return (
      <RunProvider adapter={createDemoRunAdapter()}>
        <NewTask
          config={DEFAULT_CONFIG}
          installed={[AGENT("claude-code"), AGENT("codex")]}
          projects={[PROJECTS[0] as (typeof PROJECTS)[number]]}
          prompt={prompt}
          onPrompt={setPrompt}
          onCopy={calls.copy}
          onClose={calls.close}
          runSupport={SUPPORT}
          {...props}
        />
      </RunProvider>
    )
  }
  return { view: rtl.render(<Harness />), ...calls }
}

async function choose(view: ReturnType<typeof rtl.render>, label: string, option: string) {
  rtl.act(() => {
    rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  })
  await rtl.within(document.body).findByRole("listbox")
  rtl.act(() => {
    chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: option }))
  })
}

const terminal = (view: ReturnType<typeof rtl.render>) =>
  rtl.fireEvent.click(view.getByRole("radio", { name: "In my own agent" }))

test("Chat copies the terminal start words", async () => {
  const { view, copy } = card({ initialKind: "chat" })
  rtl.fireEvent.change(view.getByTestId("new-task-field"), {
    target: { value: "Investigate the export" },
  })
  terminal(view)
  expect(view.getByTestId("new-task-command").textContent).toBe(
    "Using QualityLayer in the terminal, start chat: Investigate the export",
  )
  rtl.fireEvent.click(view.getByTestId("new-task-copy"))
  await rtl.waitFor(() => expect(copy).toHaveBeenCalledTimes(1))
  expect(copy.mock.calls[0]?.[0]).toContain("start chat: Investigate the export")
})

describe("the compact launch card", () => {
  test("direct agent, model and effort choices are visible without a profile table or permission control", () => {
    const { view } = card()
    expect(view.getByRole("dialog", { name: "New task" })).toBeTruthy()
    expect(view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain(
      "Claude Code",
    )
    expect(view.getByRole("combobox", { name: "New task: planner" })).toBeTruthy()
    expect(view.getByRole("combobox", { name: "New task: effort" })).toBeTruthy()
    expect(document.activeElement).toBe(view.getByTestId("new-task-field"))
    expect(view.queryByRole("button", { name: "Options" })).toBeNull()
    expect(view.getAllByText("Permissions")).toHaveLength(1)
    expect(view.queryByText("Defaults in Settings › Workflow")).toBeNull()
    expect(
      (view.getByRole("button", { name: "Start planning" }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  test("the saved planning agent opens when installed, else the first installed; copying leaves model choice to the receiving agent", async () => {
    const config = {
      ...DEFAULT_CONFIG,
      planning: {
        ...DEFAULT_CONFIG.planning,
        defaults: { ...DEFAULT_CONFIG.planning.defaults, agent: "codex" as const },
      },
    }
    // 79087735e: a saved Planning-defaults agent that is installed opens first; only a missing one falls back.
    const only = card({ config, installed: [AGENT("claude-code")] })
    expect(only.view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain(
      "Claude Code",
    )
    rtl.cleanup()
    const { view, copy } = card({ text: PROMPT, config })
    expect(view.getByRole("combobox", { name: "New task: agent" }).textContent).toContain("Codex")
    await choose(view, "New task: effort", "Medium")
    terminal(view)
    expect(view.queryByRole("combobox", { name: "New task: effort" })).toBeNull()
    rtl.fireEvent.click(view.getByTestId("new-task-copy"))
    await rtl.waitFor(() => expect(copy).toHaveBeenCalled())
    expect(copy.mock.calls.at(-1)?.[0]).toBe(
      `Using QualityLayer in the terminal, start feature: ${PROMPT}`,
    )
  })

  test("the terminal gives one prompt for any agent and shows no native model fields", async () => {
    const { view, copy } = card({ text: PROMPT })
    terminal(view)
    expect(view.queryByRole("combobox", { name: "New task: planner" })).toBeNull()
    rtl.fireEvent.click(view.getByTestId("new-task-copy"))
    await rtl.waitFor(() => expect(copy).toHaveBeenCalled())
    expect(copy.mock.calls.at(-1)?.[0]).toBe(
      `Using QualityLayer in the terminal, start feature: ${PROMPT}`,
    )
  })

  test("Escape and Close preserve the caller-owned prompt", () => {
    const { view, close } = card({ text: PROMPT })
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    expect(close).toHaveBeenCalledTimes(1)
    rtl.fireEvent.click(view.getByRole("button", { name: "Close" }))
    expect(close).toHaveBeenCalledTimes(2)
    expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe(PROMPT)
  })

  test("a long multiline request is shown and copied whole as a natural-language request", async () => {
    const text = `Fix the API\nKeep $billing and \`literal\` text\n${"a".repeat(500)}`
    const { view, copy } = card({ text })
    terminal(view)
    rtl.fireEvent.click(view.getByTestId("new-task-copy"))
    await rtl.waitFor(() => expect(copy).toHaveBeenCalled())
    const copied = copy.mock.calls.at(-1)?.[0] ?? ""
    expect(copied).toBe(`Using QualityLayer in the terminal, start feature: ${text}`)
    expect(copied).not.toContain("/clear")
    expect(view.getByTestId("new-task-command").textContent).toBe(copied)
  })
})

describe("the repository", () => {
  test("the actionable folder picker starts on an explicitly requested project", async () => {
    const { view } = card({ text: PROMPT, projects: PROJECTS, project: "b" })
    expect(view.getByRole("combobox", { name: "Project / folder" }).textContent).toContain("/r/b")
    await choose(view, "Project / folder", "pilot-shell-qualitylayer · /r/a")
    expect(view.getByRole("combobox", { name: "Project / folder" }).textContent).toContain("/r/a")
  })
})

describe("in the App", () => {
  // The + opens a menu; Task opens the card.
  async function openTask(view: ReturnType<typeof rtl.render>, button: HTMLElement) {
    rtl.fireEvent.click(button)
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Task/ }))
  }
  async function app(patch: Record<string, unknown> = {}) {
    const { App } = await import("../../src/ui/App.tsx")
    const fake = {
      tasks: async () => [],
      projects: async () => PROJECTS,
      config: async () => DEFAULT_CONFIG,
      identity: async () => {
        throw new Error("offline")
      },
      team: async () => {
        throw new Error("offline")
      },
      subagents: async () => [AGENT("claude-code"), AGENT("codex")],
      links: async () => [],
      find: async () => [],
      comments: async () => [],
      ...patch,
    } as unknown as import("../../src/ui/api.ts").Api
    localStorage.clear()
    window.history.replaceState(null, "", "/#/")
    const view = rtl.render(
      <App
        api={fake}
        events={false}
        runAdapter={{ ...createDemoRunAdapter(), support: () => SUPPORT }}
      />,
    )
    return view
  }

  test('"+ New" preserves the prompt and exact selected folder across closing and reopening', async () => {
    const view = await app()
    // The empty projects under it have their own "New task" links: this is the one beside the logo.
    const button = await view.findByTestId("new-task-button")
    expect(button.getAttribute("aria-label")).toBe("New")
    expect(button.hasAttribute("data-card-open")).toBe(false)
    await openTask(view, button)
    const dialog = await view.findByRole("dialog", { name: "New task" })
    expect(button.hasAttribute("data-card-open")).toBe(true)
    rtl.fireEvent.change(rtl.within(dialog).getByRole("textbox"), { target: { value: PROMPT } })
    await choose(view, "Project / folder", "website · /r/b")
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() =>
      expect(view.queryByRole("dialog", { name: "New task" }) === null).toBe(true),
    )
    await openTask(view, button)
    const again = await view.findByRole("dialog", { name: "New task" })
    expect((rtl.within(again).getByRole("textbox") as HTMLTextAreaElement).value).toBe(PROMPT)
    expect(
      rtl.within(again).getByRole("combobox", { name: "Project / folder" }).textContent,
    ).toContain("/r/b")
    // The dialog is modal: another press of + (the tour's) opens it again, it never closes it.
    await openTask(view, button)
    expect(view.getByRole("dialog", { name: "New task" })).toBeTruthy()
    window.history.replaceState(null, "", "/")
  })

  test("the + menu opens the card with its kind: Task on Feature, Chat on New chat, Task again back on Feature", async () => {
    const view = await app()
    const button = await view.findByTestId("new-task-button")
    const kind = (name: string) =>
      rtl
        .within(view.getByRole("dialog", { name: /New (task|chat)/ }))
        .getByRole("radio", { name })
        .getAttribute("aria-checked")
    rtl.fireEvent.click(button)
    // Nothing opens until a kind is picked.
    await view.findByRole("menuitem", { name: /Chat/ })
    expect(view.queryByTestId("new-task")).toBeNull()
    rtl.fireEvent.click(view.getByRole("menuitem", { name: /Chat/ }))
    await view.findByTestId("new-task")
    // Chat is the card's own mode, not a kind: no kind row.
    expect(view.getByRole("dialog", { name: "New chat" })).toBeTruthy()
    expect(view.queryByRole("radio", { name: "Feature" })).toBeNull()
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    // Focus comes back to the + that opened it.
    await rtl.waitFor(() => expect(document.activeElement).toBe(button))
    await openTask(view, button)
    await view.findByTestId("new-task")
    expect(kind("Feature")).toBe("true")
    window.history.replaceState(null, "", "/")
  })

  test("a Chat keeps its own words: Task after it opens on Feature with the task's own request", async () => {
    const view = await app()
    const button = await view.findByTestId("new-task-button")
    const dialog = () => rtl.within(view.getByRole("dialog", { name: /New (task|chat)/ }))
    await openTask(view, button)
    await view.findByTestId("new-task")
    rtl.fireEvent.change(dialog().getByRole("textbox"), { target: { value: PROMPT } })
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    rtl.fireEvent.click(button)
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Chat/ }))
    await view.findByTestId("new-task")
    // New chat starts without them, whatever task draft the App holds.
    expect((dialog().getByRole("textbox") as HTMLTextAreaElement).value).toBe("")
    rtl.fireEvent.change(dialog().getByRole("textbox"), { target: { value: "Why is export slow" } })
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    await openTask(view, button)
    await view.findByTestId("new-task")
    expect(dialog().getByRole("radio", { name: "Feature" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    expect(dialog().queryByRole("radio", { name: "Chat" })).toBeNull()
    expect((dialog().getByRole("textbox") as HTMLTextAreaElement).value).toBe(PROMPT)
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    rtl.fireEvent.click(button)
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /Chat/ }))
    await view.findByTestId("new-task")
    expect((dialog().getByRole("textbox") as HTMLTextAreaElement).value).toBe("Why is export slow")
    window.history.replaceState(null, "", "/")
  })

  test("fresh opens ignore last-used terminal; genuine request/files retain mode without changing global configuration", async () => {
    const putConfig = mock(async (_patch: unknown) => DEFAULT_CONFIG)
    const view = await app({
      config: async () => ({ ...DEFAULT_CONFIG, runWhere: "terminal" }),
      putConfig,
    })
    const button = await view.findByTestId("new-task-button")
    await openTask(view, button)
    const scope = () => rtl.within(view.getByRole("dialog", { name: "New task" }))
    await view.findByRole("dialog", { name: "New task" })
    expect(scope().getByRole("radio", { name: "In the App" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    rtl.fireEvent.click(scope().getByRole("radio", { name: "In my own agent" }))
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    await openTask(view, button)
    await view.findByTestId("new-task")
    expect(scope().getByRole("radio", { name: "In the App" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    rtl.fireEvent.change(scope().getByRole("textbox"), {
      target: { value: "An unfinished request" },
    })
    rtl.fireEvent.click(scope().getByRole("radio", { name: "In my own agent" }))
    const file = new File(["dummy trace"], "draft.log", { type: "text/plain" })
    rtl.fireEvent.change(scope().getByLabelText("Attach files"), { target: { files: [file] } })
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    await openTask(view, button)
    await view.findByTestId("new-task")
    expect(
      scope().getByRole("radio", { name: "In my own agent" }).getAttribute("aria-checked"),
    ).toBe("true")
    expect((scope().getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "An unfinished request",
    )
    expect(scope().getByRole("button", { name: "Remove draft.log" })).toBeTruthy()
    rtl.fireEvent.change(scope().getByRole("textbox"), { target: { value: "" } })
    rtl.fireEvent.click(scope().getByRole("button", { name: "Remove draft.log" }))
    rtl.fireEvent.keyDown(document, { key: "Escape" })
    await rtl.waitFor(() => expect(view.queryByTestId("new-task")).toBeNull())
    await openTask(view, button)
    await view.findByTestId("new-task")
    expect(scope().getByRole("radio", { name: "In the App" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async () => {} },
      })
      rtl.fireEvent.change(scope().getByRole("textbox"), {
        target: { value: "Explicit terminal copy" },
      })
      rtl.fireEvent.click(scope().getByRole("radio", { name: "In my own agent" }))
      rtl.fireEvent.click(scope().getByTestId("new-task-copy"))
      await rtl.waitFor(() =>
        expect(scope().getByTestId("new-task-copy").textContent).toBe("Copied"),
      )
      // 79087735e: a copy records only the person's last planning start; the global runWhere and the
      // Planning defaults stay as they were.
      expect(putConfig.mock.calls.map(([patch]) => Object.keys(patch as object))).toEqual([
        ["planning"],
      ])
      const patch = putConfig.mock.calls[0]?.[0] as { planning: Record<string, unknown> }
      expect(Object.keys(patch.planning)).toEqual(["lastStart"])
      expect(patch.planning.lastStart).toMatchObject({ agent: "other", runWhere: "terminal" })
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard)
      else Reflect.deleteProperty(navigator, "clipboard")
    }
  })
})

test("Copy shows the sidebar note only after the clipboard callback confirms success", async () => {
  const config = { ...DEFAULT_CONFIG, runWhere: "terminal" as const }
  const { view } = card({ text: PROMPT, config, onCopy: async () => false })
  terminal(view)
  rtl.fireEvent.click(view.getByTestId("new-task-copy"))
  await rtl.act(async () => {})
  expect(view.queryByTestId("new-task-note")).toBeNull()
  // A refused copy leaves the box's button reading Copy and the line unchanged.
  expect(view.getByRole("button", { name: "Copy this prompt" }).textContent).toBe("Copy")
  expect(view.queryByRole("status")).toBeNull()
  rtl.cleanup()
  const good = card({ text: PROMPT, config, onCopy: async () => true }).view
  terminal(good)
  expect(good.getByRole("dialog").className).toContain("w-[720px]")
  // Outside the App the footer has no button: the box's Copy is the one control.
  expect(good.getByTestId("new-task-copy").closest(".q-launch-prompt-inline")).not.toBeNull()
  rtl.fireEvent.click(good.getByTestId("new-task-copy"))
  await rtl.waitFor(() =>
    expect(good.getByRole("button", { name: "Copy this prompt" }).textContent).toBe("Copied"),
  )
  expect(good.getByRole("status").textContent).toBe("Copied. Paste the request into your agent.")
})

describe("the dialog", () => {
  test("a dialog over a dimmed page, with a lightbulb and a bug on the two kinds", () => {
    const { view } = card()
    const dialog = view.getByRole("dialog", { name: "New task" })
    expect(dialog.getAttribute("data-testid")).toBe("new-task")
    expect(document.querySelector('[data-slot="dialog-overlay"]')?.className).toContain(
      "bg-black/35",
    )
    // The page behind it is out of reach, as for every modal dialog.
    expect(dialog.closest("[data-slot=dialog-portal]")).not.toBeNull()
    const feature = view.getByRole("radio", { name: "Feature" })
    const bug = view.getByRole("radio", { name: "Bugfix" })
    expect(feature.querySelector("svg.lucide-lightbulb")).not.toBeNull()
    expect(bug.querySelector("svg.lucide-bug")).not.toBeNull()
  })
})

describe("signed-out agents", () => {
  const rows = [
    {
      agent: "claude-code",
      status: "available",
      path: "/bin/claude",
      version: "1",
      checkedAt: 1,
      detail: null,
      accountCheck: { state: "signed-out", checkedAt: 1, source: "status" },
    },
    {
      agent: "codex",
      status: "available",
      path: "/bin/codex",
      version: "1",
      checkedAt: 1,
      detail: null,
      accountCheck: { state: "unknown", checkedAt: 1, source: "status" },
    },
  ] as never

  test("the agent list marks an agent its own sign-in said is signed out, and the card offers the moves", async () => {
    const { view, close } = card({ agentHealth: async () => rows })
    const hint = await view.findByTestId("new-task-signed-out")
    expect(hint.textContent).toBe(
      "Claude Code isn’t signed in. Choose another agent, or sign in from Setup.",
    )
    expect(
      rtl.within(hint).getByRole("link", { name: "sign in from Setup" }).getAttribute("href"),
    ).toBe("#/setup")
    rtl.act(() => {
      rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "New task: agent" }), {
        key: "ArrowDown",
      })
    })
    const list = await rtl.within(document.body).findByRole("listbox")
    const notes = [...list.querySelectorAll('[role="option"]')].map((option) => [
      option.textContent?.includes("Claude Code") ? "Claude Code" : "Codex",
      option.querySelector(".q-start-mi-note")?.textContent ?? null,
    ])
    // An unknown sign-in is not marked: only what the agent said.
    expect(notes).toEqual([
      ["Claude Code", "Not signed in"],
      ["Codex", null],
    ])
    rtl.act(() => {
      chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: "Codex" }))
    })
    expect(view.queryByTestId("new-task-signed-out")).toBeNull()
    expect(close).not.toHaveBeenCalled()
  })

  test("without the agents' results nothing is marked", () => {
    const { view } = card()
    expect(view.queryByTestId("new-task-signed-out")).toBeNull()
  })
})

test("New review never offers a current-branch prompt for a typed branch name", () => {
  const { view } = card({ initialKind: "review" })
  terminal(view)
  const field = view.getByTestId("new-task-field")
  expect(view.getByTestId("new-task-command").textContent).toContain("the current branch")
  rtl.fireEvent.change(field, { target: { value: "feature/checkout" } })
  expect(view.queryByTestId("new-task-command")).toBeNull()
  rtl.fireEvent.change(field, { target: { value: "42" } })
  expect(view.getByTestId("new-task-command").textContent).toContain("42")
})
