import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { ComponentProps } from "react"
import { notificationsOf } from "../../src/core/interaction-shell/notifications.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"
import { summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { PREF } = await import("../../src/ui/prefs.ts")
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

for (const selected of [true, false]) {
  test(`Archived stays collapsible with a postponed build ${selected ? "selected" : "unselected"}`, () => {
    const task = summary({ archived: true, stage: "implement", action: "implement" })
    expect(notificationsOf([task])).toEqual([])
    // The Archived group belongs to the status grouping.
    localStorage.setItem(PREF.groupBy, "status")
    localStorage.setItem(PREF.archived, "open")
    const go = mock()
    const props: ComponentProps<typeof Sidebar> = {
      interaction: true,
      tasks: [task],
      projects: [],
      filter: { project: "", agent: "", need: "" },
      onFilter: () => {},
      route: selected ? { view: "task", id: task.id, doc: null } : { view: "home" },
      go,
      theme: "dark",
      onToggleTheme: () => {},
      onOpenSearch: () => {},
      identity: null,
      onHide: () => {},
    }
    const view = rtl.render(<Sidebar {...props} />)
    const group = view.getByTestId("archived-group")
    const toggle = rtl.within(group).getByRole("button", { name: /^Archived\s*1$/ })
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(rtl.within(group).getByTestId("task-item").getAttribute("data-state")).toBe("archived")
    expect(rtl.within(group).getByTestId("task-item-sub").textContent).toBe(
      "Archived · restore when ready",
    )
    expect(rtl.within(group).getByTestId("task-item").querySelector('[data-who="you"]')).toBeNull()
    rtl.fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(rtl.within(group).queryByTestId("task-item")).toBeNull()
    expect(localStorage.getItem(PREF.archived)).toBe("closed")
    if (selected) {
      const openNow = present(view.getByText("Open now").closest(".q-sgroup"), "the Open now group")
      rtl.fireEvent.click(rtl.within(openNow as HTMLElement).getByTestId("task-item"))
      expect(go).toHaveBeenCalledWith({ view: "task", id: task.id, doc: null })
    }
    rtl.fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(rtl.within(group).getByTestId("task-item")).toBeTruthy()
    expect(view.queryByText(/Your move|start the build/)).toBeNull()
  })
}

test("an archived earlier-workflow task says Files only and never offers a restore", () => {
  const task = summary({ archived: true, earlier: true, stage: "implement" })
  localStorage.setItem(PREF.groupBy, "status")
  localStorage.setItem(PREF.archived, "open")
  const view = rtl.render(
    <Sidebar
      interaction
      tasks={[task]}
      projects={[]}
      filter={{ project: "", agent: "", need: "" }}
      onFilter={() => {}}
      route={{ view: "home" }}
      go={mock()}
      theme="dark"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  const group = view.getByTestId("archived-group")
  expect(rtl.within(group).getByTestId("task-item-sub").textContent).toBe("Files only")
  expect(view.queryByText(/restore when ready/)).toBeNull()
})
