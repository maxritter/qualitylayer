import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import type { Route } from "../../src/ui/hooks-route.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { Overview } = await import("../../src/ui/board/Overview.tsx")
const { offlineNotice } = await import("../../src/ui/board/presentation.ts")
afterEach(() => {
  rtl.cleanup()
  window.location.hash = ""
})
afterAll(() => unmountDom(rtl))

const card = (id: string, patch: Partial<BoardCard> = {}): BoardCard => ({
  id,
  title: `Card ${id}`,
  priority: "normal",
  agent: "codex",
  state: "needs-you",
  stage: "implement",
  status: "Start the build",
  task: `task-${id}`,
  updated: 1,
  context: [],
  ...patch,
})
const board = (cards: BoardCard[], agents = ["codex", "claude-code"]): BoardState => ({
  revision: 1,
  paused: false,
  agents,
  cards,
  inbox: [],
  activity: [],
})
const studio = { id: "studio", name: "Studio Mac", connected: true, agents: ["claude-code"] }

test("the notice names an agent a queued or running card needs that cannot run, here or on a machine", () => {
  const remote = card("B-13", { machine: "studio" })
  expect(offlineNotice([{ board: board([remote]) }], [studio])?.text).toBe(
    "Codex unavailable on Studio Mac",
  )
  // While the machine list or its agents are unknown, nothing reads offline.
  expect(offlineNotice([{ board: board([remote]) }], undefined)).toBeUndefined()
  expect(
    offlineNotice(
      [{ board: board([remote]) }],
      [{ id: "studio", name: "Studio Mac", connected: true }],
    ),
  ).toBeUndefined()
  // A disconnected or removed machine takes its agents offline with it.
  expect(offlineNotice([{ board: board([remote]) }], [{ ...studio, connected: false }])?.text).toBe(
    "Codex offline on Studio Mac",
  )
  expect(offlineNotice([{ board: board([remote]) }], [])?.text).toBe("Codex offline on studio")
  // A local agent that is not installed; ideas and shipped cards need nothing yet.
  const local = board([card("B-1"), card("B-2", { state: "idea" })], ["claude-code"])
  expect(offlineNotice([{ board: local }], [])?.text).toBe("Codex not installed")
  expect(
    offlineNotice([{ board: board([card("B-2", { state: "idea" })], []) }], []),
  ).toBeUndefined()
  const two = offlineNotice([{ board: local }, { board: board([remote]) }], [studio])
  expect(two).toEqual({
    text: "2 agents unavailable",
    title: "Codex not installed, Codex unavailable on Studio Mac",
    machineOffline: false,
    setUp: "Codex",
  })
})

function overview(cards: BoardCard[], machines: (typeof studio)[] | undefined) {
  const go = mock<(route: Route) => void>()
  const open = mock()
  const view = rtl.render(
    <Overview
      groups={[{ project: "pay", name: "Payments", board: board(cards) }]}
      go={go}
      search=""
      filter="all"
      add={mock()}
      open={open}
      history={mock()}
      mutate={mock(async () => true)}
      busy={false}
      machines={machines}
    />,
  )
  return { view, go, open }
}

test("a card whose agent its machine lacks says so beside the agent", () => {
  const { view } = overview([card("B-13", { machine: "studio" })], [studio])
  const tile = view.container.querySelector('[data-card="B-13"]')
  expect(tile?.querySelector(".bb-agent")?.textContent).toBe("Codex· Unavailable")
  // The agent names its machine in its tooltip, so the row keeps one chip.
  expect(tile?.querySelector(".bb-agent")?.getAttribute("title")).toBe(
    "Codex unavailable on Studio Mac",
  )
  expect(tile?.querySelector(".bb-machine-chip")).toBeNull()
})

test("while machines load a remote card reads online and opens its task; once loaded, a removed machine reads offline on tile and click alike", () => {
  const remote = card("B-13", {
    state: "active",
    status: "Building",
    machine: "gone",
    remote: { machine: "gone", task: "r~t", repoId: "r", checkout: "/srv/r", branch: "main" },
  })
  const loading = overview([remote], undefined)
  expect(loading.view.container.textContent).not.toContain("Offline")
  rtl.fireEvent.click(loading.view.container.querySelector('[data-card="B-13"]') as Element)
  expect(loading.open).not.toHaveBeenCalled()
  rtl.cleanup()

  const loaded = overview([remote], [])
  expect(loaded.view.container.querySelector(".bb-machine-chip")?.textContent).toBe(
    "gone · Offline",
  )
  rtl.fireEvent.click(loaded.view.container.querySelector('[data-card="B-13"]') as Element)
  expect(loaded.open).toHaveBeenCalledWith("B-13", "pay")
  expect(loaded.go).not.toHaveBeenCalled()
})

test("the demo Board is calm; with ?machine=offline it names the missing agent and Check again reads it anew", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const projects = [{ id: "pay", name: "acme/payments", paths: ["/demo/pay"], lastSeen: 1 }]
  const adapter = createDemoBoard({
    projects: () => projects,
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "task",
  })
  const original = globalThis.fetch
  const calm = demoAnswers("", adapter, { base: "http://localhost/" })
  const calmTargets = await (await calm("/api/projects/pay/board/targets"))?.json()
  expect(calmTargets.machines[0].agents).toEqual(["claude-code", "codex"])
  const answer = demoAnswers("?machine=offline", adapter, { base: "http://localhost/" })
  const asked: string[] = []
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push(new URL(String(input), "http://localhost/").pathname)
    return (await answer(input, init)) ?? new Response("", { status: 404 })
  }) as unknown as typeof fetch
  try {
    const view = rtl.render(<BoardPage projects={projects} go={mock()} />)
    const notice = await view.findByText("Codex unavailable on Studio Mac")
    expect(notice.getAttribute("role")).toBe("status")
    expect(notice.classList.contains("bb-attention")).toBe(true)
    const tile = view.container.querySelector('[data-card="B-13"]')
    expect(tile?.querySelector(".bb-agent")?.textContent).toBe("Codex· Unavailable")
    const targets = asked.filter((path) => path.endsWith("/board/targets")).length
    rtl.fireEvent.click(view.getByRole("button", { name: "Check again" }))
    await rtl.waitFor(() =>
      expect(asked.filter((path) => path.endsWith("/board/targets")).length).toBe(targets + 1),
    )
  } finally {
    globalThis.fetch = original
  }
})
