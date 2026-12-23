// The New task card open on Home: when it can stand there, what it keeps while the page around it
// changes, what can be picked up below it, and the demo days that show it.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { AgentHealth } from "../../src/core/agents/health-types.ts"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { Api } from "../../src/ui/api.ts"
import type { NewTaskCard } from "../../src/ui/new-task-card.ts"
import type { NewTaskDraft } from "../../src/ui/new-task-state.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { useState } = await import("react")
const { Home } = await import("../../src/ui/Home.tsx")
const { FirstRunHome } = await import("../../src/ui/FirstRunHome.tsx")
const { quickTaskState } = await import("../../src/ui/home/quick-task-state.ts")
const { readyToMerge } = await import("../../src/ui/home/PickUp.tsx")
const { keepFirstDraft, readFirstDraft } = await import("../../src/ui/first-draft.ts")
const { homeDayFrom, withHomeDay } = await import("../../src/ui/demo/home-day.ts")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { RunProvider } = await import("../../src/ui/run-context.tsx")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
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
const PROJECTS = [
  { id: "a", name: "api", paths: ["/r/a"], lastSeen: 20 },
  { id: "b", name: "website", paths: ["/r/b"], lastSeen: 10 },
]
const FACTORIES = {
  checkoutId: "a",
  defaultFactory: "ql/standard",
  factories: ["ql/standard", "ql/bugfix", "ql/pr-review-triage"].map((id) => ({
    ...{ id, name: id, valid: true, builtIn: true, description: id, stages: [] },
    kind: id === "ql/pr-review-triage" ? "review" : "task",
  })),
}
const factoryApi = {
  list: async () => FACTORIES,
  get: async ({ factoryId }: { factoryId: string }) => ({ treeDigest: factoryId, spec: null }),
} as unknown as NonNullable<NewTaskCard["factoryApi"]>

const base = (patch: Partial<NewTaskCard> = {}): NewTaskCard => ({
  config: DEFAULT_CONFIG,
  installed: [AGENT("claude-code"), AGENT("codex")],
  projects: PROJECTS,
  prompt: "",
  onPrompt: () => {},
  onCopy: async () => true,
  onClose: () => {},
  runSupport: { supported: true, canStart: true, canConfigure: true },
  factoryApi,
  ...patch,
})
const draft = (patch: Partial<NewTaskDraft> = {}): NewTaskDraft => ({
  request: "Add rate limits",
  where: "app",
  kind: "feature",
  start: "plan",
  files: [],
  agent: null,
  picks: {},
  branch: { works: "checkout", branchEdit: null, nameEdit: null },
  ...patch,
})
const lastStart = (works: "checkout" | "worktree") => ({
  ...DEFAULT_CONFIG,
  planning: {
    ...DEFAULT_CONFIG.planning,
    lastStart: {
      ...{
        at: 1,
        agent: "codex" as const,
        model: "",
        effort: "high" as const,
        perm: "own" as const,
      },
      ...{ permMode: "", runWhere: "app" as const, works },
    },
  },
})

describe("when the card can stand on Home", () => {
  test("it reads until support, agents and projects are known, and a failed read ends it", () => {
    expect(quickTaskState(undefined)).toBe("off")
    expect(quickTaskState(null)).toBe("reading")
    expect(quickTaskState(base({ runSupport: undefined }))).toBe("reading")
    expect(quickTaskState(base({ installed: null, reading: true }))).toBe("reading")
    expect(quickTaskState(base({ installed: null }))).toBe("off")
    expect(quickTaskState(base())).toBe("on")
  })

  test("it needs an agent this window may start, and a project", () => {
    expect(quickTaskState(base({ runSupport: { supported: false } }))).toBe("off")
    expect(quickTaskState(base({ runSupport: { supported: true, canStart: false } }))).toBe("off")
    const watching = { supported: true, canStart: true, canConfigure: false }
    expect(quickTaskState(base({ runSupport: watching }))).toBe("off")
    expect(quickTaskState(base({ installed: [] }))).toBe("off")
    expect(quickTaskState(base({ projects: [] }))).toBe("off")
  })

  test("a request with choices only the full card shows stays there", () => {
    const state = (patch: Partial<NewTaskDraft>, card: Partial<NewTaskCard> = {}) =>
      quickTaskState(base({ prompt: "Add rate limits", draft: draft(patch), ...card }))
    const worktree = { works: "worktree" as const, branchEdit: null, nameEdit: null }
    expect(state({})).toBe("on")
    expect(state({ where: "terminal" })).toBe("off")
    expect(state({ start: "existing" })).toBe("off")
    expect(state({ branch: worktree })).toBe("off")
    // A draft of another request holds nothing back.
    expect(state({ request: "Something else", where: "terminal" })).toBe("on")
    // Whoever built in a worktree last starts there again: typing must not take the card away.
    expect(state({ branch: worktree }, { config: lastStart("worktree") })).toBe("on")
    expect(
      state({ branch: { ...worktree, nameEdit: "mine" } }, { config: lastStart("worktree") }),
    ).toBe("off")
  })
})

const pullRequest = (patch: Record<string, unknown> = {}) =>
  ({
    ...{ url: "https://github.com/acme/web/pull/7", number: 7, state: "open", head: "abc" },
    ...{ base: "main", branch: "ql/x", threads: [], changesRequested: false, reviewers: [] },
    checks: [{ name: "test", result: "passed", detail: "passed" }],
    waiting: { threads: 0, threadIds: [], failing: 0, fixReady: false },
    ...{ stats: null, readAt: 1 },
    ...patch,
  }) as unknown as ReturnType<typeof detail>["pullRequest"]
const shipped = (id: string, patch: Record<string, unknown> = {}) =>
  summary({ id, title: id, stage: "shipped", pullRequest: pullRequest(patch) })

test("only an open pull request with every check passed and nothing asked is ready to merge", () => {
  const check = (result: string) => ({ checks: [{ name: "test", result, detail: "" }] })
  const tasks = [
    shipped("ready"),
    shipped("merged", { state: "merged" }),
    shipped("failing", check("failed")),
    shipped("running", check("pending")),
    shipped("unchecked", { checks: [] }),
    shipped("changes", { changesRequested: true }),
    shipped("threads", { waiting: { threads: 2, threadIds: ["1", "2"], failing: 0 } }),
    summary({ id: "building", stage: "implement", pullRequest: pullRequest() }),
    summary({ id: "none", stage: "shipped" }),
  ]
  expect(readyToMerge(tasks).map((task) => task.id)).toEqual(["ready"])
})

describe("the request kept across the tour", () => {
  const KEY = "qualitylayer-first-task-draft-v1"
  test("comes back as written; anything else is no draft", () => {
    expect(readFirstDraft()).toBeNull()
    expect(keepFirstDraft({ request: "Add rate limits", agent: "codex" })).toBe(true)
    expect(readFirstDraft()).toEqual({ request: "Add rate limits", agent: "codex" })
    for (const bad of [
      "{",
      "null",
      '{"request":1,"agent":"codex"}',
      '{"request":"a","agent":"x"}',
    ]) {
      localStorage.setItem(KEY, bad)
      expect(readFirstDraft()).toBeNull()
    }
  })

  test("a request too long to keep says so and leaves the kept one", () => {
    keepFirstDraft({ request: "short", agent: "other" })
    expect(keepFirstDraft({ request: "x".repeat(256_001), agent: "other" })).toBe(false)
    expect(readFirstDraft()?.request).toBe("short")
  })
})

describe("the demo's days", () => {
  const world = (day: Parameters<typeof withHomeDay>[1]) =>
    withHomeDay(
      createDemoApi(() => {}, "plan"),
      day,
    )
  test("the address names the day; any other leaves the demo as it is", () => {
    expect(homeDayFrom("?home=quiet")).toBe("quiet")
    expect(homeDayFrom("?home=busy")).toBeUndefined()
    const demo = createDemoApi(() => {}, "plan")
    expect(withHomeDay(demo, undefined)).toBe(demo)
  })

  test("quiet has a merge and ideas but no open task; running adds one; new has sessions only", async () => {
    const quiet = await world("quiet").api.tasks()
    expect(quiet.every((task) => task.stage === "shipped")).toBe(true)
    expect(readyToMerge(quiet).length).toBeGreaterThan(0)
    const running = await world("running").api.tasks()
    expect(running.filter((task) => task.stage !== "shipped")).toHaveLength(1)
    const fresh = world("new")
    expect(await fresh.api.tasks()).toEqual([])
    expect(fresh.board.read("pay").cards).toEqual([])
    const [first] = await fresh.api.projects()
    const found = await fresh.api.agentHistory?.sessions(first?.paths[0] ?? "")
    expect(found?.sessions.length).toBeGreaterThan(0)
  })
})

/** Home as the App holds it: the request and its draft live above the page. */
function Page({
  tasks = [],
  card = {},
  children,
}: {
  tasks?: ReturnType<typeof summary>[]
  card?: Partial<NewTaskCard>
  children?: (card: NewTaskCard) => React.ReactNode
}) {
  const [prompt, setPrompt] = useState("")
  const [kept, setKept] = useState<NewTaskDraft | null>(null)
  const [full, setFull] = useState(false)
  const shared = base({ prompt, onPrompt: setPrompt, draft: kept, onDraft: setKept, ...card })
  if (children) return children(shared)
  return (
    <>
      <Home
        api={{ task: async (id: string) => detail({ id }) } as unknown as Api}
        tasks={tasks}
        project=""
        agent=""
        need=""
        go={() => {}}
        onNeed={() => {}}
        onCopy={() => {}}
        reload={() => {}}
        onNewTask={() => setFull(true)}
        unfinished={prompt ? { request: prompt } : null}
        onContinueUnfinished={() => {}}
        onDiscardUnfinished={() => {}}
        card={shared}
        cardOpen={full}
      />
      <button type="button" onClick={() => setFull(false)}>
        Close full card
      </button>
      <output>{kept?.agent ?? "none"}</output>
    </>
  )
}
const page = (props: Parameters<typeof Page>[0] = {}) => {
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const draw = (next: Parameters<typeof Page>[0]) => (
    <RunProvider adapter={{ ...adapter, start }}>
      <Page {...next} />
    </RunProvider>
  )
  const view = rtl.render(draw(props))
  return { view, start, again: (next: Parameters<typeof Page>[0]) => view.rerender(draw(next)) }
}
type View = ReturnType<typeof page>["view"]
const field = (view: View) => view.getByTestId("new-task-field") as HTMLTextAreaElement
const type = (view: View, value: string) => rtl.fireEvent.change(field(view), { target: { value } })
const pressed = (view: View) =>
  rtl
    .within(view.getByRole("group", { name: "Start with" }))
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-pressed") === "true")?.textContent

const working = summary({
  ...{ id: "p~w", title: "Working", stage: "implement" as const },
  session: {
    ...{ agent: "claude-code", phase: "implement", state: "working", checkout: "/r/a" },
    ...{ heartbeat: Date.now(), since: Date.now() },
  } as never,
})
const waiting = summary({
  ...{ id: "p~v", title: "Your turn", stage: "verify" as const, verifyMode: "yours" as const },
  ...{ action: "final" as const, waitingSince: 1, gate: pendingGate("final") as never },
})

describe("the card on Home", () => {
  test("on a calm day All clear stands beside the title and the card replaces New task", async () => {
    const { view } = page()
    expect(view.getByTestId("all-clear").textContent).toBe("All clear")
    expect(view.queryByRole("button", { name: "New task" })).toBeNull()
    expect(view.queryByTestId("needs-you")).toBeNull()
    expect(field(view).getAttribute("rows")).toBe("2")
    // A page does not take the focus.
    expect(document.activeElement).not.toBe(field(view))
    await view.findByRole("group", { name: "Start with" })
  })

  test("a card that cannot start here leaves Home as it was", () => {
    const { view } = page({ card: { runSupport: { supported: false } } })
    expect(view.queryByTestId("quick-task")).toBeNull()
    expect(view.getByTestId("all-clear").textContent).toContain("Nothing waits on you")
    expect(view.getByRole("button", { name: "New task" })).toBeTruthy()
  })

  test("a start pressed from the review card is the one chosen", async () => {
    const { view } = page({
      card: { selectedTarget: { project: PROJECTS[0] as never, path: "/r/a" } },
    })
    type(view, "Totals are wrong")
    const press = (name: RegExp) => rtl.fireEvent.click(view.getByRole("button", { name }))
    await view.findByRole("button", { name: /bugfix/i })
    press(/review/i)
    expect(field(view).value).toBe("")
    press(/bugfix/i)
    expect(field(view).value).toBe("Totals are wrong")
    expect(pressed(view)?.toLowerCase()).toContain("bugfix")
    press(/review/i)
    press(/standard/i)
    expect(pressed(view)?.toLowerCase()).toContain("standard")
  })

  test("All options hands over the project shown, and closing returns to the request", async () => {
    const onTarget = mock((_target: unknown) => {})
    const tasks = [summary({ id: "b~s", project: "b", projectName: "website", stage: "shipped" })]
    const { view } = page({ tasks, card: { onTarget } })
    type(view, "Add rate limits")
    rtl.fireEvent.click(view.getByRole("button", { name: "All options" }))
    expect(onTarget.mock.calls[0]?.[0]).toMatchObject({ path: "/r/b" })
    expect(view.queryByTestId("quick-task")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Close full card" }))
    expect(field(view).value).toBe("Add rate limits")
    expect(document.activeElement).toBe(field(view))
  })

  test("while an agent works it is one line that opens with the focus", () => {
    const { view } = page({ tasks: [working] })
    expect(view.queryByTestId("new-task-field")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "What do you want to build?" }))
    expect(document.activeElement).toBe(field(view))
    expect(view.queryByRole("group", { name: "Start with" })).toBeNull()
  })

  test("someone writing keeps the field and the focus as tasks begin to run and to need them", () => {
    const { view, again } = page()
    const before = field(view)
    before.focus()
    type(view, "Add rate limits")
    again({ tasks: [working] })
    expect(field(view)).toBe(before)
    again({ tasks: [working, waiting] })
    expect(view.getByTestId("needs-you")).toBeTruthy()
    expect(field(view)).toBe(before)
    expect(document.activeElement).toBe(before)
    expect(view.queryByTestId("unfinished-request")).toBeNull()
  })

  test("a task that needs them takes the page while nothing is written", () => {
    const { view } = page({ tasks: [waiting] })
    expect(view.queryByTestId("quick-task")).toBeNull()
    expect(view.getByTestId("needs-you")).toBeTruthy()
    expect(view.getByRole("button", { name: "New task" })).toBeTruthy()
  })
})

describe("Home before the first task", () => {
  const health = (agent: NativeAgent, state: "signed-in" | "signed-out"): AgentHealth => ({
    ...{ agent, status: "available", path: `/bin/${agent}`, version: "1.0.0", checkedAt: 1 },
    detail: null,
    accountCheck: { state, checkedAt: 1, source: "status" },
  })
  const fresh = (
    rows: AgentHealth[],
    {
      check = async () => rows,
      card = {},
      onTour = () => {},
    }: {
      check?: () => Promise<AgentHealth[]>
      card?: Partial<NewTaskCard>
      onTour?: (at: number) => void
    } = {},
  ) => {
    const api = {
      ...{ agentHealth: async () => rows, checkAgents: check, agentSignIns: async () => rows },
      agentSetup: async () => ({ machine: "host", platform: "darwin", agents: [] }),
    } as unknown as Api
    return page({
      card,
      children: (shared) => (
        <FirstRunHome
          api={api}
          card={shared}
          installed={shared.installed ?? null}
          onStart={() => {}}
          onSetup={() => {}}
          onTour={onTour}
        />
      ),
    }).view
  }
  const agentOf = (view: View) => view.getByTestId("quick-task").getAttribute("data-agent")

  test("the check that ends while someone types keeps their field, and Start waits for it", async () => {
    const answer = Promise.withResolvers<AgentHealth[]>()
    const rows = [health("codex", "signed-in")]
    const view = fresh(rows, { check: () => answer.promise })
    const before = field(view)
    before.focus()
    type(view, "Add rate limits")
    const start = view.getByRole("button", { name: "Checking your agents…" }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    await rtl.act(async () => answer.resolve(rows))
    await view.findByRole("button", { name: "Start planning" })
    expect(field(view)).toBe(before)
    expect(document.activeElement).toBe(before)
    expect(agentOf(view)).toBe("codex")
  })

  test("what is still read holds the card's place, never the welcome", () => {
    const pending = new Promise<AgentHealth[]>(() => {})
    const view = fresh([], { check: () => pending, card: { reading: true } })
    expect(view.getByTestId("fresh-home")).toBeTruthy()
    expect(view.queryByTestId("first-run")).toBeNull()
    expect(view.queryByTestId("quick-task")).toBeNull()
  })

  test("no project yet keeps the welcome", async () => {
    const view = fresh([health("codex", "signed-in")], { card: { projects: [] } })
    expect(await view.findByRole("button", { name: "Start your first task" })).toBeTruthy()
    expect(view.queryByTestId("fresh-home")).toBeNull()
  })

  test("a request begun before the tour comes back once, with its agent", async () => {
    keepFirstDraft({ request: "Add rate limits", agent: "codex" })
    const onTour = mock((_at: number) => {})
    const rows = [health("claude-code", "signed-in"), health("codex", "signed-in")]
    const view = fresh(rows, { onTour })
    await view.findByRole("button", { name: "Start planning" })
    expect(field(view).value).toBe("Add rate limits")
    expect(agentOf(view)).toBe("codex")
    expect(readFirstDraft()?.request).toBe("")
    type(view, "Add stricter rate limits")
    rtl.fireEvent.click(view.getByRole("button", { name: "Show me around" }))
    expect(onTour).toHaveBeenCalledWith(0)
    expect(readFirstDraft()).toEqual({ request: "Add stricter rate limits", agent: "codex" })
  })
})
