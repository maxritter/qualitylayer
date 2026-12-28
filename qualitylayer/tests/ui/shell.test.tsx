// The App's shell around a task: the sidebar (three groups, no filters, no bell, the foot), the
// header and the step tabs with their marks and counts, the step line of the step in view only, and
// what Trouble looks like.

import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test"
import { appendFileSync } from "node:fs"
import type { Item } from "../../src/core/items.ts"
import type { ClipboardText } from "../../src/ui/clipboard.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseFromMore } from "../helpers/taskMore.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { useState } = await import("react")
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { ServerDown, unreachable, RETRY_MS } = await import("../../src/ui/Trouble.tsx")
const { FeedbackSheet } = await import("../../src/ui/FeedbackSheet.tsx")
const { FUTURE_LINE } = await import("../../src/ui/steps/StepQuiet.tsx")

import type { Api, Licence } from "../../src/ui/api.ts"

let completedCases = 0
const traceMemory = (phase: string) => {
  if (process.env.QUALITYLAYER_SHELL_DIAGNOSTIC !== "1") return
  const line = JSON.stringify({
    phase,
    completedCases,
    pid: process.pid,
    at: Date.now(),
    ...process.memoryUsage(),
  })
  const path = process.env.QUALITYLAYER_SHELL_DIAGNOSTIC_FILE
  if (path) appendFileSync(path, `${line}\n`, { mode: 0o600 })
  else console.error("SHELL_DIAGNOSTIC", line)
}
beforeEach(() => traceMemory("before-case"))
afterEach(() => {
  completedCases++
  traceMemory("before-cleanup")
  rtl.cleanup()
  localStorage.clear()
  traceMemory("after-cleanup")
})
afterAll(async () => {
  await unmountDom(rtl)
  traceMemory("after-dom-unmount")
})

const NOW = Date.now()
const session = (agent: string, minutes = 0, state: "busy" | "waiting" = "busy") => ({
  agent,
  phase: "implement",
  state,
  heartbeat: NOW - minutes * 60_000,
  since: NOW - 3_600_000,
  checkout: "/repo",
})

const tasks = [
  summary({
    id: "p~review",
    slug: "settings-cleanup",
    title: "Settings cleanup",
    stage: "verify",
    verifyMode: "yours",
    action: "final",
    gate: pendingGate("final"),
    session: session("claude-code", 0, "waiting"),
    openItems: 4,
  }),
  summary({
    id: "p~build",
    slug: "desktop-app",
    title: "Desktop app and team agents",
    stage: "implement",
    session: session("codex"),
    progress: { total: 12, checked: 7, slices: 4 },
  }),
  summary({
    id: "p~gone",
    slug: "slack-nudges",
    title: "Slack nudges",
    stage: "implement",
    session: session("claude-code", 12),
    progress: { total: 24, checked: 18, slices: 5 },
  }),
  summary({ id: "p~done", title: "Optional steps", stage: "shipped" }),
  summary({ id: "p~done2", title: "Teams gating", stage: "shipped" }),
]

/** These suites read the status groups, so the list is grouped by status unless a test says otherwise. */
function sidebar(patch: Record<string, unknown> = {}, groupBy: "status" | "project" = "status") {
  localStorage.setItem("qualitylayer-group-by", groupBy)
  const go = mock((_r: unknown) => {})
  const onToggleTheme = mock(() => {})
  const onFeedback = mock(() => {})
  const onOpenSearch = mock(() => {})
  const onFilter = mock((_p: unknown) => {})
  const view = rtl.render(
    <Sidebar
      tasks={tasks}
      projects={[{ id: "proj", name: "fixture", paths: [], lastSeen: 0 }]}
      filter={{ need: "", agent: "", project: "" }}
      onFilter={onFilter}
      route={{ view: "home" }}
      go={go}
      theme="dark"
      onToggleTheme={onToggleTheme}
      onOpenSearch={onOpenSearch}
      identity={{ name: "Max Ritter", version: "16.0.0" }}
      licence={{ state: "active", tier: "solo" }}
      onHide={() => {}}
      onFeedback={onFeedback}
      {...patch}
    />,
  )
  return { view, go, onToggleTheme, onFeedback, onOpenSearch, onFilter }
}

describe("the sidebar", () => {
  test("Product shows only with MakeKit, in the full and the narrow sidebar, and follows an install", async () => {
    const { refreshMakekitAvailability, useMakekitAvailabilityRefresh } = await import(
      "../../src/ui/makekit-availability.ts"
    )
    const originalFetch = globalThis.fetch
    let installed = false
    globalThis.fetch = mock(
      async () => new Response(JSON.stringify({ ok: true, installed })),
    ) as unknown as typeof fetch
    const Refresh = () => {
      useMakekitAvailabilityRefresh(true)
      return null
    }
    const narrow = { rail: { onExpand: () => {} } }
    try {
      await rtl.act(refreshMakekitAvailability)
      expect(sidebar(narrow).view.queryByTestId("rail-product")).toBeNull()
      rtl.cleanup()
      const { view, go } = sidebar()
      rtl.render(<Refresh />)
      await rtl.act(refreshMakekitAvailability)
      expect(view.queryByTestId("product-place")).toBeNull()

      installed = true
      rtl.fireEvent.focus(window)
      rtl.fireEvent.click(await view.findByTestId("product-place"))
      expect(go).toHaveBeenCalledWith({ view: "product" })
      rtl.cleanup()
      expect(sidebar(narrow).view.getByTestId("rail-product")).toBeTruthy()
    } finally {
      rtl.cleanup()
      installed = false
      await rtl.act(refreshMakekitAvailability)
      globalThis.fetch = originalFetch
    }
  })

  test("three groups with their counts: Needs you, Running, Shipped", () => {
    const { view } = sidebar()
    const you = view.getByTestId("group-you")
    const running = view.getByTestId("group-running")
    const shipped = view.getByTestId("group-shipped")
    expect(you.textContent).toContain("Needs you")
    expect(rtl.within(you).getAllByTestId("task-item")).toHaveLength(1)
    // A task that needs you says what waits, in the live status's words.
    expect(rtl.within(you).getByTestId("task-item").textContent).toContain("Approve the result")
    expect(rtl.within(running).getAllByTestId("task-item")).toHaveLength(2)
    expect(rtl.within(running).getByText("Building")).toBeDefined()
    expect(shipped.textContent).toContain("Shipped")
    expect(shipped.querySelector(".q-shead")?.textContent).toContain("2")
    // Shipped is folded until asked for.
    expect(rtl.within(shipped).queryAllByTestId("task-item")).toHaveLength(0)
    rtl.fireEvent.click(rtl.within(shipped).getByRole("button", { name: /Shipped/ }))
    expect(rtl.within(shipped).getAllByTestId("task-item")).toHaveLength(2)
  })

  test("a running task has the turning blue ring; one with no sign of life for twelve minutes is quiet, dashed", () => {
    const { view } = sidebar()
    const rows = rtl.within(view.getByTestId("group-running")).getAllByTestId("task-item")
    const busy = rows.find((r) => r.textContent?.includes("Desktop app")) as HTMLElement
    const quiet = rows.find((r) => r.textContent?.includes("Slack nudges")) as HTMLElement
    expect(busy.querySelector(".q-m-agent")?.getAttribute("data-running")).toBe("true")
    expect(quiet.querySelector(".q-m-quiet")).not.toBeNull()
    expect(quiet.querySelector(".q-m-agent")).toBeNull()
    expect(quiet.textContent).toContain("No news for 12 min")
  })

  test("it has no filter dropdowns, no grouping select, no sync chip and no bell", () => {
    const { view } = sidebar({
      team: { state: "team", team: { name: "Acme" }, upgrade_url: "u", paused_until: NOW + 60_000 },
    })
    expect(view.queryByLabelText("Group tasks")).toBeNull()
    expect(view.queryByLabelText("Filter by agent")).toBeNull()
    expect(view.queryByLabelText("Search plans")).toBeNull()
    expect(view.queryByTestId("team-status")).toBeNull()
    expect(view.queryByRole("button", { name: /Notifications/ })).toBeNull()
    expect(view.queryByTestId("bell-count")).toBeNull()
  })

  test("the name filter lives in View options, and a filter that finds nothing offers ⌘K's wider search", () => {
    const { view, onOpenSearch } = sidebar()
    expect(view.queryByRole("button", { name: "Find a task" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "View options" }))
    expect(view.getByRole("textbox", { name: "Filter by name" })).toBeTruthy()
    expect(onOpenSearch).not.toHaveBeenCalled()
    rtl.fireEvent.change(view.getByRole("textbox", { name: "Filter by name" }), {
      target: { value: "no such task anywhere" },
    })
    rtl.fireEvent.click(view.getByRole("button", { name: "Search everything" }))
    expect(onOpenSearch).toHaveBeenCalledTimes(1)
  })

  test("there is no Personal | Team switch", () => {
    const team = { state: "team" as const, team: { name: "Acme" }, upgrade_url: "u" }
    const withTeam = sidebar({ tasks: [], team })
    expect(withTeam.view.queryByRole("radio", { name: /Team/ })).toBeNull()
    expect(withTeam.view.queryByRole("radio", { name: /Personal/ })).toBeNull()
    rtl.cleanup()
    const solo = sidebar({ team: { state: "solo", upgrade_url: "u" } })
    expect(solo.view.queryByRole("radio", { name: /Team/ })).toBeNull()
    expect(solo.view.queryByRole("radio", { name: /Personal/ })).toBeNull()
    rtl.cleanup()
    expect(sidebar({ team: null }).view.queryByRole("radiogroup")).toBeNull()
  })

  test("there is no project picker: the list names its grouping, and a project the filter names narrows it", () => {
    const projects = [
      { id: "proj", name: "fixture", paths: [], lastSeen: 0 },
      { id: "other", name: "elsewhere", paths: [], lastSeen: 0 },
    ]
    const both = [
      ...tasks,
      summary({ id: "other~t", project: "other", title: "Else", stage: "implement" }),
    ]
    const all = sidebar({ tasks: both, projects }, "project")
    expect(all.view.queryByRole("button", { name: "Project" })).toBeNull()
    expect(all.view.getByTestId("task-list-header").textContent).toContain("Projects")
    expect(all.view.getAllByTestId("project-group")).toHaveLength(2)
    rtl.cleanup()
    const one = sidebar(
      { tasks: both, projects, filter: { need: "", agent: "", project: "other" } },
      "project",
    )
    expect(one.view.getAllByTestId("project-group")).toHaveLength(1)
    expect(one.view.getByTestId("filter-note").textContent).toContain("elsewhere")
    rtl.fireEvent.click(one.view.getByRole("button", { name: "Clear filters" }))
    expect(one.onFilter).toHaveBeenCalledWith({ project: "", need: "", agent: "", factory: "" })
    rtl.cleanup()
    const status = sidebar({ tasks: both, projects }, "status")
    expect(status.view.getByTestId("task-list-header").textContent).toContain("Tasks")
  })

  test("what ⌘K filtered by is named, with a way back", () => {
    const { view, onFilter } = sidebar({ filter: { need: "you", agent: "codex", project: "" } })
    expect(view.getByTestId("filter-note").textContent).toContain("What needs you · Codex")
    // Only the chosen list shows.
    expect(view.queryByTestId("group-running")).toBeNull()
    rtl.fireEvent.click(
      rtl.within(view.getByTestId("filter-note")).getByRole("button", { name: "Clear filters" }),
    )
    expect(onFilter).toHaveBeenCalledWith({ need: "", agent: "", project: "", factory: "" })
  })

  test("the foot: your initials, then Settings, Docs and Theme as icons and a Feedback button", () => {
    const { view } = sidebar()
    // The avatar alone is the foot's first row; the name is its tooltip.
    const account = view.getByTestId("account")
    expect(account.textContent).toBe("MR")
    expect(account.title).toBe("Max Ritter · Individual licence")
    expect(account.getAttribute("aria-label")).toBe("Account")
    for (const name of ["Settings", "Docs"])
      expect(view.getByRole(name === "Docs" ? "link" : "button", { name })).toBeDefined()
    expect(view.getByRole("button", { name: "Light theme" })).toBeDefined()
    expect(
      view.getByRole("button", { name: "Report a bug or suggest an improvement" }).textContent,
    ).toContain("Report")
    expect(view.getByTestId("feedback-button").title).toBe("Report a bug or suggest an improvement")
    // Icons, not words, on the three: each is a 30 px button with a 16 px icon.
    expect(view.getByRole("button", { name: "Settings" }).textContent).toBe("")
    expect(view.getByRole("button", { name: "Settings" }).className).toContain("q-ic")
    expect(
      view.getByRole("button", { name: "Settings" }).querySelector("svg")?.getAttribute("class"),
    ).toContain("size-4")
  })

  test("with no name set the avatar says ME and its tooltip You", () => {
    const { view } = sidebar({ identity: null })
    const account = view.getByTestId("account")
    expect(account.textContent).toBe("ME")
    expect(account.title).toBe("You · Individual licence")
  })

  test("Theme names the theme a click switches to, and a click toggles it", () => {
    const dark = sidebar({ theme: "dark" })
    rtl.fireEvent.click(dark.view.getByRole("button", { name: "Light theme" }))
    expect(dark.onToggleTheme).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    const light = sidebar({ theme: "light" })
    expect(light.view.getByRole("button", { name: "Dark theme" })).toBeDefined()
    expect(light.view.queryByRole("button", { name: "Light theme" })).toBeNull()
  })

  test("each icon has a tooltip with the same words", async () => {
    const { view } = sidebar()
    for (const [name, role] of [
      ["Settings", "button"],
      ["Docs", "link"],
      ["Light theme", "button"],
    ] as const) {
      rtl.fireEvent.focus(view.getByRole(role, { name }))
      const tip = await rtl.waitFor(() =>
        rtl
          .within(document.body)
          .getAllByRole("tooltip")
          .find((t) => t.textContent === name),
      )
      expect(tip).toBeDefined()
      rtl.fireEvent.blur(view.getByRole(role, { name }))
    }
  })

  test("Settings is filled while a Settings page is open, and not otherwise", () => {
    const open = sidebar({ route: { view: "settings" } })
    expect(open.view.getByRole("button", { name: "Settings" }).className).toContain("on")
    expect(open.view.getByRole("button", { name: "Settings" }).getAttribute("aria-current")).toBe(
      "page",
    )
    rtl.cleanup()
    const closed = sidebar({ route: { view: "home" } })
    expect(closed.view.getByRole("button", { name: "Settings" }).className).not.toMatch(/\bon\b/)
    rtl.fireEvent.click(closed.view.getByRole("button", { name: "Settings" }))
    expect(closed.go).toHaveBeenCalledWith({ view: "settings" })
  })

  test("the trial's last three days and its end stand above the name; a plan that runs shows nothing", () => {
    const line = (licence: Licence, view: "board" | "home" = "board") => {
      rtl.cleanup()
      return sidebar({ licence, route: { view } }).view.queryByTestId("trial-line")
    }
    const trial = (daysLeft: number): Licence => ({ state: "active", tier: "trial", daysLeft })
    expect(line(trial(4))).toBeNull()
    expect(line(trial(3))?.textContent).toBe("3 days leftChoose a plan")
    expect(line(trial(1))?.textContent).toBe("1 day leftChoose a plan")
    expect(line(trial(0))?.textContent).toBe("Trial ends todayChoose a plan")
    const ended = line({ state: "trial_expired", tier: "trial" })
    expect(ended?.textContent).toBe("Trial endedChoose a plan")
    expect(ended?.getAttribute("href")).toBe("https://qualitylayer.dev/pricing")
    // On Home the card in its place says it.
    expect(line({ state: "trial_expired", tier: "trial" }, "home")).toBeNull()
    expect(line({ state: "active", tier: "solo" })).toBeNull()
    expect(line({ state: "invalid", tier: "solo" })).toBeNull()
  })

  test("Docs opens the website's docs in a new tab, and the account menu says who you are without a second Docs", async () => {
    const { view } = sidebar()
    const docs = view.getByRole("link", { name: "Docs" }) as HTMLAnchorElement
    expect(docs.getAttribute("href")).toBe("https://qualitylayer.dev/docs/")
    expect(docs.target).toBe("_blank")
    expect(docs.rel).toContain("noopener")
    expect(docs.rel).toContain("noreferrer")
    rtl.fireEvent.click(view.getByTestId("account"))
    await rtl.waitFor(() => rtl.within(document.body).getByTestId("account-who"))
    expect(
      rtl.within(document.body).queryByRole("menuitem", { name: "Docs and videos" }),
    ).toBeNull()
    // The menu names the plan, leads to the licence and the plans, and says who made it.
    const menu = rtl.within(document.body)
    expect(menu.getByTestId("account-who").textContent).toBe("Max RitterIndividual licence")
    const items = menu.getAllByRole("menuitem")
    expect(items.map((item) => item.textContent)).toEqual([
      "Licence and billing",
      "Plans and pricing",
      "Made by Max Ritter",
    ])
    expect(items[1]?.getAttribute("href")).toBe("https://qualitylayer.dev/pricing")
    expect(items[2]?.getAttribute("href")).toBe("https://maxritter.net")
    // The version sits at the bottom of the account menu.
    expect(menu.getByTestId("version").textContent).toBe("QualityLayer 16.0.0")
  })

  test("Feedback opens its sheet, the button takes the border while it is open, and Esc closes the sheet", async () => {
    function Host() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <Sidebar
            tasks={[]}
            projects={[]}
            filter={{ need: "", agent: "", project: "" }}
            onFilter={() => {}}
            route={{ view: "home" }}
            go={() => {}}
            theme="dark"
            onToggleTheme={() => {}}
            onOpenSearch={() => {}}
            identity={null}
            onHide={() => {}}
            onFeedback={() => setOpen(true)}
            feedbackOpen={open}
          />
          <FeedbackSheet
            api={
              {
                feedbackPreview: async () => ({
                  app: "16.0.0",
                  cli: "16.0.0",
                  os: "macOS 26.6",
                  arch: "arm64",
                }),
              } as unknown as Api
            }
            open={open}
            onOpenChange={setOpen}
          />
        </>
      )
    }
    const view = rtl.render(<Host />)
    expect(view.getByTestId("feedback-button").className).not.toContain("on")
    rtl.fireEvent.click(view.getByTestId("feedback-button"))
    const sheet = await rtl.waitFor(() => rtl.within(document.body).getByTestId("feedback-sheet"))
    expect(rtl.within(sheet).getByTestId("feedback-open-issue")).toBeTruthy()
    expect(view.getByTestId("feedback-button").className).toContain("on")
    rtl.fireEvent.keyDown(sheet, { key: "Escape" })
    await rtl.waitFor(() =>
      expect(rtl.within(document.body).queryByTestId("feedback-sheet") === null).toBe(true),
    )
    expect(view.getByTestId("feedback-button").className).not.toContain("on")
  })
})

describe("the task header and the step tabs", () => {
  const api = {
    doc: async (_id: string, name: string) => ({
      name,
      markdown: `# ${name}\n\nText.`,
      validation: { valid: true, errors: [] },
    }),
    putComments: async () => [],
    artifact: async () => "",
    evidence: async () => ({ name: "x", kind: "text", text: "" }),
    changes: async () => ({
      base: "a",
      head: "b",
      files: [],
      commits: [],
      uncommitted: [],
      diff: "",
    }),
    fileDiff: async () => "",
    cost: async () => ({
      steps: [],
      helpers: [],
      total: { all: 0, usd: 14.2 },
      missing: 0,
      note: "",
    }),
  } as unknown as Api
  const render = (
    task: ReturnType<typeof detail>,
    doc: string,
    patch: Record<string, unknown> = {},
  ) => {
    const go = mock((_r: unknown) => {})
    const onCopy = mock(async (text: ClipboardText, _note: string) => {
      await text
    })
    const view = rtl.render(
      <TaskView
        task={task}
        doc={doc}
        version={1}
        theme="qualitylayer"
        api={api}
        go={go}
        reload={() => {}}
        onCopy={onCopy}
        railOpen={false}
        onRail={() => {}}
        {...patch}
      />,
    )
    return { view, go, onCopy }
  }
  const waiting = session("claude-code", 0, "waiting")
  test("The header offers the branch and the folder, never a copy of the plan folder's path or the task's id", async () => {
    const { view } = render(
      detail({ id: "p~abc", dir: "/repo/docs/plans/abc", session: waiting }),
      "01-plan.md",
    )
    // Both are rows of the More menu; the row itself has a button for neither.
    const actions = view.getByTestId("task-head")
    expect(rtl.within(actions).queryByRole("button", { name: "Copy branch name" })).toBeNull()
    expect(rtl.within(actions).queryByRole("button", { name: "Show task folder" })).toBeNull()
    rtl.fireEvent.click(rtl.within(actions).getByRole("button", { name: "More" }))
    expect(
      await rtl.waitFor(() => rtl.screen.getByRole("menuitem", { name: "Show task folder" })),
    ).toBeTruthy()
    expect(
      view.queryByRole("button", { name: /Copy the plan folder|Copy the task's id/ }),
    ).toBeNull()
    expect(
      rtl.screen.queryByRole("menuitem", { name: /Copy the plan folder|Copy the task's id/ }),
    ).toBeNull()
    expect(view.container.textContent).not.toContain("Copy the plan folder's path")
    expect(view.container.textContent).not.toContain("Copy the task's id")
    // The internal id is shown nowhere.
    expect(view.container.textContent).not.toContain("p~abc")
  })

  test("Delete in the header keeps the existing confirm flow", async () => {
    const { view } = render(detail({ session: waiting }), "01-plan.md")
    await chooseFromMore(rtl, view, "Delete…")
    expect(
      await rtl.waitFor(() =>
        rtl.within(document.body).getByRole("button", { name: "Delete task" }),
      ),
    ).toBeDefined()
  })

  test("archived task deletion keeps its dialog after failure and returns Home after retry", async () => {
    traceMemory("archived:before-render")
    let fail = true
    const deleteTask = mock(async () => {
      if (fail) throw new Error("Could not delete the task")
      return { plan: null }
    })
    const archive = mock(async () => ({ archived: true }))
    const reload = mock(() => {})
    const { view, go } = render(detail({ archived: true, session: waiting }), "01-plan.md", {
      api: { ...api, deleteTask, archive },
      reload,
    })
    traceMemory("archived:after-render")
    rtl.fireEvent.click(
      rtl.within(view.getByTestId("archived-banner")).getByRole("button", { name: "Delete…" }),
    )
    traceMemory("archived:after-open-click")
    const dialog = await rtl.screen.findByRole("dialog", { name: /^Delete “/ })
    traceMemory("archived:dialog-found")
    rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Delete" }))
    traceMemory("archived:after-first-delete-click")
    await rtl.waitFor(() => expect(deleteTask).toHaveBeenCalledTimes(1))
    traceMemory("archived:first-delete-observed")
    expect(rtl.screen.getByRole("dialog", { name: /^Delete “/ })).toBeTruthy()
    expect(go).not.toHaveBeenCalled()
    fail = false
    rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Delete" }))
    traceMemory("archived:after-retry-click")
    await rtl.waitFor(() => expect(go).toHaveBeenCalledWith({ view: "home" }))
    traceMemory("archived:home-observed")
    expect(archive).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalled()
    traceMemory("archived:before-unmount-query")
    await rtl.waitFor(() => {
      expect(rtl.screen.queryByRole("dialog", { name: /^Delete “/ }) === null).toBe(true)
      expect(dialog.isConnected).toBe(false)
    })
    traceMemory("archived:dialog-absence-observed")
    traceMemory("archived:after-dialog-unmount")
  })

  /** A step in the task's second row, by the start of its spoken name. */
  const stepIn = (view: ReturnType<typeof render>["view"], name: string) =>
    rtl
      .within(view.getByRole("navigation", { name: "The task’s steps" }))
      .getByRole("button", { name: new RegExp(`^${name}`) })

  test("an agent at work on a step is its blue ring; a build that waits for its start is the person's", () => {
    const stage = (patch: Parameters<typeof detail>[0], doc: string) =>
      render(
        detail({
          stage: "implement",
          docs: detail().docs.map((d) => ({ ...d, exists: true })),
          ...patch,
        }),
        doc,
      ).view
    const who = (view: ReturnType<typeof stage>) =>
      stepIn(view, "Implement").querySelector(".ir-step-symbol")?.getAttribute("data-who")
    expect(who(stage({ session: session("claude-code") }, "checkpoint"))).toBe("agent")
    rtl.cleanup()
    expect(who(stage({ action: "implement", session: waiting }, "implement"))).toBe("you")
  })

  test("a click on a step tab opens that step, also in a browser tab with ?in=app (beta.13 bug 3)", () => {
    window.history.replaceState(null, "", "/?in=app#/task/x")
    try {
      const task = detail({
        stage: "verify",
        verifyMode: "yours",
        action: "final",
        gate: pendingGate("final"),
        session: waiting,
        docs: detail().docs.map((d) => ({ ...d, exists: true })),
      })
      const { view, go } = render(task, "verify")
      for (const [name, doc] of [
        ["Plan", "01-plan.md"],
        ["Implement", "checkpoint"],
        ["Verify", "verify"],
      ] as const) {
        rtl.fireEvent.click(stepIn(view, name))
        expect(go).toHaveBeenLastCalledWith({ view: "task", id: task.id, doc })
      }
      // The step in view is the current one, and the others are not.
      expect(stepIn(view, "Verify").getAttribute("aria-current")).toBe("step")
      expect(stepIn(view, "Plan").hasAttribute("aria-current")).toBe(false)
    } finally {
      window.history.replaceState(null, "", "/")
    }
  })
})

describe("the step line shows for the step in view only", () => {
  const api = {
    doc: async (_id: string, name: string) => ({
      name,
      markdown: `# ${name}\n\nText.`,
      validation: { valid: true, errors: [] },
    }),
    putComments: async () => [],
    artifact: async () => "",
    evidence: async () => ({ name: "x", kind: "text", text: "" }),
    changes: async () => ({
      base: "a",
      head: "b",
      files: [],
      commits: [],
      uncommitted: [],
      diff: "",
    }),
    fileDiff: async () => "",
    cost: async () => {
      throw new Error("no transcripts")
    },
  } as unknown as Api
  const render = (task: ReturnType<typeof detail>, doc: string | null) =>
    rtl.render(
      <TaskView
        task={task}
        doc={doc}
        version={1}
        theme="qualitylayer"
        api={api}
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={false}
        onRail={() => {}}
      />,
    )
  const docs = detail().docs.map((d) => ({ ...d, exists: true }))

  test("a step the task has not reached says what will happen there", () => {
    const view = render(
      detail({ stage: "plan", session: session("claude-code", 0, "waiting"), docs }),
      "verify",
    )
    expect(view.queryByTestId("step-line")).toBeNull()
    // The quiet line of a step not reached: its name, what happens there and who writes it, and the
    // way back to the step before.
    const quiet = view.getByTestId("step-quiet")
    expect(quiet.getAttribute("data-kind")).toBe("future")
    expect(quiet.textContent).toContain("Verification hasn’t started")
    expect(quiet.textContent).toContain(FUTURE_LINE.verify)
    expect(quiet.textContent).toContain("Back to Implement")
  })
})

describe("Needs you on a task page", () => {
  const gate = { ...pendingGate("01-plan.md"), id: "g1", targets: ["01-plan.md"] }
  const docs = detail().docs.map((d) => ({ ...d, exists: true }))
  const decision = (id: string): Item => ({
    id,
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: "Engineering decision · diagram",
    what: `The flow decides from the Plan (${id})`,
    answers: { options: ["agree", "change"] },
    blocking: false,
    state: "open",
  })
  const mount = (
    task: ReturnType<typeof detail>,
    gateMock = mock(async (..._args: unknown[]) => ({})),
  ) => {
    const api = {
      doc: async (_id: string, name: string) => ({
        name,
        markdown: `# ${name}\n\nText.`,
        validation: { valid: true, errors: [] },
      }),
      gate: gateMock,
      putComments: async () => [],
      artifact: async () => "",
      cost: async () => {
        throw new Error("x")
      },
    } as unknown as Api
    const view = rtl.render(
      <TaskView
        task={task}
        doc="01-plan.md"
        version={1}
        theme="qualitylayer"
        api={api}
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={false}
        onRail={() => {}}
      />,
    )
    return { view, gateMock }
  }
  const task = (items: Item[]) =>
    detail({
      stage: "plan",
      action: "review",
      gate,
      session: session("claude-code", 0, "waiting"),
      docs,
      items,
    })

  test("a gate with no items says so in one sentence; a task that carries no list at all says the same", () => {
    const empty = mount(task([]))
    expect(
      empty.view.getByText("Nothing needs a closer look; read the Plan and approve."),
    ).toBeDefined()
    empty.view.unmount()
    const unknown = mount(
      detail({
        stage: "plan",
        action: "review",
        gate,
        session: session("claude-code", 0, "waiting"),
        docs,
      }),
    )
    // Not the old reader: the card and its sentence are there, as for an empty list (QA must-fix 3).
    expect(unknown.view.getByTestId("needs-you")).toBeDefined()
    expect(
      unknown.view.getByText("Nothing needs a closer look; read the Plan and approve."),
    ).toBeDefined()
  })

  test("an item carries no comment button and the sidebar no Feedback tab: marks go through QuickAsk", () => {
    const onRail = mock((_o: boolean) => {})
    const view = rtl.render(
      <TaskView
        task={task([decision("a")])}
        doc="01-plan.md"
        version={1}
        theme="qualitylayer"
        api={
          {
            doc: async () => ({
              name: "x",
              markdown: "# x",
              validation: { valid: true, errors: [] },
            }),
            cost: async () => {
              throw new Error("x")
            },
            artifact: async () => "",
          } as unknown as Api
        }
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={true}
        onRail={onRail}
      />,
    )
    expect(view.queryByRole("button", { name: "Give feedback on a" })).toBeNull()
    expect(view.queryByRole("tab", { name: /^Feedback/ })).toBeNull()
    expect(view.queryByTestId("comments-panel")).toBeNull()
    expect(onRail).not.toHaveBeenCalled()
  })
})

describe("Trouble", () => {
  test("a server that cannot be reached is one red line, and the page asks again every few seconds", () => {
    jest.useFakeTimers()
    try {
      const retry = mock(() => {})
      const view = rtl.render(<ServerDown retry={retry} />)
      expect(view.getByTestId("server-down").textContent).toContain(
        "The App cannot reach QualityLayer on this computer. It tries again every few seconds.",
      )
      expect(view.getByRole("alert")).toBeDefined()
      rtl.act(() => {
        jest.advanceTimersByTime(RETRY_MS * 3)
      })
      expect(retry).toHaveBeenCalledTimes(3)
      view.unmount()
      rtl.act(() => {
        jest.advanceTimersByTime(RETRY_MS * 2)
      })
      expect(retry).toHaveBeenCalledTimes(3)
    } finally {
      jest.useRealTimers()
    }
  })

  test("what counts as an unreachable server: no answer at all, or a gateway without one; not a refusal", () => {
    expect(unreachable(new TypeError("Failed to fetch"))).toBe(true)
    expect(unreachable(Object.assign(new Error("bad gateway"), { status: 502 }))).toBe(true)
    expect(unreachable(Object.assign(new Error("forbidden"), { status: 403 }))).toBe(false)
    expect(unreachable(Object.assign(new Error("unknown task"), { status: 404 }))).toBe(false)
    expect(unreachable(null)).toBe(false)
  })
})
