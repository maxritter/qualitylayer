// The sidebar's detailed rows (the default): when the task last changed with an unread dot, and a
// third line with the branch, the pull request and its checks, and the agent's mark. Two lines and
// One line keep what they had. Long names are cut with an ellipsis and keep their full title.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ComponentProps } from "react"
import type { TaskSummary } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { PREF } = await import("../../src/ui/prefs.ts")
const { changeKey } = await import("../../src/ui/sidebar/row-facts.ts")
const { demoRun } = await import("../../src/ui/demo/agent-window.ts")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOW = Date.now()

/** An agent at work, its state begun `minutesAgo` ago; its heartbeat is always fresh. */
const session = (agent: string, minutesAgo = 3 * 60) => ({
  agent,
  phase: "implement",
  state: "busy" as const,
  heartbeat: NOW - 1_000,
  since: NOW - minutesAgo * MIN,
  checkout: "/repo",
})

let n = 0
const task = (title: string, patch: Partial<TaskSummary> = {}) =>
  summary({
    id: `alpha~t${++n}`,
    project: "alpha",
    projectName: "alpha",
    title,
    created: NOW - 5 * DAY,
    branch: null,
    ...patch,
  })

const pull = (patch: Record<string, unknown> = {}) =>
  ({
    url: "https://github.com/acme/alpha/pull/88",
    number: 88,
    state: "open",
    head: "abc",
    base: "main",
    branch: "rotate-api-keys",
    checks: [],
    threads: [],
    changesRequested: false,
    reviewers: [],
    stats: null,
    readAt: NOW,
    followed: true,
    waiting: {
      threads: 0,
      threadIds: [],
      failing: 0,
      changes: false,
      fixReady: false,
      left: false,
      since: null,
    },
    ...patch,
  }) as TaskSummary["pullRequest"]

type Props = ComponentProps<typeof Sidebar>
function render(tasks: TaskSummary[], patch: Partial<Props> = {}) {
  const props: Props = {
    interaction: true,
    tasks,
    projects: [{ id: "alpha", name: "alpha", paths: ["/repos/alpha"], lastSeen: 9 }],
    filter: { project: "", agent: "", need: "" },
    onFilter: mock((_patch: unknown) => {}),
    route: { view: "home" },
    go: mock((_route: unknown) => {}),
    theme: "light",
    onToggleTheme: () => {},
    onOpenSearch: () => {},
    identity: null,
    onHide: () => {},
    ...patch,
  }
  return rtl.render(<Sidebar {...props} />)
}

const rowOf = (view: ReturnType<typeof render>, title: string) =>
  view
    .getAllByTestId("task-item")
    .find((r) => r.querySelector(".title")?.textContent === title) as HTMLElement
const within = (row: HTMLElement) => rtl.within(row)

test("a detailed row is the default: the age at the right of the title, and the branch, pull request and agent on a third line", () => {
  const view = render([
    task("Webhook retries", {
      stage: "implement",
      branch: "webhook-retries",
      created: NOW - 2 * DAY,
      session: session("claude-code", 12),
    }),
  ])
  const row = rowOf(view, "Webhook retries")
  expect(row.className).toContain("detail")
  expect(within(row).getByTestId("task-item-age").textContent).toBe("12 min")
  const meta = within(row).getByTestId("task-item-meta")
  expect(within(meta).getByTestId("task-item-branch").textContent).toBe("webhook-retries")
  const mark = within(meta).getByRole("img", { name: "Claude Code" })
  expect(mark.getAttribute("data-agent-mark")).toBe("claude-code")
  expect(row.querySelector('[data-testid="task-item-sub"]')).not.toBeNull()
})

test("the age counts from the agent's state turning, the wait or the task's own record, never from its heartbeat", () => {
  const view = render([
    task("Quiet", { stage: "implement", created: NOW - 9 * DAY, session: session("codex", 180) }),
    task("Waiting", {
      stage: "plan",
      action: "review",
      created: NOW - 9 * DAY,
      waitingSince: NOW - 2 * DAY,
      session: { ...session("codex", 3 * 24 * 60), state: "waiting" },
    }),
    task("Plain", { stage: "plan", created: NOW - 9 * DAY }),
  ])
  expect(within(rowOf(view, "Quiet")).getByTestId("task-item-age").textContent).toBe("3 h")
  expect(within(rowOf(view, "Waiting")).getByTestId("task-item-age").textContent).toBe("2 d")
  expect(within(rowOf(view, "Plain")).getByTestId("task-item-age").textContent).toBe("9 d")
})

test("a pull request shows its number and the state of its checks", () => {
  localStorage.setItem(PREF.doneOpen, JSON.stringify(["alpha"]))
  const check = (result: "running" | "passed" | "failed") => ({
    name: "test",
    result,
    detail: result,
  })
  const view = render([
    task("Running", { stage: "shipped", pullRequest: pull({ checks: [check("running")] }) }),
    task("Passing", {
      stage: "shipped",
      pullRequest: pull({ number: 89, checks: [check("passed")] }),
    }),
    task("Failing", {
      stage: "shipped",
      pullRequest: pull({ number: 90, checks: [check("failed")] }),
    }),
    task("Merged", {
      stage: "shipped",
      closing: { shipped: "2026-10-03", slices: 1, firstPass: true, touched: [] },
      pullRequest: pull({ number: 91, state: "merged" }),
    }),
  ])
  const chip = (title: string) => within(rowOf(view, title)).getByTestId("task-item-pr")
  expect(chip("Running").textContent).toBe("#88")
  expect(chip("Running").getAttribute("aria-label")).toBe("Pull request #88 · checks running")
  expect(chip("Running").querySelector(".tm-dot")).not.toBeNull()
  expect(chip("Passing").getAttribute("aria-label")).toBe("Pull request #89 · checks passed")
  expect(chip("Passing").className).toContain("pass")
  expect(chip("Failing").getAttribute("aria-label")).toBe("Pull request #90 · a check failed")
  expect(chip("Failing").className).toContain("fail")
  expect(chip("Merged").getAttribute("aria-label")).toBe("Pull request #91 · merged")
  expect(chip("Merged").className).toContain("merged")
  // The pull request's own branch is the one the row names.
  expect(within(rowOf(view, "Running")).getByTestId("task-item-branch").textContent).toBe(
    "rotate-api-keys",
  )
})

test("a task without branch or agent still shows where it is: its step's ring and name alone", () => {
  const view = render([task("Just started", { stage: "plan", branch: null, session: null })])
  const row = rowOf(view, "Just started")
  const meta = within(row).getByTestId("task-item-meta")
  const step = within(meta).getByTestId("task-item-step")
  const mark = step.querySelector(".ql-step-mark") as HTMLElement
  expect(mark.getAttribute("data-step")).toBe("plan")
  expect(mark.getAttribute("role")).toBe("img")
  expect(mark.getAttribute("aria-label")).toMatch(/^Plan, /)
  expect(mark.getAttribute("title")).toBe(mark.getAttribute("aria-label"))
  // One ring for the whole task, a quarter filled at Plan; no step icon.
  expect(mark.querySelector(".ql-step-ring-fill")).not.toBeNull()
  expect(mark.querySelector("svg[class*='lucide']")).toBeNull()
  expect(meta.textContent).toBe("Plan")
  expect(row.querySelector('[data-testid="task-item-age"]')).not.toBeNull()
})

test("the step mark names the current step, and a shipped task wears Verify's, done", () => {
  localStorage.setItem(PREF.doneOpen, JSON.stringify(["alpha"]))
  const view = render([
    task("Building", { stage: "implement", branch: null, session: null }),
    task("Landed", { stage: "shipped", branch: null, session: null }),
  ])
  const markOf = (title: string) =>
    within(rowOf(view, title)).getByTestId("task-item-step").querySelector(".ql-step-mark")
  expect(markOf("Building")?.getAttribute("data-step")).toBe("implement")
  expect(markOf("Building")?.getAttribute("aria-label")).toMatch(/^Implement, /)
  expect(markOf("Landed")?.getAttribute("data-step")).toBe("verify")
  expect(markOf("Landed")?.getAttribute("data-who")).toBe("done")
  expect(markOf("Landed")?.getAttribute("aria-label")).toMatch(/, done$/)
  // The ring fills as the task goes on: a wedge while it builds, full and checked once shipped.
  expect(markOf("Building")?.querySelector(".ql-step-ring-fill")).not.toBeNull()
  expect(markOf("Landed")?.querySelector(".ql-step-ring-check")).not.toBeNull()
  expect(markOf("Landed")?.querySelector(".ql-step-ring-fill")).toBeNull()
})

test("the branch is its mark with the name as its tooltip and accessible name, and no separator dangles", () => {
  const view = render([task("Webhook retries", { stage: "implement", branch: "webhook-retries" })])
  const meta = within(rowOf(view, "Webhook retries")).getByTestId("task-item-meta")
  const branch = within(meta).getByTestId("task-item-branch")
  expect(branch.getAttribute("title")).toBe("Branch webhook-retries")
  expect(branch.getAttribute("aria-label")).toBe("Branch webhook-retries")
  expect(meta.textContent).not.toContain("·")
})

const looks = (entries: Record<string, string | null>, tasks: TaskSummary[]) =>
  localStorage.setItem(
    PREF.seen,
    JSON.stringify(
      Object.fromEntries(
        tasks.map((t) => [t.id, { key: entries[t.title] ?? changeKey(t), at: NOW }]),
      ),
    ),
  )

test("a task that changed since the viewer looked has the unread dot; the open one and a seen one do not", () => {
  const tasks = [
    task("Changed", { stage: "implement", session: session("codex") }),
    task("Seen", { stage: "implement", session: session("codex", 60) }),
    task("Open", { stage: "implement", session: session("codex") }),
  ]
  looks({ Changed: "an older state", Open: "an older state" }, tasks)
  const view = render(tasks, { route: { view: "task", id: tasks[2]?.id ?? "", doc: null } })
  const dot = (title: string) =>
    rowOf(view, title).querySelector('[data-testid="task-item-unread"]')
  expect(dot("Changed")?.getAttribute("aria-label")).toBe("Changed since you looked")
  expect(dot("Seen")).toBeNull()
  expect(dot("Open")).toBeNull()
  // Looking at the open task is remembered: it is seen as it stands.
  const seen = JSON.parse(localStorage.getItem(PREF.seen) ?? "{}")
  expect(seen[tasks[2]?.id ?? ""].key).toBe(changeKey(tasks[2] as TaskSummary))
})

function sidebarOf(tasks: TaskSummary[]) {
  return (
    <Sidebar
      interaction
      tasks={tasks}
      projects={[{ id: "alpha", name: "alpha", paths: ["/repos/alpha"], lastSeen: 9 }]}
      filter={{ project: "", agent: "", need: "" }}
      onFilter={() => {}}
      route={{ view: "home" }}
      go={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />
  )
}

test("a task the list meets for the first time is not unread; a finished turn later is, the agent working on is not", () => {
  const first = task("New", { stage: "implement", session: session("codex", 30) })
  const view = render([first])
  const dot = () => rowOf(view, "New").querySelector('[data-testid="task-item-unread"]')
  expect(dot()).toBeNull()
  expect(JSON.parse(localStorage.getItem(PREF.seen) ?? "{}")[first.id].key).toBe(changeKey(first))
  // Its agent works on: the heartbeat moves, nothing the person would notice.
  view.rerender(sidebarOf([{ ...first, session: { ...session("codex", 30), heartbeat: NOW } }]))
  expect(dot()).toBeNull()
  // A turn finishes: the agent waits for the person.
  view.rerender(
    sidebarOf([{ ...first, session: { ...session("codex", 1), state: "waiting" as const } }]),
  )
  expect(dot()).not.toBeNull()
})

test("another window's look arrives through storage and clears the dot", () => {
  const first = task("Shared", { stage: "implement", session: session("codex") })
  looks({ Shared: "an older state" }, [first])
  const view = render([first])
  const dot = () => rowOf(view, "Shared").querySelector('[data-testid="task-item-unread"]')
  expect(dot()).not.toBeNull()
  const looked = JSON.stringify({ [first.id]: { key: changeKey(first), at: NOW + 1_000 } })
  localStorage.setItem(PREF.seen, looked)
  rtl.act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: PREF.seen, newValue: looked }))
  })
  expect(dot()).toBeNull()
})

test("more listed tasks than the store keeps settle: nothing is written after the first pass", () => {
  const tasks = Array.from({ length: 340 }, (_, i) => task(`Many ${i}`, { stage: "implement" }))
  const view = render(tasks)
  expect(view.getAllByTestId("task-item").length).toBeGreaterThan(0)
  // The first pass remembered every listed task, past the cap of what is kept for unlisted ones.
  expect(Object.keys(JSON.parse(localStorage.getItem(PREF.seen) ?? "{}"))).toHaveLength(340)
  // Reading the same list again writes nothing: a mark left in the store stays.
  localStorage.setItem(PREF.seen, "left alone")
  view.rerender(sidebarOf([...tasks]))
  expect(localStorage.getItem(PREF.seen)).toBe("left alone")
})

test("Two lines keeps the age; One line carries age in its accessible description", () => {
  const tasks = [
    task("Webhook retries", {
      stage: "implement",
      branch: "webhook-retries",
      session: session("codex"),
    }),
  ]
  for (const rows of ["two", "one"]) {
    localStorage.setItem(PREF.rows, rows)
    const view = render(tasks)
    const row = rowOf(view, "Webhook retries")
    expect(row.className).not.toContain("detail")
    expect(row.querySelector('[data-testid="task-item-age"]') !== null).toBe(rows === "two")
    expect(row.querySelector('[data-testid="task-item-meta"]')).toBeNull()
    expect(row.getAttribute("aria-label")).toContain("Last changed")
    expect(within(row).getByTestId("task-item-stage").textContent).toBe("Implement")
    rtl.cleanup()
  }
})

test("status grouping keeps the project tile, last-change age and detailed metadata", () => {
  localStorage.setItem(PREF.groupBy, "status")
  const view = render([
    task("Webhook retries", {
      stage: "implement",
      branch: "webhook-retries",
      session: session("codex"),
    }),
  ])
  const row = rowOf(view, "Webhook retries")
  expect(row.querySelector('[data-testid="project-tile"]')).not.toBeNull()
  expect(row.querySelector('[data-testid="task-item-age"]')).not.toBeNull()
  expect(within(row).getByTestId("task-item-branch").textContent).toBe("webhook-retries")
})

test("a long name and a long branch keep their full words in the tooltips", () => {
  const title =
    "Migrate the invoicing and proration services to the usage metering gateway without downtime"
  const branch = "feature/usage-metering-gateway-migration-for-enterprise-invoicing-customers"
  const view = render([task(title, { stage: "implement", branch, session: session("codex") })])
  const row = rowOf(view, title)
  expect(row.getAttribute("aria-label")).toContain(title)
  expect(within(row).getByTestId("task-item-branch").getAttribute("title")).toBe(`Branch ${branch}`)
})

test("One line exposes recovery and age on keyboard focus, and Chat keeps its own kind", async () => {
  localStorage.setItem(PREF.rows, "one")
  const stopped = task("Stopped verification", {
    stage: "verify",
    live: {
      signals: {
        agent: "codex",
        process: "gone",
        hook: null,
        end: { at: NOW - MIN, kind: "session-end" },
        tool: null,
        transcript: NOW - MIN,
        cli: null,
        question: null,
        agents: [],
      },
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    } as TaskSummary["live"],
  })
  const chat = task("Explore the options", { type: "chat", stage: "chat" })
  const view = render([stopped, chat])
  const row = rowOf(view, stopped.title)
  expect(row.getAttribute("aria-label")).toContain("Verify · Stopped · Continue")
  expect(row.getAttribute("aria-label")).toContain("Last changed")
  rtl.fireEvent.focus(row)
  const tip = await rtl.within(document.body).findByRole("tooltip")
  expect(tip.textContent).toContain("Stopped · Continue")
  expect(within(rowOf(view, chat.title)).getByTestId("task-item-stage").textContent).toBe("Chat")
})

test("a project lists a first page of open tasks and shows more on demand, keeping the task on screen listed", () => {
  const many = Array.from({ length: 40 }, (_, i) =>
    task(`Task number ${i}`, { stage: "implement", created: NOW - i * 60_000 }),
  )
  const view = render(many)
  expect(view.getAllByTestId("task-item")).toHaveLength(8)
  const more = view.getByTestId("project-more")
  expect(more.textContent).toContain("Show 25 more")
  expect(more.textContent).toContain("32 left")
  rtl.fireEvent.click(more)
  expect(view.getAllByTestId("task-item")).toHaveLength(33)
  rtl.fireEvent.click(view.getByTestId("project-more"))
  expect(view.getAllByTestId("task-item")).toHaveLength(40)
  expect(view.queryByTestId("project-more")).toBeNull()
})

test("the task on screen stays listed beyond the first page", () => {
  const many = Array.from({ length: 20 }, (_, i) => task(`Row ${i}`, { stage: "implement" }))
  const last = many[19] as TaskSummary
  const view = render(many, { route: { view: "task", id: last.id, doc: null } })
  expect(view.getAllByTestId("task-item")).toHaveLength(9)
  expect(rowOf(view, "Row 19")).toBeTruthy()
})

// ── Live rows: the state the agent's hooks give a row, its line, and the task toggle ──

type Sig = NonNullable<NonNullable<TaskSummary["live"]>["signals"]>
const sig = (patch: Partial<Sig> = {}): Sig => ({
  agent: "claude-code",
  hook: { at: NOW - 1_000, event: "PostToolUse", words: "edited usage-export.ts" },
  tool: null,
  transcript: NOW - 1_000,
  cli: null,
  question: null,
  process: "alive",
  end: null,
  agents: [],
  ...patch,
})
const liveTask = (title: string, signals: Sig, patch: Partial<TaskSummary> = {}) =>
  task(title, {
    type: "chat",
    stage: "chat",
    live: { signals, progress: null, needs: [], refusal: null, question: null },
    ...patch,
  })
const todoOf = (states: ("done" | "now" | "next")[]) => ({
  at: NOW,
  items: states.map((state, i) => ({ text: `Item ${i + 1}`, state })),
})
const sub = (row: HTMLElement) => within(row).getByTestId("task-item-sub").textContent

test("a live row says what the agent does now, and names what needs you in amber", () => {
  const view = render([
    liveTask("Editing", sig({ tool: { at: NOW - 2_000, words: "Editing usage-export.ts" } })),
    liveTask(
      "Asking",
      sig({
        end: { at: NOW - 600, kind: "permission" },
        tool: { at: NOW - 700, words: "Running bun test" },
      }),
    ),
  ])
  const editing = rowOf(view, "Editing")
  // Navigation names the step's work; the tool's words stay in the session's details.
  expect(sub(editing)).toBe("Working")
  expect(editing.getAttribute("data-state")).toBe("working")
  const asking = rowOf(view, "Asking")
  expect(sub(asking)).toBe("Needs you · command approval")
  expect(within(asking).getByTestId("task-item-sub").className).toContain("amb")
  expect(asking.getAttribute("data-state")).toBe("waits-for-you")
})

test("Your turn is neutral and Stopped early is red with Continue", () => {
  const view = render([
    liveTask(
      "Turn",
      sig({ end: { at: NOW - 4 * MIN, kind: "turn-end" }, hook: null, transcript: NOW - 4 * MIN }),
    ),
    liveTask("Died", sig({ process: "gone" })),
    liveTask("Ended", sig({ process: "gone", end: { at: NOW - MIN, kind: "session-end" } })),
  ])
  expect(sub(rowOf(view, "Turn"))).toBe("Your turn · 4 min")
  expect(rowOf(view, "Turn").getAttribute("data-state")).toBe("your-turn")
  const died = rowOf(view, "Died")
  expect(sub(died)).toBe("Stopped early · Continue")
  expect(within(died).getByTestId("task-item-sub").className).toContain("red")
  expect(sub(rowOf(view, "Ended"))).toBe("Stopped · Continue")
})

test("the task toggle is closed by default: one bar per item, done of total, helpers", () => {
  const view = render([
    liveTask(
      "Listed",
      sig({
        todo: todoOf(["done", "done", "now", "next", "next"]),
        agents: [{ id: "a", words: "Explore", started: NOW - 5_000, stopped: null }],
      }),
    ),
  ])
  const row = rowOf(view, "Listed")
  const toggle = within(row.parentElement as HTMLElement).getByRole("button", {
    name: "Show tasks · 2 of 5 tasks done, 1 helper",
  })
  expect(toggle.getAttribute("aria-expanded")).toBe("false")
  expect(toggle.querySelector(".ses-n")?.textContent).toBe("2/5")
  expect(toggle.querySelector(".ses-bots")?.textContent).toBe("1")
  expect(row.parentElement?.querySelector(".ses-open")).toBeNull()
})

test("the count of the agent's own list says whose it is, and is not shown beside the build's steps", () => {
  const todo = todoOf(["done", "now", "next"])
  const agents = [{ id: "a", words: "Explore", started: NOW - 5_000, stopped: null }]
  const building = (name: string, slice: { n: number; at: number } | null) =>
    task(name, {
      stage: "implement",
      session: session("claude-code", 25),
      live: {
        signals: sig({ todo, agents }),
        progress: { slices: 4, slice, task: null, done: 13, total: 29, underWay: 0 } as never,
        needs: [],
        refusal: null,
        question: null,
      },
    })
  const view = render([building("Stepped", { n: 3, at: 3 }), building("Small", null)])
  const toggleOf = (name: string) =>
    rowOf(view, name).closest(".ses-card")?.querySelector(".ses-sum") as HTMLElement
  expect(sub(rowOf(view, "Stepped"))).toContain("step 3 of 4 · 13 of 29 tasks")
  expect(toggleOf("Stepped").querySelector(".ses-n")).toBeNull()
  expect(toggleOf("Stepped").title).toBe("Show helpers · 1 helper")
  expect(toggleOf("Small").querySelector(".ses-n")?.textContent).toBe("1/3")
  expect(toggleOf("Small").title).toBe("Show the agent's own list · 1 of 3 tasks done, 1 helper")
})

test("a live row keeps its status and its progress on rows of their own, and marks what drops first", () => {
  const view = render([
    task("Planning", {
      stage: "plan",
      branch: "planning",
      session: session("claude-code", 25),
      live: {
        signals: sig({ todo: todoOf(["done", "now", "next"]) }),
        progress: null,
        needs: [],
        refusal: null,
        question: null,
      },
    }),
  ])
  const row = rowOf(view, "Planning")
  const meta = within(row).getByTestId("task-item-meta")
  const status = within(row).getByTestId("task-item-sub")
  expect(status.contains(meta)).toBe(false)
  expect(meta.contains(status)).toBe(false)
  // The step mark stays with the row; the toggle shows the compact count.
  expect(within(meta).getByTestId("task-item-step")).toBeTruthy()
  const card = row.closest(".ses-card") as HTMLElement
  expect(card.querySelector(".ses-n")?.textContent).toBe("1/3")
  expect(status.contains(card.querySelector(".ses-sum"))).toBe(false)
  // The age has its own text, so the narrowest row can move it to the end of the status line.
  expect(within(row).getByTestId("task-item-age").querySelector(".age-text")?.textContent).toBe(
    "25 min",
  )
  expect(status.getAttribute("data-age")).toBe("25 min")
})

test("a live row without a branch, step or agent still has its progress row for the toggle", () => {
  const view = render([liveTask("Chatting", sig({ todo: todoOf(["now", "next"]) }))])
  const row = rowOf(view, "Chatting")
  expect(within(row).getByTestId("task-item-meta")).toBeTruthy()
  expect(row.parentElement?.querySelector(".ses-sum")).not.toBeNull()
})

test("opening the toggle lists at most five items around the current one, then 'n more'", () => {
  const states = ["done", "done", "done", "done", "now", "next", "next", "next"] as const
  const view = render([liveTask("Long", sig({ todo: todoOf([...states]) }))])
  const wrap = rowOf(view, "Long").closest(".ses-card") as HTMLElement
  rtl.fireEvent.click(within(wrap).getByRole("button", { name: /^Show tasks/ }))
  const list = wrap.querySelector(".ses-open") as HTMLElement
  const items = [...list.querySelectorAll("li")]
  expect(items).toHaveLength(5)
  expect(items.map((li) => li.getAttribute("data-s"))).toContain("now")
  expect(within(list).getByRole("button", { name: "3 more" })).toBeTruthy()
  rtl.fireEvent.click(within(list).getByRole("button", { name: "3 more" }))
  expect(list.querySelectorAll("li")).toHaveLength(8)
  rtl.fireEvent.click(within(wrap).getByRole("button", { name: /^Hide tasks/ }))
  expect(wrap.querySelector(".ses-open")).toBeNull()
})

test("helpers are listed by kind when the toggle opens", () => {
  const view = render([
    liveTask(
      "Helpers",
      sig({
        agents: [
          { id: "a", words: "Explore", started: NOW - 5_000, stopped: null },
          { id: "b", words: "Explore", started: NOW - 4_000, stopped: null },
        ],
      }),
    ),
  ])
  const wrap = rowOf(view, "Helpers").closest(".ses-card") as HTMLElement
  rtl.fireEvent.click(within(wrap).getByRole("button", { name: "Show helpers · 2 helpers" }))
  expect(wrap.querySelector(".ses-help")?.textContent).toBe("2 helpers · Explore")
})

test("an agent that reports no list shows its state only: no toggle, nothing guessed", () => {
  const view = render([liveTask("Plain", sig())])
  const row = rowOf(view, "Plain")
  expect(sub(row)).toBe("Working")
  expect(row.parentElement?.querySelector(".ses-sum")).toBeNull()
})

test("the toggle belongs to detailed rows only", () => {
  localStorage.setItem(PREF.rows, "two")
  const view = render([liveTask("Two lines", sig({ todo: todoOf(["now", "next"]) }))])
  const row = rowOf(view, "Two lines")
  expect(sub(row)).toBe("Working")
  expect(row.parentElement?.querySelector(".ses-sum")).toBeNull()
})

// ── A workflow row keeps its own words where the person's move is the workflow's ──

test("a Plan waiting for approval keeps the workflow's words, not the agent's working line", () => {
  const planning = task("Plan waits", {
    stage: "plan",
    action: "review",
    gate: { locked: false } as unknown as TaskSummary["gate"],
    session: { ...session("claude-code", 1), state: "waiting" },
    live: {
      signals: sig({ cli: { at: NOW - 5_000, command: "gate wait" } }),
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  })
  const view = render([planning])
  const row = rowOf(view, "Plan waits")
  expect(row.getAttribute("data-live")).toBeNull()
  expect(sub(row)).not.toBe("Working")
  expect(sub(row)).not.toContain("Editing")
  expect(row.querySelector(".ses-sum")).toBeNull()
})

test("a workflow task under Your turn keeps its look unless the agent asks or stopped", () => {
  const { rowLook } =
    require("../../src/ui/sidebar/row-look.ts") as typeof import("../../src/ui/sidebar/row-look.ts")
  const waiting = task("Waits", {
    stage: "plan",
    action: "review",
    session: { ...session("claude-code", 1), state: "waiting" },
    live: {
      signals: sig(),
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  })
  expect(
    rowLook({ task: waiting, group: "you", interaction: true, now: NOW, runs: [] }).session,
  ).toBeNull()
  const stopped = task("Died", {
    stage: "implement",
    live: {
      signals: sig({ process: "gone" }),
      progress: null,
      needs: [],
      refusal: null,
      question: null,
    },
  })
  const look = rowLook({ task: stopped, group: "you", interaction: true, now: NOW, runs: [] })
  expect(look.session?.state).toBe("stopped-early")
})

test("a stopped planner cannot override a newer or outside session or a recorded limit", () => {
  const { rowLook } =
    require("../../src/ui/sidebar/row-look.ts") as typeof import("../../src/ui/sidebar/row-look.ts")
  const signals = sig({ agent: "opencode", hook: null, transcript: NOW - 5 * MIN })
  const live = { signals, progress: null, needs: [], refusal: null, question: null }
  const planning = task("A quiet Plan", { stage: "plan", answers: "app", live })
  const stopped = {
    ...demoRun("stopped", planning.id),
    agent: "opencode" as const,
    purpose: { kind: "task" as const, phase: "planning" as const, task: planning.id },
  }
  const look = (task: TaskSummary, runs = [stopped]) =>
    rowLook({ task, group: "running", interaction: true, now: NOW, runs })
  expect(look(planning)).toMatchObject({ mark: "stop", state: "stopped" })
  expect(look({ ...planning, answers: "terminal" }).mark).toBe("quiet")
  expect(
    look({ ...planning, live: { ...live, signals: { ...signals, sessionId: "outside-session" } } })
      .mark,
  ).toBe("quiet")
  expect(look(planning, [stopped, { ...stopped, generation: 2, status: "running" }]).mark).toBe(
    "quiet",
  )
  const limit = { at: NOW - MIN, resetsAt: null, window: null }
  expect(look({ ...planning, live: { ...live, signals: { ...signals, limit } } }).sub).toBe(
    "Usage limit",
  )
})

test("a blocked build window keeps its own reason", () => {
  const { rowLook } =
    require("../../src/ui/sidebar/row-look.ts") as typeof import("../../src/ui/sidebar/row-look.ts")
  const building = task("Blocked build", {
    stage: "implement",
    live: { signals: sig(), progress: null, needs: [], refusal: null, question: null },
  })
  const run = {
    id: "run-1",
    generation: 1,
    startedAt: new Date(NOW - MIN).toISOString(),
    status: "running",
    purpose: { kind: "task", task: building.id },
    nativeSession: "native-1",
    intent: {
      state: "blocked",
      task: building.id,
      nativeSession: "native-1",
      reason: "Stripe key missing",
    },
  } as unknown as import("../../src/ui/run-context.tsx").RunWindow
  const look = rowLook({
    task: building,
    group: "running",
    interaction: true,
    now: NOW,
    runs: [run],
  })
  expect(look.session).toBeNull()
  expect(look.sub).toBe("Stripe key missing")
})

test("a Chat you stopped is neutral (ended), a stopped task keeps the red state", () => {
  const view = render([
    liveTask("Chat ended", sig({ process: "gone", end: { at: NOW - MIN, kind: "session-end" } })),
    task("Task ended", {
      stage: "implement",
      live: {
        signals: sig({ process: "gone", end: { at: NOW - MIN, kind: "session-end" } }),
        progress: null,
        needs: [],
        refusal: null,
        question: null,
      },
    }),
  ])
  expect(rowOf(view, "Chat ended").getAttribute("data-state")).toBe("ended")
  expect(rowOf(view, "Task ended").getAttribute("data-state")).toBe("stopped")
})

test("the Your turn hold ends by itself: the row draws again 2 s after the turn end", async () => {
  const fresh = Date.now()
  const view = render(
    [
      liveTask(
        "Held",
        sig({
          end: { at: fresh - 1_500, kind: "turn-end" },
          transcript: fresh - 1_500,
          hook: null,
        }),
      ),
    ],
    {},
  )
  expect(sub(rowOf(view, "Held"))).toBe("Working")
  await new Promise((resolve) => setTimeout(resolve, 700))
  rtl.act(() => {})
  expect(sub(rowOf(view, "Held"))).toBe("Your turn · now")
})

test("a Chat under Your turn keeps the agent's own look: Your turn after Esc and at a turn end", () => {
  const { rowLook } =
    require("../../src/ui/sidebar/row-look.ts") as typeof import("../../src/ui/sidebar/row-look.ts")
  const look = (signals: Sig) =>
    rowLook({
      task: liveTask("Chat", signals),
      group: "you",
      interaction: true,
      now: NOW,
      runs: [],
    })
  const esc = look(
    sig({ end: { at: NOW - 30_000, kind: "interrupted" }, hook: null, transcript: NOW - 30_000 }),
  )
  expect(esc.session?.state).toBe("turn")
  expect(esc.sub).toMatch(/^Your turn/)
  const over = look(
    sig({ end: { at: NOW - 30_000, kind: "turn-end" }, hook: null, transcript: NOW - 30_000 }),
  )
  expect(over.session?.state).toBe("turn")
  expect(over.sub).toBe("Your turn · now")
})

test("arrows from the task toggle move on to the next row, not out of the list", () => {
  const view = render([
    liveTask("First", sig({ todo: todoOf(["now", "next"]) })),
    task("Second", { stage: "implement", session: session("codex") }),
  ])
  const toggle = within(rowOf(view, "First").closest(".ses-card") as HTMLElement).getByRole(
    "button",
    {
      name: /^Show tasks/,
    },
  )
  toggle.focus()
  rtl.fireEvent.keyDown(toggle, { key: "ArrowDown" })
  expect(document.activeElement).toBe(rowOf(view, "Second"))
})
