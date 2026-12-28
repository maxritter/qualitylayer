// A project's menu: the ⋯ button opens it as a dropdown, a right-click on the header opens the same
// list at the pointer. Each item, the Color row with its pressed state, Move up and Move down
// disabled at the ends, Rename in place with its keys, Hide and Show again.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { ComponentProps } from "react"
import type { LookPatch, ProjectLooks } from "../../src/core/project-look.ts"
import type { TaskSummary } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { PREF } = await import("../../src/ui/prefs.ts")
const { applyLook, applyOrder } = await import("../../src/ui/sidebar/look-api.ts")
const { useState } = await import("react")

const copied = mock(async (_text: string) => {})

beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: copied },
    configurable: true,
  })
  copied.mockClear()
})
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const project = (id: string, lastSeen = 1) => ({
  id,
  name: id,
  paths: [`/repos/${id}`],
  lastSeen,
})
let n = 0
const task = (p: string, title: string): TaskSummary =>
  summary({ id: `${p}~t${++n}`, project: p, projectName: p, title })

const PROJECTS = [project("alpha", 3), project("beta", 2), project("gamma", 1)]
const TASKS = [task("alpha", "A one"), task("beta", "B one"), task("gamma", "G one")]
const LOOKS: ProjectLooks = { order: ["alpha", "beta", "gamma"], projects: {} }

type Props = ComponentProps<typeof Sidebar>

/** The sidebar with looks the way the App keeps them: a change applies at once. */
function Harness({ initial = LOOKS, ...rest }: Partial<Props> & { initial?: ProjectLooks }) {
  const [looks, setLooks] = useState(initial)
  const props: Props = {
    interaction: true,
    tasks: TASKS,
    projects: PROJECTS,
    filter: { project: "", agent: "", need: "" },
    onFilter: () => {},
    route: { view: "home" },
    go: () => {},
    theme: "light",
    onToggleTheme: () => {},
    onOpenSearch: () => {},
    identity: null,
    onHide: () => {},
    looks,
    ...rest,
    onLook: (id, patch) => {
      rest.onLook?.(id, patch)
      setLooks((was) => applyLook(was, id, patch as LookPatch))
    },
    onOrder: (ids) => {
      rest.onOrder?.(ids)
      setLooks((was) => applyOrder(was, ids))
    },
  }
  return <Sidebar {...props} />
}

function render(patch: Partial<Props> & { initial?: ProjectLooks } = {}) {
  const calls = {
    look: mock((_id: string, _patch: unknown) => {}),
    order: mock((_ids: string[]) => {}),
    newTaskIn: mock((_id: string, _anchor: HTMLElement) => {}),
    reveal: mock((_id: string) => {}),
  }
  const view = rtl.render(
    <Harness
      onLook={calls.look}
      onOrder={calls.order}
      onNewTaskIn={calls.newTaskIn}
      onReveal={calls.reveal}
      {...patch}
    />,
  )
  return { view, ...calls }
}

const head = (view: ReturnType<typeof render>["view"], id: string) =>
  view
    .getAllByTestId("project-head")
    .find((h) => h.closest("[data-project]")?.getAttribute("data-project") === id) as HTMLElement
const names = (view: ReturnType<typeof render>["view"]) =>
  view.getAllByTestId("project-head").map((h) => h.querySelector(".pj-name")?.textContent)

async function openMenu(view: ReturnType<typeof render>["view"], id: string) {
  rtl.fireEvent.click(rtl.within(head(view, id)).getByRole("button", { name: / options$/ }))
  return rtl.within(await view.findByTestId("project-menu"))
}

const labels = (menu: ReturnType<typeof rtl.within>) =>
  menu
    .getAllByRole("menuitem")
    .map((item: HTMLElement) => item.textContent?.replace(/⌥[↑↓]/, "").trim())

test("⋯ opens the project's menu: every item, the Color row and the folder path at the foot", async () => {
  const { view } = render()
  const menu = await openMenu(view, "beta")
  expect(labels(menu)).toEqual([
    "New task here",
    "Rename",
    "Move up",
    "Move down",
    "Fold the others",
    "Open in Finder",
    "Copy path",
    "Hide project",
  ])
  const swatches = menu.getByRole("group", { name: "Color" })
  expect(
    rtl
      .within(swatches)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label")),
  ).toEqual(["Gray", "Slate", "Teal", "Green", "Olive", "Brown", "Rose", "Plum"])
  expect(menu.getByText("/repos/beta").className).toContain("pj-menu-path")
  // The hints beside the move items name the keys.
  expect(menu.getByRole("menuitem", { name: /Move up/ }).textContent).toContain("⌥↑")
  expect(menu.getByRole("menuitem", { name: /Move down/ }).textContent).toContain("⌥↓")
})

test("Open in Finder is left out where the App cannot open it", async () => {
  const { view } = render({ onReveal: undefined })
  const menu = await openMenu(view, "beta")
  expect(labels(menu)).not.toContain("Open in Finder")
  expect(labels(menu)).toContain("Copy path")
})

test("New task here hands over the project and its header", async () => {
  const { view, newTaskIn } = render()
  const menu = await openMenu(view, "gamma")
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "New task here" }))
  expect(newTaskIn).toHaveBeenCalledTimes(1)
  expect(newTaskIn.mock.calls[0]?.[0]).toBe("gamma")
  expect(newTaskIn.mock.calls[0]?.[1]).toBeInstanceOf(HTMLElement)
})

test("Open in Finder asks to show the project's folder", async () => {
  const { view, reveal } = render()
  const menu = await openMenu(view, "beta")
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Open in Finder" }))
  expect(reveal).toHaveBeenCalledWith("beta")
})

test("Copy path writes the first folder to the clipboard", async () => {
  const { view } = render()
  const menu = await openMenu(view, "beta")
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Copy path" }))
  await rtl.waitFor(() => expect(copied).toHaveBeenCalledWith("/repos/beta"))
})

test("the Color row shows the project's color pressed and sets another one", async () => {
  const { view, look } = render({
    initial: { order: LOOKS.order, projects: { beta: { color: "plum" } } },
  })
  const menu = await openMenu(view, "beta")
  const swatch = (name: string) => menu.getByRole("button", { name })
  expect(swatch("Plum").getAttribute("aria-pressed")).toBe("true")
  expect(swatch("Teal").getAttribute("aria-pressed")).toBe("false")
  rtl.fireEvent.click(swatch("Teal"))
  expect(look).toHaveBeenCalledWith("beta", { color: "teal" })
  // The menu stays open and the pressed swatch follows; the header's tile changes with it.
  await rtl.waitFor(() => expect(swatch("Teal").getAttribute("aria-pressed")).toBe("true"))
  expect(swatch("Plum").getAttribute("aria-pressed")).toBe("false")
  expect(head(view, "beta").querySelector("[data-color]")?.getAttribute("data-color")).toBe("teal")
})

test("a project with no color of its own shows its default one pressed", async () => {
  const { view } = render()
  const menu = await openMenu(view, "alpha")
  const color = head(view, "alpha").querySelector("[data-color]")?.getAttribute("data-color") ?? ""
  const pressed = menu
    .getAllByRole("button")
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.getAttribute("aria-label")?.toLowerCase())
  expect(pressed).toEqual([color])
})

test("Move up and Move down are disabled at the ends and move the project between its neighbours", async () => {
  const { view, order } = render()
  const first = await openMenu(view, "alpha")
  expect(first.getByRole("menuitem", { name: /Move up/ }).getAttribute("aria-disabled")).toBe(
    "true",
  )
  expect(
    first.getByRole("menuitem", { name: /Move down/ }).getAttribute("aria-disabled"),
  ).toBeNull()
  rtl.fireEvent.keyDown(first.getByRole("menuitem", { name: /Move up/ }), { key: "Escape" })
  await rtl.waitFor(() => expect(view.queryByTestId("project-menu") === null).toBe(true))

  const last = await openMenu(view, "gamma")
  expect(last.getByRole("menuitem", { name: /Move down/ }).getAttribute("aria-disabled")).toBe(
    "true",
  )
  expect(last.getByRole("menuitem", { name: /Move up/ }).getAttribute("aria-disabled")).toBeNull()
  rtl.fireEvent.click(last.getByRole("menuitem", { name: /Move up/ }))
  expect(order).toHaveBeenCalledWith(["alpha", "gamma", "beta"])
  await rtl.waitFor(() => expect(names(view)).toEqual(["alpha", "gamma", "beta"]))
})

test("Move down keeps the hidden projects where they were", async () => {
  const { view, order } = render({
    initial: { order: ["alpha", "beta", "gamma"], projects: { beta: { hidden: true } } },
  })
  expect(names(view)).toEqual(["alpha", "gamma"])
  const menu = await openMenu(view, "alpha")
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /Move down/ }))
  expect(order).toHaveBeenCalledWith(["beta", "gamma", "alpha"])
})

test("Fold the others folds every other project and leaves this one open", async () => {
  localStorage.setItem(PREF.folded, JSON.stringify(["beta"]))
  const { view } = render()
  const menu = await openMenu(view, "beta")
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Fold the others" }))
  await rtl.waitFor(() =>
    expect(
      view
        .getAllByTestId("project-head")
        .map((h) => h.querySelector("[aria-expanded]")?.getAttribute("aria-expanded")),
    ).toEqual(["false", "true", "false"]),
  )
  expect(JSON.parse(localStorage.getItem(PREF.folded) ?? "[]").sort()).toEqual(["alpha", "gamma"])
})

test("Hide takes the project off the list; Show again in the Hidden fold brings it back", async () => {
  const { view, look } = render()
  const menu = await openMenu(view, "beta")
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Hide project" }))
  expect(look).toHaveBeenCalledWith("beta", { hidden: true })
  await rtl.waitFor(() => expect(names(view)).toEqual(["alpha", "gamma"]))
  rtl.fireEvent.click(view.getByRole("button", { name: "Hidden projects · 1" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Show beta again" }))
  expect(look).toHaveBeenLastCalledWith("beta", { hidden: false })
  await rtl.waitFor(() => expect(names(view)).toEqual(["alpha", "beta", "gamma"]))
})

// ---------------------------------------------------------------- rename in place

const rename = (view: ReturnType<typeof render>["view"], id: string) => {
  // Rename is an item of the menu; the header turns into a field.
  return openMenu(view, id).then((menu) => {
    rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Rename" }))
    return view.findByRole("textbox", { name: "Project name" }) as Promise<HTMLInputElement>
  })
}

test("Rename turns the header into a field with the current name; Enter saves", async () => {
  const { view, look } = render()
  const field = await rename(view, "beta")
  expect(field.value).toBe("beta")
  expect(document.activeElement).toBe(field)
  rtl.fireEvent.change(field, { target: { value: "  Beta team " } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect(look).toHaveBeenCalledWith("beta", { label: "Beta team" })
  await rtl.waitFor(() => expect(names(view)).toEqual(["alpha", "Beta team", "gamma"]))
  expect(view.queryByRole("textbox", { name: "Project name" })).toBeNull()
})

test("leaving the field saves too; an empty name goes back to the folder's name", async () => {
  const { view, look } = render({
    initial: { order: LOOKS.order, projects: { beta: { label: "Beta team" } } },
  })
  const field = await rename(view, "beta")
  expect(field.value).toBe("Beta team")
  rtl.fireEvent.change(field, { target: { value: "" } })
  rtl.fireEvent.blur(field)
  expect(look).toHaveBeenCalledWith("beta", { label: null })
  await rtl.waitFor(() => expect(names(view)).toEqual(["alpha", "beta", "gamma"]))
})

test("Escape cancels the rename and a name left as it was saves nothing", async () => {
  const { view, look } = render()
  const field = await rename(view, "beta")
  rtl.fireEvent.change(field, { target: { value: "Something else" } })
  rtl.fireEvent.keyDown(field, { key: "Escape" })
  expect(view.queryByRole("textbox", { name: "Project name" })).toBeNull()
  expect(names(view)).toEqual(["alpha", "beta", "gamma"])
  expect(look).not.toHaveBeenCalled()

  const again = await rename(view, "beta")
  rtl.fireEvent.keyDown(again, { key: "Enter" })
  expect(look).not.toHaveBeenCalled()
})

test("a name is cut at the 40 characters the server allows", async () => {
  const { view } = render()
  const field = await rename(view, "beta")
  expect(field.maxLength).toBe(40)
})

// ---------------------------------------------------------------- right-click

const right = (target: Element) => {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  rtl.act(() => {
    target.dispatchEvent(event)
  })
  return event
}

test("a right-click on a header opens the same list at the pointer, without the swatches", async () => {
  const { view, order } = render()
  expect(right(head(view, "beta")).defaultPrevented).toBe(true)
  const menu = rtl.within(await view.findByTestId("point-menu"))
  expect(labels(menu)).toEqual([
    "New task here",
    "Rename",
    "Color…",
    "Move up",
    "Move down",
    "Fold the others",
    "Open in Finder",
    "Copy path",
    "Hide project",
  ])
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Move down" }))
  expect(order).toHaveBeenCalledWith(["alpha", "gamma", "beta"])
})

test("on the first and last project the right-click menu disables the move that has no room", async () => {
  const { view } = render()
  right(head(view, "alpha"))
  const menu = rtl.within(await view.findByTestId("point-menu"))
  expect(menu.getByRole("menuitem", { name: "Move up" }).getAttribute("aria-disabled")).toBe("true")
  expect(menu.getByRole("menuitem", { name: "Move down" }).getAttribute("aria-disabled")).toBeNull()
})

test("Color… in the right-click menu opens the project's dropdown with the swatches", async () => {
  const { view, look } = render()
  right(head(view, "gamma"))
  const menu = rtl.within(await view.findByTestId("point-menu"))
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Color…" }))
  const dropdown = rtl.within(await view.findByTestId("project-menu"))
  rtl.fireEvent.click(dropdown.getByRole("button", { name: "Olive" }))
  expect(look).toHaveBeenCalledWith("gamma", { color: "olive" })
})

test("Rename from the right-click menu edits the header in place", async () => {
  const { view, look } = render()
  right(head(view, "alpha"))
  const menu = rtl.within(await view.findByTestId("point-menu"))
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Rename" }))
  const field = (await view.findByRole("textbox", { name: "Project name" })) as HTMLInputElement
  rtl.fireEvent.change(field, { target: { value: "first" } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect(look).toHaveBeenCalledWith("alpha", { label: "first" })
})

test("without look handlers the header offers no menu and the browser's own is held back by the App", () => {
  const view = rtl.render(
    <Sidebar
      interaction
      tasks={TASKS}
      projects={PROJECTS}
      filter={{ project: "", agent: "", need: "" }}
      onFilter={() => {}}
      route={{ view: "home" }}
      go={() => {}}
      theme="light"
      onToggleTheme={() => {}}
      onOpenSearch={() => {}}
      identity={null}
      onHide={() => {}}
    />,
  )
  expect(view.queryByRole("button", { name: "alpha options" })).toBeNull()
  right(view.getAllByTestId("project-head")[0] as HTMLElement)
  expect(view.queryByTestId("point-menu")).toBeNull()
})
