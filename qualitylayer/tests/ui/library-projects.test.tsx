// The Artifacts list's projects in the whole App: one saved order and one set of hidden projects with
// the task list. A move, a drop or Hide in one list shows in the other at once, both ways; a search
// also finds what a hidden project holds.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import type { LastingArtifact } from "../../src/core/artifact/format.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { openLibraryView, pickLibraryView } from "../helpers/library-view.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { resetLibraryState } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  resetLibraryState()
  window.history.replaceState(null, "", "/#/artifacts")
})

const secret: LastingArtifact = {
  name: "release-map",
  title: "Release map",
  purpose: "",
  entry: "index.html",
  folder: ".qualitylayer/artifacts/release-map",
  pages: [
    {
      file: ".qualitylayer/artifacts/release-map/index.html",
      page: "index.html",
      title: "Home",
      thumb: null,
    },
  ],
  thumb: null,
  updated: 1,
  lastChange: null,
  changing: [],
  alsoIn: [],
}

/** The App on the Artifacts page; the demo's hidden project (tools/cli) holds one artifact. */
async function mount() {
  const world = createDemoApi()
  const overview = world.api.artifactsOverview
  const api = {
    ...world.api,
    artifactsOverview: async () => {
      const read = await overview()
      return {
        ...read,
        projects: [
          ...read.projects.filter(({ id }) => id !== "cli"),
          {
            id: "cli",
            name: "tools/cli",
            lasting: [secret],
            also: [],
            personal: [],
            drafts: [],
            recent: [],
          },
        ],
      }
    },
  }
  const view = rtl.render(<App api={api} look={world.look} events={false} />)
  await view.findByTestId("artifacts-page")
  await rtl.waitFor(() => expect(library()).toEqual(["acme/payments", "website", "acme/platform"]))
  return { view, look: world.look }
}

const library = () =>
  rtl.screen.queryAllByTestId("artifacts-group").map((g) => g.getAttribute("aria-label"))
const taskList = () =>
  rtl.screen.queryAllByTestId("project-head").map((h) => h.querySelector(".pj-name")?.textContent)
const both = async (names: string[]) => {
  await rtl.waitFor(() => expect(library()).toEqual(names))
  expect(taskList()).toEqual(names)
}
const section = (name: string) =>
  rtl.screen
    .getAllByTestId("artifacts-group")
    .find((g) => g.getAttribute("aria-label") === name) as HTMLElement
const head = (name: string) => rtl.within(section(name)).getByTestId("library-project-head")
const keysOf = (name: string) => section(name).querySelector("[data-proj]") as HTMLElement

async function choose(name: string, choice: RegExp) {
  rtl.fireEvent.click(rtl.within(section(name)).getByRole("button", { name: `${name} options` }))
  const menu = rtl.within(await rtl.screen.findByTestId("project-menu"))
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: choice }))
}

test("⌥↓ and ⌥↑ move a project in both lists, save the order and keep the focus", async () => {
  const { look } = await mount()
  keysOf("acme/payments").focus()
  rtl.fireEvent.keyDown(keysOf("acme/payments"), { key: "ArrowDown", altKey: true })
  await both(["website", "acme/payments", "acme/platform"])
  expect((await look.looks()).order).toEqual(["web", "pay", "platform", "cli"])
  expect(document.activeElement).toBe(keysOf("acme/payments"))
  rtl.fireEvent.keyDown(keysOf("acme/payments"), { key: "ArrowUp", altKey: true })
  await both(["acme/payments", "website", "acme/platform"])
})

test("a project without artifacts moves by key too, from its menu button", async () => {
  await mount()
  keysOf("acme/platform").focus()
  expect(document.activeElement?.getAttribute("aria-label")).toBe("acme/platform options")
  rtl.fireEvent.keyDown(keysOf("acme/platform"), { key: "ArrowUp", altKey: true })
  await both(["acme/payments", "acme/platform", "website"])
  expect(document.activeElement).toBe(keysOf("acme/platform"))
})

test("← folds and → unfolds the focused project", async () => {
  await mount()
  rtl.fireEvent.keyDown(keysOf("website"), { key: "ArrowLeft" })
  expect(keysOf("website").getAttribute("aria-expanded")).toBe("false")
  rtl.fireEvent.keyDown(keysOf("website"), { key: "ArrowRight" })
  expect(keysOf("website").getAttribute("aria-expanded")).toBe("true")
})

test("a head dragged onto another project reorders both lists, with a line where it lands", async () => {
  await mount()
  const dataTransfer = { effectAllowed: "", types: ["text/plain"], setData: () => {} }
  expect(head("acme/payments").getAttribute("draggable")).toBe("true")
  rtl.fireEvent.dragStart(head("acme/payments"), { dataTransfer })
  rtl.fireEvent.dragOver(section("acme/platform"), { dataTransfer })
  expect(section("acme/payments").className).toContain("dragging")
  expect(section("acme/platform").className).toContain("drop-after")
  rtl.fireEvent.drop(section("acme/platform"), { dataTransfer })
  await both(["website", "acme/platform", "acme/payments"])
  expect(section("acme/platform").className).not.toContain("drop-")
})

test("the menu moves and hides; Hidden projects in either list brings the project back", async () => {
  const { view, look } = await mount()
  await choose("acme/payments", /^Move down/)
  await both(["website", "acme/payments", "acme/platform"])
  await choose("acme/payments", /^Hide project$/)
  await both(["website", "acme/platform"])
  expect((await look.looks()).projects.pay?.hidden).toBe(true)
  const page = rtl.within(view.getByTestId("artifacts-page"))
  rtl.fireEvent.click(page.getByRole("button", { name: "Hidden projects · 2" }))
  rtl.fireEvent.click(page.getByRole("button", { name: "Show acme/payments again" }))
  // Back where it stood.
  await both(["website", "acme/payments", "acme/platform"])
})

test("what the task list moves or hides, the Artifacts list follows, also when it showed only that project", async () => {
  const { view } = await mount()
  const inTaskList = async (name: string, choice: RegExp) => {
    const list = rtl.within(view.getByTestId("project-list"))
    rtl.fireEvent.click(list.getByRole("button", { name: `${name} options` }))
    const menu = rtl.within(await view.findByTestId("project-menu"))
    rtl.fireEvent.click(menu.getByRole("menuitem", { name: choice }))
  }
  await inTaskList("website", /^Move up/)
  await both(["website", "acme/payments", "acme/platform"])
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "Project" }), { key: "ArrowDown" })
  const option = await rtl.within(document.body).findByRole("option", { name: "website" })
  rtl.fireEvent.pointerDown(option)
  rtl.fireEvent.click(option)
  await rtl.waitFor(() => expect(library()).toEqual(["website"]))
  await inTaskList("website", /^Hide project$/)
  await both(["acme/payments", "acme/platform"])
})

test("sorting orders the artifacts inside a project and leaves the projects where they are", async () => {
  await mount()
  const titles = () =>
    [...section("website").querySelectorAll(".lib-title")].map((t) => t.textContent)
  const before = titles()
  await pickLibraryView(rtl, "Name A–Z")
  expect(titles()).toEqual([...before].sort((a, b) => String(a).localeCompare(String(b))))
  expect(library()).toEqual(["acme/payments", "website", "acme/platform"])
})

test("a search finds a hidden project's artifact, marks the project and offers to show it again", async () => {
  const { view } = await mount()
  expect(view.queryByText("Release map")).toBeNull()
  rtl.fireEvent.change(view.getByRole("searchbox", { name: "Find an artifact" }), {
    target: { value: "release map" },
  })
  expect(library()).toEqual(["tools/cli"])
  expect(view.getByRole("status", { name: "1 artifact matching your search" })).toBeTruthy()
  expect(head("tools/cli").textContent).toContain("Hidden")
  expect(head("tools/cli").getAttribute("draggable")).toBeNull()
  await choose("tools/cli", /^Show again$/)
  await rtl.waitFor(() => expect(taskList()).toContain("tools/cli"))
  expect(head("tools/cli").textContent).not.toContain("Hidden")
})

test("the focus goes to View when the row it came back to is gone in the fresh read", async () => {
  const { ArtifactsPage } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")
  const world = createDemoApi()
  const [projects, tasks, first] = await Promise.all([
    world.api.projects(),
    world.api.tasks(),
    world.api.artifactsOverview(),
  ])
  const page = (data: typeof first) => (
    <ArtifactsPage
      api={world.api}
      overview={{ data, error: null, loading: false, reload: () => {} }}
      projects={projects}
      tasks={tasks}
      looks={{ order: [], projects: {} }}
      go={() => {}}
    />
  )
  const row = () => document.querySelector<HTMLElement>('.lib-title[data-lib="web:website"]')
  const opened = rtl.render(page(first))
  rtl.fireEvent.click(row() as HTMLElement)
  opened.unmount()
  const back = rtl.render(page(first))
  expect(document.activeElement).toBe(row())
  back.rerender(
    page({
      ...first,
      projects: first.projects.map((project) => ({
        ...project,
        lasting: project.lasting.filter(({ name }) => name !== "website"),
      })),
    }),
  )
  expect(row()).toBeNull()
  expect(document.activeElement).toBe(back.getByRole("button", { name: "View" }))
})

test("the archive names nothing deleted when there is nothing", async () => {
  await mount()
  expect((await openLibraryView(rtl)).textContent).not.toContain("Recently deleted")
})
