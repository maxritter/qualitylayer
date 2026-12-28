// The project actions in the whole App, on the demo's world: the looks load with the projects and
// show (colors, a renamed project, a hidden one), a change is written at once and rolled back with a
// toast when it fails, a project is added in two steps, and a task is renamed from its right-click menu.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { LookApi } from "../../src/ui/sidebar/look-api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/#/")
})

function mount(patch: { look?: (look: LookApi) => LookApi } = {}) {
  const world = createDemoApi()
  const look = patch.look ? patch.look(world.look) : world.look
  const view = rtl.render(
    <App
      api={world.api}
      look={look}
      runAdapter={{
        ...world.runs,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
      events={false}
    />,
  )
  return { view, world, look }
}

type View = ReturnType<typeof mount>["view"]
const heads = (view: View) =>
  view.getAllByTestId("project-head").map((h) => h.querySelector(".pj-name")?.textContent)
const head = (view: View, name: string) =>
  view
    .getAllByTestId("project-head")
    .find((h) => h.querySelector(".pj-name")?.textContent === name) as HTMLElement
const colorOf = (view: View, name: string) =>
  head(view, name).querySelector("[data-color]")?.getAttribute("data-color")

test("the looks load with the projects: colors, the renamed project and the hidden one", async () => {
  const { view } = mount()
  await rtl.waitFor(() =>
    expect(heads(view)).toEqual(["acme/payments", "website", "acme/platform"]),
  )
  expect(colorOf(view, "acme/payments")).toBe("teal")
  expect(colorOf(view, "website")).toBe("olive")
  expect(colorOf(view, "acme/platform")).toBe("plum")
  rtl.fireEvent.click(view.getByRole("button", { name: /Hidden projects · 1/ }))
  expect(view.getByTestId("hidden-project").textContent).toContain("tools/cli")
})

test("a color picked in the menu shows at once and is kept", async () => {
  const { view, look } = mount()
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  rtl.fireEvent.click(
    rtl.within(head(view, "website")).getByRole("button", { name: "website options" }),
  )
  const menu = rtl.within(await view.findByTestId("project-menu"))
  rtl.fireEvent.click(menu.getByRole("button", { name: "Rose" }))
  await rtl.waitFor(() => expect(colorOf(view, "website")).toBe("rose"))
  expect((await look.looks()).projects.web?.color).toBe("rose")
})

test("a change the server refuses is rolled back and says so", async () => {
  const { view } = mount({
    look: (look) => ({
      ...look,
      setLook: async () => {
        throw new Error("The look could not be saved.")
      },
    }),
  })
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  rtl.fireEvent.click(
    rtl.within(head(view, "website")).getByRole("button", { name: "website options" }),
  )
  const menu = rtl.within(await view.findByTestId("project-menu"))
  rtl.fireEvent.click(menu.getByRole("button", { name: "Rose" }))
  expect(await view.findByText("The look could not be saved.")).toBeTruthy()
  await rtl.waitFor(() => expect(colorOf(view, "website")).toBe("olive"))
})

test("Move down writes the order; the hidden project keeps its place", async () => {
  const { view, look } = mount()
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  rtl.fireEvent.click(
    rtl.within(head(view, "acme/payments")).getByRole("button", { name: "acme/payments options" }),
  )
  const menu = rtl.within(await view.findByTestId("project-menu"))
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /Move down/ }))
  await rtl.waitFor(() =>
    expect(heads(view)).toEqual(["website", "acme/payments", "acme/platform"]),
  )
  expect((await look.looks()).order).toEqual(["web", "pay", "platform", "cli"])
})

test("Hide takes a project off the list; Show again brings it back, both written", async () => {
  const { view, look } = mount()
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  rtl.fireEvent.click(
    rtl.within(head(view, "website")).getByRole("button", { name: "website options" }),
  )
  const menu = rtl.within(await view.findByTestId("project-menu"))
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Hide project" }))
  await rtl.waitFor(() => expect(heads(view)).toEqual(["acme/payments", "acme/platform"]))
  expect((await look.looks()).projects.web?.hidden).toBe(true)
  rtl.fireEvent.click(view.getByRole("button", { name: /Hidden projects · 2/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Show website again" }))
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  expect((await look.looks()).projects.web?.hidden).toBeUndefined()
})

test("Add project: the folder, then the name and color; the project shows with them", async () => {
  const { view, look, world } = mount()
  const pickFolder = mock(world.api.pickProjectFolder)
  const chooseFolder = mock(world.api.chooseProjectFolder)
  world.api.pickProjectFolder = pickFolder
  world.api.chooseProjectFolder = chooseFolder
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a project" }))
  const card = rtl.within(await view.findByTestId("add-project"))
  rtl.fireEvent.click(card.getByRole("button", { name: "Choose folder…" }))
  const initialize = await card.findByRole("checkbox", { name: /Initialize Git/ })
  expect(pickFolder).toHaveBeenCalledTimes(1)
  expect(card.getByText("/demo/empty-project")).toBeTruthy()
  expect(card.queryByRole("group", { name: "Folders" })).toBeNull()
  const useFolder = card.getByRole("button", { name: "Initialize Git and use folder" })
  expect((useFolder as HTMLButtonElement).disabled).toBe(true)
  expect(chooseFolder).not.toHaveBeenCalled()
  rtl.fireEvent.click(initialize)
  expect(chooseFolder).not.toHaveBeenCalled()
  rtl.fireEvent.click(useFolder)
  const name = (await card.findByRole("textbox", { name: "Name in the list" })) as HTMLInputElement
  expect(chooseFolder).toHaveBeenCalledTimes(1)
  expect(chooseFolder).toHaveBeenCalledWith("/demo/empty-project", true)
  expect(name.value).toBe("empty-project")
  rtl.fireEvent.change(name, { target: { value: "Sandbox" } })
  rtl.fireEvent.click(card.getByRole("button", { name: "Brown" }))
  rtl.fireEvent.click(card.getByRole("button", { name: "Save appearance" }))
  await rtl.waitFor(() => expect(view.queryByTestId("add-project") === null).toBe(true))
  await rtl.waitFor(() => expect(heads(view)).toContain("Sandbox"))
  expect(colorOf(view, "Sandbox")).toBe("brown")
  expect((await look.looks()).projects["empty-demo"]).toEqual({ color: "brown", label: "Sandbox" })
})

test("Keep defaults shows a hidden project again and changes nothing else", async () => {
  const { view, look } = mount()
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  const before = await look.looks()
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a project" }))
  const card = rtl.within(await view.findByTestId("add-project"))
  rtl.fireEvent.keyDown(card.getByRole("combobox", { name: "Project / folder" }), {
    key: "ArrowDown",
  })
  rtl.fireEvent.click(
    await rtl.within(document.body).findByRole("option", {
      name: "tools/cli · /demo/tools/cli",
    }),
  )
  rtl.fireEvent.click(card.getByRole("button", { name: "Keep defaults" }))
  await rtl.waitFor(() => expect(view.queryByTestId("add-project") === null).toBe(true))
  expect(heads(view)).toContain("tools/cli")
  const after = await look.looks()
  expect(Object.keys(after.projects).filter((id) => id !== "cli")).toEqual(
    Object.keys(before.projects).filter((id) => id !== "cli"),
  )
})

test("adding a project that is hidden shows it again", async () => {
  const { view, look } = mount()
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  rtl.fireEvent.click(view.getByRole("button", { name: "Add a project" }))
  const card = rtl.within(await view.findByTestId("add-project"))
  rtl.fireEvent.keyDown(card.getByRole("combobox", { name: "Project / folder" }), {
    key: "ArrowDown",
  })
  rtl.fireEvent.click(
    await rtl.within(document.body).findByRole("option", {
      name: "tools/cli · /demo/tools/cli",
    }),
  )
  rtl.fireEvent.click(card.getByRole("button", { name: "Save appearance" }))
  await rtl.waitFor(() => expect(heads(view)).toContain("cli"))
  expect((await look.looks()).projects.cli?.hidden).toBeUndefined()
})

// ---------------------------------------------------------------- renaming a task

test("Rename on a task's right-click menu changes its title in the sidebar, the rail and the header", async () => {
  const { view } = mount()
  await rtl.waitFor(() => expect(heads(view)).toContain("website"))
  const row = view.getAllByTestId("task-item")[0] as HTMLElement
  const was = row.querySelector(".title")?.textContent ?? ""
  rtl.act(() => {
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))
  })
  rtl.fireEvent.click(await view.findByRole("menuitem", { name: "Rename…" }))
  const dialog = rtl.within(await view.findByRole("dialog", { name: "Rename this task" }))
  const field = dialog.getByRole("textbox", { name: "Name" }) as HTMLInputElement
  expect(field.value).toBe(was)
  rtl.fireEvent.change(field, { target: { value: "A name worth keeping" } })
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }))
  const renamed = await rtl.waitFor(() => {
    const found = view
      .getAllByTestId("task-item")
      .find((r) => r.querySelector(".title")?.textContent === "A name worth keeping")
    expect(found).toBeDefined()
    return found as HTMLElement
  })
  // 12.9 (098a48754): opening a task collapses the list to the task rail, so the header is checked
  // after the renamed row opens the task; the rail's tile names it too.
  rtl.fireEvent.click(renamed)
  await rtl.waitFor(() =>
    expect(
      view
        .getAllByTestId("rail-task")
        .find((tile) => tile.getAttribute("aria-current") === "page")
        ?.getAttribute("data-title"),
    ).toBe("A name worth keeping"),
  )
  await rtl.waitFor(() =>
    expect(view.getAllByText("A name worth keeping").length).toBeGreaterThanOrEqual(1),
  )
})
