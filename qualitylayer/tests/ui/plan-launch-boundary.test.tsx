import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { setBranchApi } = await import("../../src/ui/start-branch.ts")
const { resetTurnProjection } = await import("../../src/ui/turn/projection.ts")
const { routeHash } = await import("../../src/ui/hooks.ts")
const { setDocumentFullSize, useDocumentFullSize } = await import("../../src/ui/docs/mode.ts")

import type { Api } from "../../src/ui/api.ts"
import type { RunAdapter } from "../../src/ui/run-context.tsx"
import type { BranchApi } from "../../src/ui/start-branch.ts"

afterEach(() => {
  rtl.cleanup()
  setBranchApi(null)
  resetTurnProjection()
  setDocumentFullSize(false)
  for (const key of [
    "qualitylayer-route",
    "qualitylayer-nav",
    "qualitylayer-rail",
    "qualitylayer-terminal-layout",
    "qualitylayer-terminal-visibility-v1",
    "qualitylayer-terminal-handovers-v1",
  ])
    localStorage.removeItem(key)
  window.history.replaceState(null, "", "/")
})
afterAll(() => unmountDom(rtl))

async function mount(
  options: {
    gate?: Api["gate"]
    start?: RunAdapter["start"]
    branch?: BranchApi
    limits?: RunAdapter["limits"]
  } = {},
) {
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/01-plan.md`)
  const world = createDemoApi(undefined, "plan", {}, "plan-approve")
  const gate = mock(options.gate ?? world.api.gate)
  const native = createDemoRunAdapter()
  const start = mock(options.start ?? native.start)
  setBranchApi(
    options.branch ?? {
      read: async () => ({
        branch: "ql/fixture",
        base: "main",
        onBase: false,
        suggested: "ql/fixture",
      }),
      create: async () => {
        throw new Error("Selection never creates a branch")
      },
    },
  )
  const view = rtl.render(
    <App
      api={{ ...world.api, gate }}
      events={false}
      runAdapter={{
        ...native,
        ...(options.limits ? { limits: options.limits } : {}),
        start,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
    />,
  )
  await view.findByRole("button", { name: "Approve Plan" })
  return { view, gate, start, world }
}

async function choose(view: ReturnType<typeof rtl.render>, label: string, name: string) {
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, rtl.within(document.body).getByRole("option", { name }))
}

test("opening and cancelling the build card approves nothing and starts nothing", async () => {
  const { view, gate, start } = await mount()
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  const card = await view.findByRole("dialog", { name: "Start the build" })
  expect(gate).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
  expect(
    view.queryByText("Could not send your decision. Your draft is kept; try again."),
  ).toBeNull()
  rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Cancel" }))
  expect(gate).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
})

test("approval refusal retains selected launch options and cannot call native Start", async () => {
  const { view, gate, start } = await mount({
    gate: async () => {
      throw new Error("Plan revision changed")
    },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  await view.findByRole("dialog", { name: "Start the build" })
  await choose(view, "Build: agent", "Codex")
  await choose(view, "Build: effort", "Medium")
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
  await rtl.within(view.getByRole("dialog", { name: "Start the build" })).findByRole("alert")
  await rtl.waitFor(() => expect(gate).toHaveBeenCalledTimes(1))
  expect(start).not.toHaveBeenCalled()
  expect(view.getByRole("combobox", { name: "Build: agent" }).textContent).toContain("Codex")
  expect(window.location.hash).toContain("01-plan.md")
  expect(view.getByRole("combobox", { name: /^Build: effort/ }).textContent).toContain("Medium")
})

test("pending approval locks choices; failed native launch retries once without approving the Plan twice", async () => {
  const release = Promise.withResolvers<void>()
  let worldGate: Api["gate"] | undefined
  let attempts = 0
  const native = createDemoRunAdapter()
  const { view, gate, start, world } = await mount({
    gate: async (...args) => {
      await release.promise
      if (!worldGate) throw new Error("Gate fixture missing")
      return worldGate(...args)
    },
    start: async (request) => {
      if (++attempts === 1) throw new Error("Host refused; approved Plan kept")
      return native.start(request)
    },
  })
  worldGate = world.api.gate
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  await view.findByRole("dialog", { name: "Start the build" })
  await choose(view, "Build: agent", "Codex")
  await choose(view, "Build: effort", "Medium")
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
  await rtl.waitFor(() => expect(gate).toHaveBeenCalledTimes(1))
  expect(start).not.toHaveBeenCalled()
  expect((view.getByRole("combobox", { name: "Build: agent" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  await rtl.act(async () => release.resolve())
  await rtl
    .within(view.getByRole("dialog", { name: "Start the build" }))
    .findByText("Host refused; approved Plan kept")
  expect(gate).toHaveBeenCalledTimes(1)
  expect(start).toHaveBeenCalledTimes(1)
  expect(window.location.hash).toContain("/implement")
  expect(view.getAllByRole("dialog", { name: "Start the build" })).toHaveLength(1)
  expect(view.getByRole("combobox", { name: "Build: agent" }).textContent).toContain("Codex")
  expect(view.getByRole("combobox", { name: /^Build: effort/ }).textContent).toContain("Medium")
  rtl.fireEvent.click(view.getByRole("button", { name: "Retry start" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  expect(gate).toHaveBeenCalledTimes(1)
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    agent: "codex",
    settings: { effort: "medium" },
  })
  expect(start.mock.calls[0]?.[0].settings).not.toHaveProperty("perm")
  expect(start.mock.calls[1]?.[0].idempotencyKey).toBe(start.mock.calls[0]?.[0].idempotencyKey)
})

test("Codex at 0 % of its week, running on credits, still starts the build from Approve & start", async () => {
  const { demoLimits } = await import("../../src/ui/demo/limits.ts")
  const { view, gate, start } = await mount({ limits: async () => demoLimits("?limits=credits") })
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  const card = await view.findByRole("dialog", { name: "Start the build" })
  await choose(view, "Build: agent", "Codex")
  await rtl.within(card).findByTestId("start-credits")
  rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Approve & start" }))
  await rtl.waitFor(() => expect(gate).toHaveBeenCalledTimes(1))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0].agent).toBe("codex")
})

test("a Plan approval turned into changes keeps Plan and cannot launch", async () => {
  const { view, start } = await mount({
    gate: async () => ({ target: "01-plan.md", decision: "changes", turned: true, sent: 1 }),
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  await view.findByRole("dialog", { name: "Start the build" })
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
  await rtl.within(view.getByRole("dialog", { name: "Start the build" })).findByRole("alert")
  expect(start).not.toHaveBeenCalled()
  expect(window.location.hash).toContain("01-plan.md")
})

for (const destination of ["another step", "another task", "unmount"] as const)
  test(`a late successful Plan approval does not navigate after ${destination}`, async () => {
    const release = Promise.withResolvers<void>()
    const { view, gate, start, world } = await mount({
      gate: async () => {
        // Only the answer: a task whose build now waits to start opens Implement by a rule of its own.
        await release.promise
        return { target: "01-plan.md", decision: "approved" }
      },
      start: async () => {
        throw new Error("Synthetic native failure preserves this approved task")
      },
    })
    rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
    await view.findByRole("dialog", { name: "Start the build" })
    rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
    await rtl.waitFor(() => expect(gate).toHaveBeenCalledTimes(1))
    const other = (await world.api.tasks()).find((task) => task.id !== DEMO_TASK_ID)
    if (!other) throw new Error("Missing other task fixture")
    if (destination === "unmount") view.unmount()
    else
      await rtl.act(async () => {
        window.location.hash = routeHash({
          view: "task",
          id: destination === "another task" ? other.id : DEMO_TASK_ID,
          doc: destination === "another step" ? "verify" : null,
        })
        window.dispatchEvent(new HashChangeEvent("hashchange"))
      })
    const before = window.location.hash
    await rtl.act(async () => release.resolve())
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(window.location.hash).toBe(before)
  })

test("successful local approval leaves an already-open artifact and Reader for Implement", async () => {
  const { view, gate, start } = await mount({
    start: async () => {
      throw new Error("Synthetic retry stays available")
    },
  })
  await rtl.act(async () => {
    window.location.hash = routeHash({
      view: "task",
      id: DEMO_TASK_ID,
      doc: "artifacts/plan-limits.html",
    })
    window.dispatchEvent(new HashChangeEvent("hashchange"))
    setDocumentFullSize(true)
  })
  const Reader = () => <span data-testid="reader-flag">{String(useDocumentFullSize())}</span>
  const flag = rtl.render(<Reader />)
  expect(flag.getByTestId("reader-flag").textContent).toBe("true")
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve Plan" }))
  await view.findByRole("dialog", { name: "Start the build" })
  await rtl.waitFor(() =>
    expect(
      (view.getByRole("button", { name: "Approve & start" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Approve & start" }))
  await rtl.waitFor(() => expect(gate).toHaveBeenCalledTimes(1))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(window.location.hash).toContain("/implement")
  expect(flag.getByTestId("reader-flag").textContent).toBe("false")
  expect(view.getByRole("button", { name: "Retry start" })).toBeTruthy()
})

test("a background approval leaves the already-open implicit Plan in place without a start dialog", async () => {
  const { TaskView } = await import("../../src/ui/TaskView.tsx")
  const { demoTask } = await import("../../src/ui/demo/task/index.ts")
  const world = createDemoApi(undefined, "plan", {}, "plan-approve")
  const go = mock(() => {})
  const props = {
    doc: null,
    version: 1,
    theme: "light",
    api: world.api,
    go,
    reload: () => {},
    onCopy: () => {},
    railOpen: false,
    onRail: () => {},
  }
  const view = rtl.render(<TaskView {...props} task={demoTask("plan-approve")} />)
  await view.findByRole("button", { name: "Approve Plan" })
  view.rerender(<TaskView {...props} task={demoTask("now")} />)
  expect(go).not.toHaveBeenCalled()
  expect(view.queryByTestId("implement-start")).toBeNull()
  expect(view.queryByRole("dialog", { name: "Start the build" })).toBeNull()
})
