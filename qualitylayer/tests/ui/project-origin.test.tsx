// Where a task comes from, outside the sidebar: Home's Needs attention and Running rows, the task
// header and ⌘K's task rows show the project's tile and name, in the color and under the name the
// person gave the project.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ReactNode } from "react"
import type { ProjectLooks } from "../../src/core/project-look.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { Home } = await import("../../src/ui/Home.tsx")
const { CommandBox } = await import("../../src/ui/kit/CommandBox.tsx")
const { TaskTopBar } = await import("../../src/ui/shell/TaskTopBar.tsx")
const { ProjectLooksContext } = await import("../../src/ui/sidebar/look-context.tsx")
const { api } = await import("../../src/ui/api.ts")
const { TooltipProvider } = await import("../../src/ui/components/ui/tooltip.tsx")

import type { Api } from "../../src/ui/api.ts"

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const H = 3_600_000
const NOW = 1_000 * H

/** The name beside the tile. */
const originName = (el: HTMLElement) => el.querySelector(".pj-origin-name")?.textContent

const looks: ProjectLooks = {
  order: [],
  projects: { alpha: { label: "Alpha team", color: "teal" } },
}

const withLooks = (node: ReactNode, value: ProjectLooks = looks) => (
  <ProjectLooksContext.Provider value={value}>{node}</ProjectLooksContext.Provider>
)

const yours = summary({
  id: "alpha~wait",
  project: "alpha",
  projectName: "alpha-api",
  title: "Plan ready",
  stage: "plan",
  action: "review",
  waitingSince: NOW - 40 * 60_000,
  gate: { ...pendingGate("03-plan.md"), opened: NOW - 40 * 60_000 },
})
const running = summary({
  id: "beta~run",
  project: "beta",
  projectName: "beta-web",
  title: "Build in progress",
  stage: "implement",
  session: {
    agent: "codex",
    phase: "implement",
    state: "busy",
    heartbeat: NOW,
    since: NOW - H,
    checkout: "/repo",
  },
})

function renderHome(tasks: ReturnType<typeof summary>[], value?: ProjectLooks) {
  return rtl.render(
    withLooks(
      <Home
        api={{} as unknown as Api}
        tasks={tasks}
        project=""
        agent=""
        need=""
        go={() => {}}
        now={NOW}
        onNeed={() => {}}
        onCopy={() => {}}
        reload={() => {}}
      />,
      value,
    ),
  )
}

test("Home's Needs attention and Running rows begin their second line with the project's tile and name", () => {
  const view = renderHome([yours, running])
  const needs = rtl.within(view.getByRole("region", { name: "Needs you" }))
  const origin = needs.getByTestId("project-origin")
  expect(originName(origin)).toBe("Alpha team")
  const tile = origin.querySelector('[data-testid="project-tile"]')
  expect(tile?.textContent).toBe("AT")
  expect(tile?.getAttribute("data-color")).toBe("teal")
  // The row's second line begins with the origin: where the task comes from, under its title.
  const line = origin.closest(".hf-who")
  expect(line?.querySelector("button.hf-title")?.textContent).toBe("Plan ready")
  expect(line?.querySelector(".hf-meta")?.firstElementChild).toBe(origin)
  expect(line?.textContent).toContain("Alpha team")

  const run = rtl.within(view.getByRole("region", { name: "Running" }))
  expect(originName(run.getByTestId("project-origin"))).toBe("beta-web")
  expect(
    run.getByTestId("project-origin").querySelector('[data-testid="project-tile"]')?.textContent,
  ).toBe("BW")
})

test("without the App's looks a row still names its project", () => {
  const view = rtl.render(
    <Home
      api={{} as unknown as Api}
      tasks={[yours]}
      project=""
      agent=""
      need=""
      go={() => {}}
      now={NOW}
      onNeed={() => {}}
      onCopy={() => {}}
      reload={() => {}}
    />,
  )
  expect(originName(view.getByTestId("project-origin"))).toBe("alpha-api")
})

const planTask = () => {
  const task = detail({
    id: "alpha~wait",
    project: "alpha",
    projectName: "alpha-api",
    title: "Plan ready",
    stage: "plan",
    action: null,
    gate: null,
    items: [],
  })
  return {
    task,
    view: "03-plan.md",
    api,
    version: 1,
    theme: "light",
    live: { busy: false, decide: mock(async () => true), quote: mock(() => {}) },
    step: {},
    tabs: [],
    onOpen: mock(() => {}),
    onOpenDoc: mock(() => {}),
    onSidebar: mock(() => {}),
    onCopy: mock(() => {}),
    onFullScreen: mock(() => {}),
    reload: mock(() => {}),
  } as unknown as TaskSurfaceProps
}

test("the task's first row puts the project's tile and name before the title, and leaves the title as it was", () => {
  const view = rtl.render(withLooks(<TaskTopBar {...planTask()} />))
  const head = view.getByTestId("task-head")
  const title = rtl.within(head).getByRole("heading", { level: 1 })
  const project = rtl.within(head).getByText("Alpha team /")
  expect(project.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(project.closest("h1")).toBeNull()
  expect(title.textContent).toBe("Plan ready")
})

test("the row's project follows the look when it changes", () => {
  const props = planTask()
  const view = rtl.render(withLooks(<TaskTopBar {...props} />, looks))
  expect(view.getByText("Alpha team /")).toBeTruthy()
  view.rerender(
    withLooks(<TaskTopBar {...props} />, { order: [], projects: { alpha: { label: "Renamed" } } }),
  )
  expect(view.getByText("Renamed /")).toBeTruthy()
  expect(view.queryByText("Alpha team /")).toBeNull()
})

function renderBox(tasks: ReturnType<typeof summary>[], value?: ProjectLooks) {
  return rtl.render(
    withLooks(
      <TooltipProvider>
        <CommandBox
          open
          onOpenChange={() => {}}
          tasks={tasks}
          projects={[
            { id: "alpha", name: "alpha-api", paths: [], lastSeen: 1 },
            { id: "beta", name: "beta-web", paths: [], lastSeen: 1 },
          ]}
          onSearch={async () => []}
          go={() => {}}
          filter={{ need: "", agent: "", project: "" }}
          onFilter={() => {}}
        />
      </TooltipProvider>,
      value,
    ),
  )
}

test("⌘K's task rows show the project's tile, named for assistive technology", () => {
  renderBox([yours, running])
  const box = rtl.within(document.body)
  const option = box.getAllByRole("option").find((o) => o.textContent?.includes("Plan ready"))
  const tile = rtl.within(option as HTMLElement).getByRole("img", { name: "Alpha team" })
  expect(tile.textContent).toBe("AT")
  expect(tile.getAttribute("data-color")).toBe("teal")
  const other = box.getAllByRole("option").find((o) => o.textContent?.includes("Build in progress"))
  expect(rtl.within(other as HTMLElement).getByRole("img", { name: "beta-web" })).toBeTruthy()
})

test("⌘K lists the projects under the project's look name", () => {
  renderBox([yours, running])
  const box = rtl.within(document.body)
  expect(box.getByRole("option", { name: /^Alpha team/ })).toBeTruthy()
  expect(box.getByRole("option", { name: /^beta-web/ })).toBeTruthy()
})
