import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG, type DefaultsAgent } from "../../src/core/config-values.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl = await mountDom()
const { NewTask } = await import("../../src/ui/NewTask.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")

import type { RunAdapter } from "../../src/ui/run-context.tsx"

const INSTALLED = ["claude-code", "codex", "pi", "opencode"].map((agent) => ({
  agent,
  label: agent,
  file: "/fixture/settings",
  models: [],
  current: null,
  recommended: "",
  effort: null,
  efforts: [],
  runnable: true,
  fastModeModels: agent === "claude-code" ? ["opus"] : agent === "codex" ? ["gpt-6.1-sol"] : [],
})) as import("../../src/ui/api.ts").SubagentModels[]
async function choose(view: ReturnType<typeof rtl.render>, label: string, option: string) {
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: option }))
}

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

async function pickBranch(view: ReturnType<typeof rtl.render>, option: string) {
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "New task: branch" }), {
    key: "ArrowDown",
  })
  await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: new RegExp(option) }))
}

test("Chat allocates immediately with its initial request and no workflow launch", async () => {
  const { view, start, started } = runCard(
    DEFAULT_CONFIG,
    undefined,
    true,
    undefined,
    undefined,
    undefined,
    "chat",
  )
  rtl.fireEvent.change(view.getByTestId("new-task-field"), { target: { value: "Fix the API" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start chat" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    allocateTask: true,
    purpose: { kind: "new-task", type: "chat", request: "Fix the API" },
    settings: { answers: "app" },
  })
  expect(started).toHaveBeenCalledTimes(1)
})

test("new planning starts with app answers, no Fast override and no view of its own, despite legacy answers", async () => {
  const config = { ...DEFAULT_CONFIG, agentView: "terminal" as const, answers: "terminal" as const }
  const { view, start } = runCard(config)
  expect(view.queryByRole("checkbox", { name: /Fast/ })).toBeNull()
  expect(view.queryByText("Where you answer")).toBeNull()
  expect(view.queryByText("How agent sessions show")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].settings).toMatchObject({ answers: "app" })
  expect(start.mock.calls[0]?.[0].settings).not.toHaveProperty("agentView")
  expect(start.mock.calls[0]?.[0].settings).not.toHaveProperty("fastMode")
  expect(config).toMatchObject({ agentView: "terminal", answers: "terminal" })
})

for (const [field, next] of [
  ["model", "Sonnet 5.6"],
  ["agent", "Pi"],
] as const) {
  test(`planning leaves native Fast untouched when switching ${field} to ${next}`, async () => {
    const { view, start } = runCard()
    await choose(view, `New task: ${field === "model" ? "planner" : field}`, next)
    expect(view.queryByRole("checkbox", { name: "New task: Fast mode" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0].settings).not.toHaveProperty("fastMode")
  })
}

function runCard(
  config = DEFAULT_CONFIG,
  startImpl?: RunAdapter["start"],
  supported = true,
  initialAgent?: DefaultsAgent,
  supportReason = "App agent sessions are unavailable on this computer.",
  limits?: RunAdapter["limits"],
  initialKind?: "task" | "chat",
) {
  const adapter = { ...createDemoRunAdapter(), ...(limits ? { limits } : {}) }
  const start = mock(startImpl ?? adapter.start)
  const close = mock(() => {})
  const copy = mock((_text: string, _note: string) => {})
  const started = mock((_run: import("../../src/ui/run-context.tsx").RunWindow) => {})
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <NewTask
        config={config}
        installed={INSTALLED}
        initialAgent={initialAgent}
        initialKind={initialKind}
        projects={[{ id: "demo", name: "Demo", paths: ["/tmp/demo"], lastSeen: 1 }]}
        project="demo"
        prompt="Fix the API"
        onPrompt={() => {}}
        onCopy={copy}
        onClose={close}
        onStarted={started}
        runSupport={{
          supported,
          canStart: true,
          canConfigure: true,
          reason: supported ? undefined : supportReason,
        }}
      />
    </RunProvider>,
  )
  return { view, start, close, started, copy }
}

test("New task retains selected files after a failed start and sends the same bytes on retry", async () => {
  let attempts = 0
  const adapter = createDemoRunAdapter()
  const { view, start } = runCard(DEFAULT_CONFIG, async (request) => {
    if (++attempts === 1) throw new Error("Native client unavailable")
    return adapter.start(request)
  })
  const file = new File(["launch log"], "launch.log", { type: "text/plain" })
  rtl.fireEvent.change(view.getByLabelText("Attach files"), { target: { files: [file] } })
  expect(view.getByRole("button", { name: "Remove launch.log" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await view.findByText("Native client unavailable")
  expect(view.getByRole("button", { name: "Remove launch.log" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  expect(start.mock.calls[0]?.[1]).toEqual([file])
  expect(start.mock.calls[1]?.[1]).toEqual([file])
  expect(start.mock.calls[0]?.[0].idempotencyKey).toBe(start.mock.calls[1]?.[0].idempotencyKey)
})

test("New task removes selected files before start and gives changed files a fresh retry identity", async () => {
  const { view, start } = runCard(DEFAULT_CONFIG, async () => {
    throw new Error("Try later")
  })
  const input = view.getByLabelText("Attach files")
  rtl.fireEvent.change(input, { target: { files: [new File(["one"], "one.log")] } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await view.findByText("Try later")
  rtl.fireEvent.click(view.getByRole("button", { name: "Remove one.log" }))
  expect(view.queryByRole("button", { name: "Remove one.log" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  expect(start.mock.calls[1]?.[1]).toEqual([])
  expect(start.mock.calls[0]?.[0].idempotencyKey).not.toBe(start.mock.calls[1]?.[0].idempotencyKey)
})

test("New task accepts a pasted log and refuses an unsupported selection without losing it", () => {
  const { view } = runCard()
  const file = new File(["pasted log"], "pasted.log", { type: "text/plain" })
  rtl.fireEvent.paste(view.getByTestId("new-task-field"), { clipboardData: { files: [file] } })
  expect(view.getByRole("button", { name: "Remove pasted.log" })).toBeTruthy()
  rtl.fireEvent.change(view.getByLabelText("Attach files"), {
    target: { files: [new File(["exe"], "unsupported.exe")] },
  })
  expect(view.getByRole("alert").textContent).toContain("not an image")
  expect(view.getByRole("button", { name: "Remove pasted.log" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Remove unsupported.exe" })).toBeNull()
})

test("external copied planning requests use the agent chat despite a legacy App answer default", async () => {
  const { view, copy } = runCard({ ...DEFAULT_CONFIG, answers: "app" }, undefined, false)
  rtl.fireEvent.click(view.getByTestId("new-task-copy"))
  await rtl.waitFor(() => expect(copy).toHaveBeenCalledTimes(1))
  expect(copy.mock.calls[0]?.[0]).not.toContain("Answer in QualityLayer")
  expect(copy.mock.calls[0]?.[0]).toContain("terminal")
})

test("an explicit first-run agent wins over automatic installed priority", async () => {
  const { view, start } = runCard(DEFAULT_CONFIG, undefined, true, "codex")
  expect(view.getByTestId("new-task").getAttribute("data-agent")).toBe("codex")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].agent).toBe("codex")
  expect(start.mock.calls[0]?.[0].settings).not.toHaveProperty("perm")
})

test("the launch names no permission, so Settings' default applies whatever level it holds", async () => {
  for (const perm of ["own", "fewer", "bypass"] as const) {
    const { view, start } = runCard({ ...DEFAULT_CONFIG, perm })
    // The level is named, never a control here.
    expect(view.getByText("Permissions").closest(".q-nt-row")?.querySelector("button")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0].settings, perm).not.toHaveProperty("perm")
    expect(start.mock.calls[0]?.[0].confirmBypass).toBeUndefined()
    view.unmount()
  }
})

test("failed start keeps the request and reuses its transaction key", async () => {
  const { view, start, close } = runCard(DEFAULT_CONFIG, async () => {
    throw new Error("Host did not become ready; branch kept")
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  expect((await view.findByRole("alert")).textContent).toContain("branch kept")
  expect(close).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  expect(start.mock.calls[0]?.[0].idempotencyKey).toBe(start.mock.calls[1]?.[0].idempotencyKey)
})

for (const [choice, works] of [
  ["Current branch", "checkout"],
  ["New worktree", "worktree"],
] as const)
  test(`changing a refused new branch to ${choice} removes its obsolete error before a fresh explicit start`, async () => {
    const adapter = createDemoRunAdapter()
    let attempts = 0
    const conflict = "Another managed run is working in this checkout; its branch cannot change."
    const { view, start, close } = runCard(DEFAULT_CONFIG, async (request, files) => {
      if (++attempts === 1) throw new Error(conflict)
      return adapter.start(request, files)
    })
    await pickBranch(view, "New branch")
    rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
    await view.findByText(conflict)
    expect(start.mock.calls[0]?.[0].works).toBe("branch")
    await pickBranch(view, choice)
    expect(view.queryByText(conflict)).toBeNull()
    expect(start).toHaveBeenCalledTimes(1)
    expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe("Fix the API")
    rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
    await rtl.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[1]?.[0].works).toBe(works)
    expect(start.mock.calls[1]?.[0].idempotencyKey).not.toBe(
      start.mock.calls[0]?.[0].idempotencyKey,
    )
    if (works === "checkout") expect(start.mock.calls[1]?.[0]).not.toHaveProperty("branch")
  })

test("native answer destination survives a failed launch and retries with the same key", async () => {
  const { view, start, close } = runCard({ ...DEFAULT_CONFIG, answers: "terminal" }, async () => {
    throw new Error("Launch failed")
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await view.findByText("Launch failed")
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    allocateTask: true,
    settings: { answers: "app" },
  })
  expect(close).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  expect(start.mock.calls[1]?.[0].settings?.answers).toBe("app")
  expect(start.mock.calls[1]?.[0].idempotencyKey).toBe(start.mock.calls[0]?.[0].idempotencyKey)
})
test("new tasks start fresh and never hijack an existing session", async () => {
  const adapter = createDemoRunAdapter()
  const existing = await adapter.start({
    agent: "codex",
    purpose: { kind: "new-task", request: "Existing request" },
    cwd: "/tmp/demo",
    idempotencyKey: "existing",
  })
  const start = mock(adapter.start)
  const control = mock(adapter.control)
  const close = mock(() => {})
  const copy = mock(() => {})
  const view = rtl.render(
    <RunProvider
      adapter={{
        ...adapter,
        list: async () => [{ ...existing, status: "running" }],
        start,
        control,
      }}
    >
      <NewTask
        config={DEFAULT_CONFIG}
        installed={INSTALLED}
        projects={[{ id: "demo", name: "Demo", paths: ["/tmp/demo"], lastSeen: 1 }]}
        project="demo"
        prompt="My unsent request"
        onPrompt={() => {}}
        onCopy={copy}
        onClose={close}
        runSupport={{ supported: true, canStart: true, canConfigure: true }}
      />
    </RunProvider>,
  )
  expect(view.queryByRole("radio", { name: "Existing App session" })).toBeNull()
  expect(view.queryByText("Continue an existing App session")).toBeNull()
  expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe(
    "My unsent request",
  )
  expect(start).not.toHaveBeenCalled()
  expect(control).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
})

test("server Windows support controls the choice independently of client platform", () => {
  const { view, start } = runCard(DEFAULT_CONFIG, undefined, false)
  expect(view.getByText("App agent sessions are unavailable on this computer.")).toBeTruthy()
  expect(view.getByRole("radio", { name: "In the App" }).hasAttribute("data-disabled")).toBe(true)
  expect(view.getByRole("radio", { name: "In my own agent" }).getAttribute("aria-checked")).toBe(
    "true",
  )
  expect(view.queryByRole("button", { name: "Start planning" })).toBeNull()
  expect(view.getByTestId("new-task-copy")).toBeTruthy()
  expect(start).not.toHaveBeenCalled()
})

test("a supplied runtime reason keeps the request and usable terminal fallback", () => {
  const { view, start } = runCard(
    DEFAULT_CONFIG,
    undefined,
    false,
    undefined,
    "Native terminal capability check failed.",
  )
  expect(view.getByText("Native terminal capability check failed.")).toBeTruthy()
  expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe("Fix the API")
  expect((view.getByTestId("new-task-copy") as HTMLButtonElement).disabled).toBe(false)
  expect(view.getByRole("radio", { name: "In the App" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Start planning" })).toBeNull()
  expect(start).not.toHaveBeenCalled()
})

test("the terminal prompt sends no model, workers or permission overrides and starts nothing", async () => {
  const { view, start } = runCard({ ...DEFAULT_CONFIG, perm: "fewer" })
  rtl.fireEvent.click(view.getByRole("radio", { name: "In my own agent" }))
  expect(view.queryByRole("button", { name: "Start planning" })).toBeNull()
  expect(view.queryByRole("combobox", { name: "New task: planner" })).toBeNull()
  expect(view.getByRole("radio", { name: "In my own agent" }).getAttribute("aria-checked")).toBe(
    "true",
  )
  expect(view.getByTestId("new-task-command").textContent).toBe(
    "Using QualityLayer in the terminal, start feature: Fix the API",
  )
  expect(start).not.toHaveBeenCalled()
})

test("native worktree sends the folder and branch its name gives, without asking for either", async () => {
  const { view, start } = runCard()

  await pickBranch(view, "New worktree")
  expect(view.queryByRole("textbox", { name: /folder/i })).toBeNull()
  rtl.fireEvent.change(view.getByRole("textbox", { name: "New task: worktree name" }), {
    target: { value: "isolated" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    works: "worktree",
    branch: "feat/isolated",
    worktreePath: "/tmp/.qualitylayer-worktrees/demo-isolated",
  })
  expect(start.mock.calls[0]?.[0].settings?.typeFrom).toBeUndefined()
})

test("New task starts through frozen API choices without copying and closes only after ready", async () => {
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const copy = mock(() => {})
  const close = mock(() => {})
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <NewTask
        config={DEFAULT_CONFIG}
        installed={INSTALLED}
        projects={[{ id: "demo", name: "Demo", paths: ["/tmp/demo"], lastSeen: 1 }]}
        project="demo"
        prompt="Fix the API"
        onPrompt={() => {}}
        onCopy={copy}
        onClose={close}
        runSupport={{ supported: true, canStart: true, canConfigure: true }}
      />
    </RunProvider>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    purpose: { kind: "new-task", request: "Fix the API" },
    cwd: "/tmp/demo",
    works: "checkout",
  })
  expect(copy).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(1)
  const result = (await start.mock.results[0]?.value) as
    | Awaited<ReturnType<RunAdapter["start"]>>
    | undefined
  expect(result?.task).toBeUndefined()
  expect(result?.cwd).toBe("/tmp/demo")
})

test("Home and sidebar do not promote unbound new-task attempts into task rows", async () => {
  const { App } = await import("../../src/ui/App.tsx")
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  const { demoRun } = await import("../../src/ui/demo/agent-window.ts")
  const adapter = createDemoRunAdapter()
  const unbound = {
    ...demoRun("starting"),
    id: "unbound",
    task: undefined,
    title: "Task not created yet",
    purpose: { kind: "new-task" as const, request: "Build it" },
  }
  const failed = {
    ...unbound,
    id: "failed",
    title: "Failed start kept its branch",
    purpose: { ...unbound.purpose, title: "Failed start kept its branch" },
    status: "failed" as const,
    error: "Host did not become ready",
  }
  const list = mock(async () => [unbound, failed])
  const view = rtl.render(
    <App
      api={createDemoApi(() => {}).api}
      events={false}
      runAdapter={{
        ...adapter,
        list,
        support: () => ({ supported: true }),
      }}
    />,
  )
  await rtl.waitFor(() => expect(list).toHaveBeenCalled())
  await view.findByTestId("home")
  expect(view.queryAllByTestId("managed-run-line")).toHaveLength(0)
  expect(view.queryAllByTestId("managed-run-item")).toHaveLength(0)
})

test("the next App open shows the recorded quit failure without claiming Stop succeeded", async () => {
  const { App } = await import("../../src/ui/App.tsx")
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  const adapter = createDemoRunAdapter()
  const view = rtl.render(
    <App
      api={createDemoApi(() => {}).api}
      events={false}
      runAdapter={{
        ...adapter,
        support: () => ({
          supported: true,
          canStart: true,
          canConfigure: true,
          appQuitFailure: {
            at: 1,
            reason: "app-quit",
            failures: [
              { run: "run-one", message: "The host's process identity could not be confirmed" },
            ],
          },
        }),
      }}
    />,
  )
  const warning = await view.findByRole("alert")
  expect(warning.textContent).toContain("Some agents could not be stopped when the App quit.")
  expect(warning.textContent).toContain("The host's process identity could not be confirmed")
})

test("App planning requests canonical allocation and reports the task before closing", async () => {
  const demo = createDemoRunAdapter()
  const { view, start, started, close } = runCard(DEFAULT_CONFIG, async (request) => ({
    ...(await demo.start(request)),
    task: "demo~allocated-task",
    startPhase: "task-created",
    status: "starting",
  }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(started).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].allocateTask).toBe(true)
  expect(started.mock.calls[0]?.[0]).toMatchObject({
    task: "demo~allocated-task",
    startPhase: "task-created",
    status: "starting",
  })
  expect(close).toHaveBeenCalledTimes(1)
})

test("New task says when Codex's limit is used up and the work runs on paid credits, beside Start planning", async () => {
  const { demoLimits } = await import("../../src/ui/demo/limits.ts")
  const { view } = runCard(DEFAULT_CONFIG, undefined, true, "codex", undefined, async () =>
    demoLimits("?limits=credits"),
  )
  const note = await view.findByTestId("new-task-credits")
  expect(note.textContent).toBe("Weekly limit used · running on credits (balance 12,999.67)")
  expect(view.getByRole("button", { name: "Start planning" })).toBeTruthy()
})

test("New task says nothing about credits for an agent with limit left", async () => {
  const { demoLimits } = await import("../../src/ui/demo/limits.ts")
  const { view } = runCard(DEFAULT_CONFIG, undefined, true, "claude-code", undefined, async () =>
    demoLimits("?limits=credits"),
  )
  await view.findByRole("button", { name: "Start planning" })
  await rtl.waitFor(() => expect(view.queryByTestId("new-task-credits")).toBeNull())
})

test("a fresh card opens at Feature and Plan with QualityLayer", () => {
  const { view } = runCard()
  expect(view.getByRole("radio", { name: "Feature" }).getAttribute("aria-checked")).toBe("true")
  const plan = view.getByRole("radio", { name: "Plan with QualityLayer" })
  expect(plan.getAttribute("aria-checked")).toBe("true")
  expect(plan.textContent).not.toContain("Default")
  expect(view.getByRole("radio", { name: "Existing plan" }).getAttribute("aria-checked")).toBe(
    "false",
  )
  expect(view.getByRole("button", { name: "Start planning" })).toBeTruthy()
  // Chat is not a kind of task: it has its own card, from the + menu.
  expect(view.queryByRole("radio", { name: "Chat" })).toBeNull()
})

test("an existing plan pasted in the request travels as the adopted original, other files as context", async () => {
  const { view, start } = runCard()
  rtl.fireEvent.click(view.getByRole("radio", { name: "Existing plan" }))
  expect(view.getByText("Paste the plan")).toBeTruthy()
  const context = new File(["notes"], "notes.txt", { type: "text/plain" })
  rtl.fireEvent.change(view.getByLabelText("Attach files"), { target: { files: [context] } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Start from this plan" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    allocateTask: true,
    purpose: { kind: "new-task", type: "feature", fromPlan: "pasted-plan.md" },
  })
  const sent = start.mock.calls[0]?.[1] as File[]
  expect(sent.map((file) => file.name)).toEqual(["pasted-plan.md", "notes.txt"])
  expect(await sent[0]?.text()).toBe("Fix the API")
})

test("an existing plan says one thing in words: what it skips; the rest is a tooltip, a short placeholder and a short footer", () => {
  const { view } = runCard()
  rtl.fireEvent.click(view.getByRole("radio", { name: "Existing plan" }))
  expect(
    view.getByText("Maps your plan onto the Plan. You still approve it before any code."),
  ).toBeTruthy()
  expect(view.queryByText(/kept exactly as given/)).toBeNull()
  expect(view.getByRole("button", { name: /kept exactly as given/ })).toBeTruthy()
  expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).placeholder).toBe(
    "Paste the text or a shared link, choose an artifact or attach a .md, .txt or .html file",
  )
})
