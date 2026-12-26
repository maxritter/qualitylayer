// Quiet Home: All clear in place of two empty lists, the unfinished New task request, and Recently finished.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { NO_LOOKS, type ProjectLooks } from "../../src/core/project-look.ts"
import type { Api } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { Home } = await import("../../src/ui/Home.tsx")
const { PREF } = await import("../../src/ui/prefs.ts")
const { ProjectLooksContext } = await import("../../src/ui/sidebar/look-context.tsx")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const H = 3_600_000
const NOW = new Date("2026-11-05T12:00:00").getTime()

const waiting = (id: string, title: string) =>
  summary({
    id,
    title,
    stage: "verify",
    verifyMode: "yours",
    action: "final",
    waitingSince: NOW - H,
    gate: { ...pendingGate("final"), opened: NOW - H },
    openItems: 1,
  })

const shipped = (id: string, title: string, daysAgo: number) =>
  summary({
    id,
    title,
    stage: "shipped",
    projectName: "platform",
    closing: {
      shipped: new Date(NOW - daysAgo * 24 * H).toISOString(),
      how: "merged",
      slices: 1,
      firstPass: true,
      touched: [],
    },
  })

function home(
  tasks: ReturnType<typeof summary>[],
  props: Record<string, unknown> = {},
  looks: ProjectLooks = NO_LOOKS,
) {
  const api = { task: mock(async (id: string) => detail({ id, items: [], comments: [] })) }
  return rtl.render(
    <ProjectLooksContext.Provider value={looks}>
      <Home
        api={api as unknown as Api}
        tasks={tasks}
        project=""
        agent=""
        need=""
        go={() => {}}
        now={NOW}
        onNeed={() => {}}
        onCopy={() => {}}
        reload={() => {}}
        {...props}
      />
    </ProjectLooksContext.Provider>,
  )
}

test("nothing waiting and nothing running is one All clear line under the header's New task", () => {
  const onNewTask = mock((_button: HTMLElement) => {})
  const view = home([], { onNewTask })
  const line = view.getByTestId("all-clear")
  expect(line.textContent).toContain("All clear. Nothing waits on you and no agent is working.")
  expect(view.queryByTestId("needs-you")).toBeNull()
  expect(view.queryByTestId("in-progress")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "New task" }))
  expect(onNewTask).toHaveBeenCalledTimes(1)
})

test("a Home filter keeps its own list instead of All clear", () => {
  const view = home([], { need: "you" })
  expect(view.queryByTestId("all-clear")).toBeNull()
  expect(view.getByTestId("needs-you")).toBeTruthy()
  expect(view.queryByTestId("shipped-lately")).toBeNull()
})

test("an unfinished request offers Continue and Discard under All clear", () => {
  const onContinueUnfinished = mock((_button: HTMLElement) => {})
  const onDiscardUnfinished = mock(() => {})
  const view = home([], {
    onNewTask: () => {},
    unfinished: { request: "  Add rate limits to the public API  ", project: "platform" },
    onContinueUnfinished,
    onDiscardUnfinished,
  })
  const draft = view.getByTestId("unfinished-request")
  expect(draft.textContent).toContain("Unfinished request · platform")
  expect(draft.textContent).toContain("Add rate limits to the public API")
  expect(view.getByTestId("all-clear")).toBeTruthy()
  rtl.fireEvent.click(rtl.within(draft).getByRole("button", { name: "Continue" }))
  rtl.fireEvent.click(rtl.within(draft).getByRole("button", { name: "Discard" }))
  expect(onContinueUnfinished).toHaveBeenCalledTimes(1)
  expect(onDiscardUnfinished).toHaveBeenCalledTimes(1)
})

test("with work listed, the unfinished request follows the lists; a blank one is not shown", () => {
  const props = { onContinueUnfinished: () => {}, onDiscardUnfinished: () => {} }
  const busy = home([waiting("p~turn", "Your turn")], {
    ...props,
    unfinished: { request: "Fix CSV export" },
  })
  expect(busy.queryByTestId("all-clear")).toBeNull()
  const main = busy.getByTestId("home-main-column")
  const order = [...main.children].map((el) => el.getAttribute("data-testid"))
  expect(order.indexOf("unfinished-request")).toBeGreaterThan(order.indexOf("in-progress"))
  rtl.cleanup()
  const blank = home([], { ...props, unfinished: { request: "   " } })
  expect(blank.queryByTestId("unfinished-request")).toBeNull()
})

test("Recently finished lists the three newest, opens a task, and links to all finished", () => {
  const go = mock()
  const onNeed = mock()
  const view = home(
    [
      shipped("p~old", "Oldest", 20),
      shipped("p~a", "Newest", 0),
      shipped("p~b", "Second", 1),
      shipped("p~c", "Third", 3),
    ],
    { go, onNeed },
  )
  const section = view.getByTestId("shipped-lately")
  const rows = rtl.within(section).getAllByRole("listitem")
  expect(rows.map((row) => row.querySelector(".hq-t")?.textContent)).toEqual([
    "Newest",
    "Second",
    "Third",
  ])
  expect(rows[1]?.textContent).toContain("platform · merged · yesterday")
  rtl.fireEvent.click(rtl.within(section).getByText("Newest"))
  expect(go).toHaveBeenCalledWith({ view: "task", id: "p~a", doc: null })
  rtl.fireEvent.click(rtl.within(section).getByRole("button", { name: "All finished" }))
  expect(onNeed).toHaveBeenCalledWith("shipped")
})

test("Recently finished folds from its header and stays folded", () => {
  const tasks = [shipped("p~a", "Newest", 0)]
  const view = home(tasks)
  const fold = view.getByRole("button", { name: "Recently finished" })
  expect(fold.getAttribute("aria-expanded")).toBe("true")
  rtl.fireEvent.click(fold)
  expect(fold.getAttribute("aria-expanded")).toBe("false")
  expect(view.queryByText("Newest")).toBeNull()
  expect(localStorage.getItem(PREF.homeShipped)).toBe("folded")
  rtl.cleanup()
  const again = home(tasks)
  expect(
    again.getByRole("button", { name: "Recently finished" }).getAttribute("aria-expanded"),
  ).toBe("false")
})

test("without shipped tasks there is no Recently finished", () => {
  const view = home([])
  expect(view.queryByTestId("shipped-lately")).toBeNull()
})

test("the rows say a project's name as the person set it", () => {
  const done = shipped("p~done", "Shipped it", 1)
  const idle = summary({ id: "p~idle", title: "Waits for an agent", projectName: "platform" })
  const looks = { order: [], projects: { [done.project]: { label: "Harbour" } } }
  const view = home([idle, done], {}, looks)
  for (const row of ["no-agent-line", "shipped-row"])
    expect(view.getByTestId(row).textContent).toContain("Harbour · ")
  expect(view.container.textContent).not.toContain("platform")
})
