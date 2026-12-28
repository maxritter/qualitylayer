// The Artifacts place in the whole App, on the demo's world: it stands after Home and Team in the
// sidebar and is the Library: every project's reusable artifacts in the sidebar's order, one compact row
// each, narrowed by search and the project filter, with the search kept when an artifact is opened and
// closed. A row says which task changes it and opens that draft; a listed row opens its owner's
// artifact. It opens an artifact with its Activity and Changes, makes an artifact from New artifact, starts a
// task on an artifact, and Home has no artifacts rail. Task drafts stay in their task's Files.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import type { ArtifactsOverview } from "../../src/core/artifact/format.ts"
import type { LibraryRow } from "../../src/ui/artifacts/model.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chosenLibraryView, openLibraryView, pickLibraryView } from "../helpers/library-view.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { createDemoArtifactFeedback } = await import("../../src/ui/demo/artifact-feedback.ts")
const { demoArtifactSource } = await import("../../src/ui/demo/artifact-source.ts")
const { resetLibraryState } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")
const { ArtifactCard } = await import("../../src/ui/artifacts/ArtifactCard.tsx")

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

function mount(patch: Partial<ReturnType<typeof createDemoApi>["api"]> = {}) {
  const world = createDemoApi()
  const view = rtl.render(
    <App
      api={{ ...world.api, ...patch }}
      look={world.look}
      runAdapter={{
        ...world.runs,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
      events={false}
    />,
  )
  return { view, world }
}
type View = ReturnType<typeof mount>["view"]

const groupNames = (view: View) =>
  view.getAllByTestId("artifacts-group").map((g) => g.getAttribute("aria-label"))
const group = (view: View, name: string) =>
  rtl.within(
    view
      .getAllByTestId("artifacts-group")
      .find((g) => g.getAttribute("aria-label") === name) as HTMLElement,
  )
/** A row's title button, by its owner-qualified key (`web:app-model`, or `web:workflow@pay` listed). */
const title = (key: string) =>
  document.querySelector(`.lib-title[data-lib="${key}"]`) as HTMLButtonElement | null
const rowOf = (key: string) => title(key)?.closest("li") as HTMLElement
const keysIn = (view: View, name: string) =>
  [
    ...(view
      .getAllByTestId("artifacts-group")
      .find((g) => g.getAttribute("aria-label") === name)
      ?.querySelectorAll(".lib-title[data-lib]") ?? []),
  ].map((b) => b.getAttribute("data-lib"))

describe("the place", () => {
  test("is in the sidebar after Home and opens #/artifacts", async () => {
    window.history.replaceState(null, "", "/#/")
    const { view } = mount()
    const place = await view.findByTestId("artifacts-place")
    const home = view.getByRole("button", { name: /^Home/ })
    expect(home.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(place.textContent).toContain("Artifacts")
    rtl.fireEvent.click(place)
    await view.findByTestId("artifacts-page")
    expect(window.location.hash).toBe("#/artifacts")
    expect(place.getAttribute("aria-current")).toBe("page")
  })

  test("groups follow the sidebar's order with the project tiles; hidden projects stay out", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() =>
      expect(groupNames(view)).toEqual(["acme/payments", "website", "acme/platform"]),
    )
    const web = view.getAllByTestId("artifacts-group")[1] as HTMLElement
    expect(web.querySelector("[data-color]")?.getAttribute("data-color")).toBe("olive")
    // Three Library artifacts and one only on this computer; drafts are not listed here.
    // A count is a mark and a number; its sentence is the tooltip and the accessible name.
    expect(web.querySelector(".lib-pc")?.textContent).toBe("4")
    expect(web.querySelector(".lib-pc")?.getAttribute("aria-label")).toBe("4 artifacts")
    expect(
      keysIn(view, "website")
        .filter((k) => !k?.includes(".html"))
        .sort(),
    ).toEqual(["web:app-model", "web:website", "web:workflow"])
    expect(view.queryAllByTestId("draft-row")).toHaveLength(0)
    expect(view.queryByText("tools/cli")).toBeNull()
  })

  test("a lasting artifact's card says what changes it; Claude Design shows only when linked", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    // App Model is changed by two open tasks on the same page: the row says so, in amber.
    const model = rowOf("web:app-model")
    const chip = model.querySelector(".lib-chg") as HTMLElement
    expect(chip.textContent).toContain("2 tasks change settings.html")
    expect(chip.getAttribute("data-tone")).toBe("you")
    // One chip for the one fact: the branch mark, in amber only because it waits on the person.
    expect(chip.querySelector("svg")).not.toBeNull()
    expect(chip.querySelector("[data-testid=task-mark]")).toBeNull()
    // Nobody is changing Website: no chip.
    expect(rowOf("web:website").querySelector(".lib-chg")).toBeNull()
    // Payments lists the website's Workflow under its own: it says where it lives and opens there.
    const listed = rowOf("web:workflow@pay")
    expect(listed.textContent).toContain("from")
    expect(listed.textContent).toContain("website")
    rtl.fireEvent.click(title("web:workflow@pay") as HTMLElement)
    await rtl.waitFor(() =>
      expect(window.location.hash).toBe(
        `#/artifact/web/${encodeURIComponent(".qualitylayer/artifacts/workflow/index.html")}`,
      ),
    )
  })

  test("a row links to the task changing it, on that task's draft; drafts themselves stay in Files", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(title("web:app-model")).not.toBeNull())
    expect(view.queryAllByTestId("draft-row")).toHaveLength(0)
    expect(view.container.textContent).not.toContain("not part of a lasting artifact yet")
    rtl.fireEvent.click(rowOf("web:app-model").querySelector(".lib-chg") as HTMLElement)
    await rtl.waitFor(() => expect(window.location.hash).toMatch(/^#\/task\/[^/]+\/artifacts/))
  })

  test("artifacts only on this computer are listed as only on this computer", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    const personal = view
      .getAllByTestId("library-row")
      .find((r) => r.textContent?.includes("Old sketch")) as HTMLElement
    expect(personal.textContent).toContain("only on this computer")
    // Its guarded management stays on its own page: no Library actions on the row.
    expect(personal.querySelector('[data-testid="library-row-actions"]')).toBeNull()
  })

  test("a project with nothing says so, and New artifact starts there", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("acme/platform"))
    const empty = group(view, "acme/platform")
    expect(empty.getByText("no artifacts yet")).toBeTruthy()
    rtl.fireEvent.click(empty.getByRole("button", { name: "New artifact in acme/platform" }))
    const dialog = rtl.within(await view.findByTestId("new-artifact"))
    // The picker names the project and its folder (a separate part of the name since the picker's rework).
    const picked = dialog.getByRole("combobox", { name: "Project" }).textContent ?? ""
    expect(picked).toContain("acme/platform")
    expect(picked).toContain("/demo/acme/platform")
  })
})

describe("Library, Archived, search and the way back", () => {
  test("search counts an artifact identity once while preserving both project listings", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(title("web:workflow@pay")).not.toBeNull())
    rtl.fireEvent.change(view.getByRole("searchbox", { name: "Find an artifact" }), {
      target: { value: "Workflow" },
    })
    expect(title("web:workflow")).not.toBeNull()
    expect(title("web:workflow@pay")).not.toBeNull()
    expect(view.container.querySelector(".lib-head [role=status]")?.textContent).toBe("1")
    expect(
      view.container.querySelector(".lib-head [role=status]")?.getAttribute("aria-label"),
    ).toBe("1 artifact matching your search")
    expect(view.getAllByTestId("library-row")).toHaveLength(2)
  })
  test("the two views retain search by names, pages and projects and project filtering", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    expect(view.queryByRole("button", { name: /^Archived/ })).toBeNull()
    const field = view.getByLabelText("Find an artifact") as HTMLInputElement
    rtl.fireEvent.change(field, { target: { value: "checkout" } })
    expect(groupNames(view)).toEqual(["acme/payments"])
    expect(keysIn(view, "acme/payments")).toEqual(["pay:checkout"])
    // A project's name finds its artifacts.
    rtl.fireEvent.change(field, { target: { value: "acme/payments" } })
    expect(groupNames(view)).toEqual(["acme/payments"])
    // Escape clears the search.
    rtl.fireEvent.keyDown(field, { key: "Escape" })
    expect(field.value).toBe("")
    rtl.fireEvent.change(field, { target: { value: "zzz" } })
    const nothing = view.getByTestId("artifacts-nothing")
    expect(nothing.textContent).toContain("No artifact matches “zzz”")
    rtl.fireEvent.click(rtl.within(nothing).getByRole("button", { name: "Clear search" }))
    expect(groupNames(view)).toHaveLength(3)
    await pickOption(view, "Project", "website")
    await rtl.waitFor(() => expect(groupNames(view)).toEqual(["website"]))
    // Archived: nothing is archived in the demo, and it says so in one line.
    await pickOption(view, "Project", "All projects")
    await rtl.waitFor(() => expect(groupNames(view)).toHaveLength(3))
    await pickLibraryView(rtl, "Show archived")
    expect(view.getByTestId("artifacts-nothing").textContent).toBe("Nothing archived")
    // The mark in the header says the archive is open; one click leads back, the focus on View.
    rtl.fireEvent.click(view.getByRole("button", { name: "Archived, back to the active ones" }))
    expect(groupNames(view)).toHaveLength(3)
    expect(document.activeElement).toBe(view.getByRole("button", { name: "View" }))
  })

  test("opening an artifact and coming back keeps the search and gives focus back to the row", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    rtl.fireEvent.change(view.getByLabelText("Find an artifact"), { target: { value: "model" } })
    rtl.fireEvent.click(title("web:app-model") as HTMLElement)
    await view.findByTestId("artifact-header")
    rtl.fireEvent.click(view.getByRole("button", { name: "Back to Artifacts" }))
    await view.findByTestId("artifacts-page")
    expect((view.getByLabelText("Find an artifact") as HTMLInputElement).value).toBe("model")
    await rtl.waitFor(() => expect(document.activeElement).toBe(title("web:app-model")))
  })
})

describe("a lasting artifact open", () => {
  const open = async () => {
    const mounted = mount()
    await mounted.view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(title("web:app-model")).not.toBeNull())
    rtl.fireEvent.click(title("web:app-model") as HTMLElement)
    await mounted.view.findByTestId("artifact-header")
    return mounted
  }
  // The sidebar (Conversation and Files) opens from the header's button when it is closed.
  const openFiles = async () => {
    const mounted = await open()
    // The bar comes with the artifact: until then there is nothing to press.
    const panel = await mounted.view.findByTestId("sidebar-button")
    if (/Show the agent and files/.test(panel.getAttribute("aria-label") ?? ""))
      rtl.fireEvent.click(panel)
    await rtl.waitFor(() =>
      expect(mounted.view.getByTestId("artifact-side").hasAttribute("inert")).toBe(false),
    )
    const files = mounted.view.queryByRole("tab", { name: "Files" })
    if (files) rtl.fireEvent.click(files)
    return mounted
  }

  test("the project, the way back and the page picker with a dot on the pages being changed", async () => {
    const { view } = await open()
    expect(window.location.hash).toBe(
      `#/artifact/web/${encodeURIComponent(".qualitylayer/artifacts/app-model/index.html")}`,
    )
    const bar = rtl.within(view.getByTestId("artifact-header"))
    expect(bar.getByRole("button", { name: "Back to Artifacts" })).toBeTruthy()
    expect(bar.getByText("website")).toBeTruthy()
    expect(view.getByTestId("artifact-name").textContent).toBe("App Model")
    const picker = view.getByTestId("artifact-page-picker")
    expect(picker.getAttribute("aria-label")).toBe("Page: Home, 1 of 3")
    rtl.fireEvent.click(picker)
    const rows = await view.findAllByRole("menuitemradio")
    expect(
      rows.map((t) => t.textContent?.replace(/(Your move|Working|Quiet|Stopped)$/, "")),
    ).toEqual(["Home", "Settings", "Verify"])
    expect(rows.map((t) => t.getAttribute("aria-checked"))).toEqual(["true", "false", "false"])
    // Settings is changed by both open tasks, Home by one; Verify by none.
    const marked = rows.map((t) => t.querySelector("[data-testid=task-mark]") !== null)
    expect(marked).toEqual([true, true, false])
    // Picking a page switches to it and closes the menu.
    rtl.fireEvent.click(rows[1] as HTMLElement)
    await rtl.waitFor(() =>
      expect(view.getByTestId("artifact-page-picker").getAttribute("aria-label")).toBe(
        "Page: Settings, 2 of 3",
      ),
    )
    expect(view.queryAllByRole("menuitemradio")).toHaveLength(0)
  })

  test("Activity names the open tasks changing it and every change, named after its task", async () => {
    const { view } = await openFiles()
    const being = await view.findByTestId("being-changed")
    const tasks = rtl.within(being).getAllByTestId("changing-task")
    expect(tasks).toHaveLength(2)
    expect(being.textContent).toContain("2 tasks")
    expect(tasks[0]?.textContent).toContain("Settings")
    const changes = await view.findByTestId("artifact-changes")
    await rtl.waitFor(() =>
      expect(rtl.within(changes).getAllByTestId("artifact-change")).toHaveLength(3),
    )
    const text = changes.textContent ?? ""
    expect(text).toContain("Rate-limit the export API")
    expect(text).toContain("Legacy CSV importer")
    expect(text).toContain("Keep the App Model as a lasting artifact")
  })

  test("Files holds Details and history with the purpose and where the files are", async () => {
    const { view } = await openFiles()
    rtl.fireEvent.click(view.getByText("Details and history"))
    const details = rtl
      .within(view.getByText("Details and history").closest("details") as HTMLElement)
      .getByTestId("artifact-details")
    expect(details.textContent).toContain("Every screen of the App")
    expect(details.textContent).toContain(".qualitylayer/artifacts/app-model")
  })

  test("a task that is changing it opens from the Files tab, on its draft", async () => {
    const { view } = await openFiles()
    const task = (await view.findAllByTestId("changing-task"))[0] as HTMLElement
    // The row names its draft in a link of its own; the row itself is not a button.
    expect(task.tagName).not.toBe("BUTTON")
    rtl.fireEvent.click(rtl.within(task).getByRole("button", { name: "Open draft sso-settings" }))
    await rtl.waitFor(() => expect(window.location.hash).toContain("#/task/"))
    expect(window.location.hash).toContain("sso-settings")
  })

  test("every changing task names the draft it opens, in its own row", async () => {
    const { view } = await openFiles()
    const tasks = await view.findAllByTestId("changing-task")
    expect(
      tasks.map((t) =>
        rtl
          .within(t)
          .getAllByRole("button")
          .map((b) => b.textContent),
      ),
    ).toEqual([["Open draft"], ["Open draft"]])
  })

  test("one shared header keeps the viewer controls without a second New task entry", async () => {
    const { view } = await open()
    const header = view.getByTestId("artifact-header")
    expect(header.getAttribute("role")).toBe("toolbar")
    expect(view.getAllByRole("toolbar", { name: "Artifact" })).toHaveLength(1)
    const tools = rtl.within(header)
    await rtl.waitFor(() => expect(tools.getByTestId("artifact-zoom").textContent).toBe("Fit"))
    expect(tools.getByRole("button", { name: "Light page. Switch to dark" })).toBeTruthy()
    expect(tools.queryByRole("button", { name: "View" })).toBeNull()
    expect(tools.queryByRole("button", { name: "Full screen" })).toBeNull()
    expect(tools.getByRole("button", { name: "More: this artifact" })).toBeTruthy()
    expect(tools.getByRole("button", { name: "Back to Artifacts" })).toBeTruthy()
    expect(tools.getByTestId("project-tile")).toBeTruthy()
    expect(view.queryByTestId("new-task-on-artifact")).toBeNull()
    expect(view.getAllByRole("button", { name: "More: this artifact" })).toHaveLength(1)
  })
})

describe("New artifact", () => {
  test("the real App discovers installed agents on the library before native artifact creation", async () => {
    const world = createDemoApi()
    const discover = mock(world.api.subagents)
    const start = mock(world.runs.start)
    const feedback = createDemoArtifactFeedback({
      localSource: (address) => demoArtifactSource(world.api, address),
    })
    const view = rtl.render(
      <App
        api={{ ...world.api, subagents: discover }}
        look={world.look}
        artifactFeedbackApi={feedback}
        runAdapter={{
          ...world.runs,
          start,
          support: () => ({ supported: true, canStart: true, canConfigure: true }),
        }}
        events={false}
      />,
    )
    await view.findByTestId("artifacts-page")
    rtl.fireEvent.click(view.getByRole("button", { name: "New artifact" }))
    const dialog = rtl.within(await view.findByTestId("new-artifact"))
    await rtl.waitFor(() => expect(discover).toHaveBeenCalledTimes(1))
    expect(dialog.getByRole("combobox", { name: "New artifact: model" })).toBeTruthy()
    rtl.fireEvent.change(dialog.getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Native discovery" },
    })
    rtl.fireEvent.change(dialog.getByRole("textbox", { name: "Describe it" }), {
      target: { value: "Draw the billing flow" },
    })
    rtl.fireEvent.keyDown(dialog.getByRole("combobox", { name: "Project" }), { key: "ArrowDown" })
    rtl.fireEvent.click(
      await rtl.within(document.body).findByRole("option", { name: /^website ·/ }),
    )
    rtl.fireEvent.click(dialog.getByRole("button", { name: "Create and start" }))
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      purpose: {
        kind: "artifact",
        id: "web",
        file: ".qualitylayer/artifacts/native-discovery/index.html",
        request: "Draw the billing flow",
      },
    })
    await view.findByTestId("artifact-header")
  })

  test("the first artifact remains reachable when no project is registered", async () => {
    const { view } = mount({
      projects: async () => [],
      artifactsOverview: async () => ({ projects: [] }),
    })
    await view.findByTestId("artifacts-page")
    expect((view.getByRole("button", { name: "New artifact" }) as HTMLButtonElement).disabled).toBe(
      false,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "New artifact" }))
    const dialog = rtl.within(await view.findByTestId("new-artifact"))
    expect(dialog.getByRole("button", { name: "Choose folder…" })).toBeTruthy()
    expect(
      (dialog.getByRole("button", { name: "Create blank" }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })
  test("asks for the project and a name, makes the artifact and opens it", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    rtl.fireEvent.click(view.getByRole("button", { name: "New artifact" }))
    const dialog = rtl.within(await view.findByTestId("new-artifact"))
    rtl.fireEvent.keyDown(dialog.getByRole("combobox", { name: "Project" }), {
      key: "ArrowDown",
    })
    rtl.fireEvent.click(
      await rtl.within(document.body).findByRole("option", { name: /acme\/platform ·/ }),
    )
    const name = dialog.getByRole("textbox", { name: /^Name/ })
    rtl.fireEvent.change(name, { target: { value: "Billing flow" } })
    expect(dialog.getByText(".qualitylayer/artifacts/billing-flow/")).toBeTruthy()
    rtl.fireEvent.click(dialog.getByRole("button", { name: "Create blank" }))
    await rtl.waitFor(() =>
      expect(window.location.hash).toBe(
        `#/artifact/platform/${encodeURIComponent(".qualitylayer/artifacts/billing-flow/index.html")}`,
      ),
    )
    await view.findByTestId("artifact-header")
    await rtl.waitFor(() =>
      expect(view.getByTestId("artifact-name").textContent).toBe("Billing flow"),
    )
  })

  test("an existing name is refused in the dialog", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    rtl.fireEvent.click(view.getByRole("button", { name: "New artifact" }))
    const dialog = rtl.within(await view.findByTestId("new-artifact"))
    rtl.fireEvent.keyDown(dialog.getByRole("combobox", { name: "Project" }), {
      key: "ArrowDown",
    })
    rtl.fireEvent.click(await rtl.within(document.body).findByRole("option", { name: /website ·/ }))
    rtl.fireEvent.change(dialog.getByRole("textbox", { name: /^Name/ }), {
      target: { value: "Workflow" },
    })
    rtl.fireEvent.click(dialog.getByRole("button", { name: "Create blank" }))
    expect((await dialog.findByRole("alert")).textContent).toContain("already exists")
    expect(window.location.hash).toBe("#/artifacts")
  })
})

// ---------------------------------------------------------------- gallery and the remembered view

/** The demo's world, with a hook to reshape what the overview answers. */
function mountWith(
  options: { reshape?: (overview: ArtifactsOverview) => ArtifactsOverview } = {},
  patch: Partial<ReturnType<typeof createDemoApi>["api"]> = {},
) {
  const base = createDemoApi()
  return mount({
    artifactsOverview: async () => {
      const overview = await base.api.artifactsOverview()
      return options.reshape ? options.reshape(overview) : overview
    },
    ...patch,
  })
}
/** Open a kit picker by its name and choose one option, as a keyboard user does. */
const pickOption = async (
  scope: { getByRole: View["getByRole"] },
  name: string,
  option: string,
) => {
  rtl.fireEvent.keyDown(scope.getByRole("combobox", { name }), { key: "ArrowDown" })
  await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, await rtl.within(document.body).findByRole("option", { name: option }))
}
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-testid="library-card"]')]
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid="library-row"]')]

describe("the gallery layout", () => {
  test("the Gallery switch draws a card per row, List keeps today's rows", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    expect(await chosenLibraryView(rtl)).toContain("List")
    const listed = rows().length
    expect(listed).toBeGreaterThan(3)
    expect(cards()).toHaveLength(0)

    await pickLibraryView(rtl, "Gallery")
    expect(await chosenLibraryView(rtl)).toContain("Gallery")
    expect(rows()).toHaveLength(0)
    expect(cards()).toHaveLength(listed)

    await pickLibraryView(rtl, "List")
    expect(cards()).toHaveLength(0)
    expect(rows()).toHaveLength(listed)
    expect(document.querySelector(".lib-preview")).toBeNull()
  })

  test("a card shows the page picture, the title and the last change; its group names the project", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    await pickLibraryView(rtl, "Gallery")
    const card = title("web:app-model")?.closest("li") as HTMLElement
    expect(card.getAttribute("data-testid")).toBe("library-card")
    const picture = card.querySelector("img") as HTMLImageElement
    expect(picture.getAttribute("src")).toStartWith("data:image/")
    expect(card.querySelector(".ds-th.ph")).toBeNull()
    expect(card.querySelector(".lib-title")?.textContent).toBe("App Model")
    // The group header says "website"; the card names a project only where no header does.
    expect(card.textContent).not.toContain("website")
    expect(card.closest("section")?.getAttribute("aria-label")).toBe("website")
    expect(card.textContent).toMatch(/Edited .+ ago/)
  })

  test("a card without a picture shows the placeholder, and a picture that fails to load does too", async () => {
    const { view } = mountWith({
      reshape: (overview) => ({
        ...overview,
        projects: overview.projects.map((p) => ({
          ...p,
          lasting: p.lasting.map((l) =>
            "broken" in l || l.name !== "website"
              ? l
              : { ...l, thumb: null, pages: l.pages.map((pg) => ({ ...pg, thumb: null })) },
          ),
        })),
      }),
    })
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    await pickLibraryView(rtl, "Gallery")
    const bare = title("web:website")?.closest("li") as HTMLElement
    expect(bare.querySelector("img")).toBeNull()
    expect(bare.querySelector(".ds-th.ph")).not.toBeNull()
    expect(bare.querySelector(".lib-title")?.textContent).toBe("Website")
    // The App Model card has one; its failing makes it a placeholder.
    const model = title("web:app-model")?.closest("li") as HTMLElement
    const img = model.querySelector("img") as HTMLImageElement
    rtl.fireEvent.error(img)
    expect(model.querySelector("img")).toBeNull()
    expect(model.querySelector(".ds-th.ph")).not.toBeNull()
  })

  test("a long title keeps its words for a tooltip and wraps instead of pushing the card wide", async () => {
    const long = "Quarterly planning workbook for the payments and platform reliability programme"
    const { view } = mountWith({
      reshape: (overview) => ({
        ...overview,
        projects: overview.projects.map((p) => ({
          ...p,
          lasting: p.lasting.map((l) =>
            "broken" in l || l.name !== "website" ? l : { ...l, title: long },
          ),
        })),
      }),
    })
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    await pickLibraryView(rtl, "Gallery")
    const heading = title("web:website") as HTMLElement
    expect(heading.textContent).toBe(long)
    expect(heading.getAttribute("title")).toBe(long)
  })

  test("favorites, archive and the row menu work on a card", async () => {
    const manage = mock(async (_project: string, _name: string, _change: unknown) => ({
      name: "website",
      revision: "b".repeat(64),
    }))
    const { view } = mountWith({}, { manageLibraryArtifact: manage as never })
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    await pickLibraryView(rtl, "Gallery")
    const card = title("web:website")?.closest("li") as HTMLElement
    // Favorites: the star on the card adds a second card under Favorites, the same artifact.
    rtl.fireEvent.click(rtl.within(card).getByRole("button", { name: "Add Website to favorites" }))
    // Favorites appears with the first star; there is no empty Favorites block before it.
    const favorites = await view.findByRole("region", { name: "Favorites" })
    await rtl.waitFor(() =>
      expect(favorites.querySelectorAll('[data-testid="library-card"]')).toHaveLength(1),
    )
    expect(favorites.textContent).toContain("Website")
    // The row menu on the card: Archive sends the same guarded change a row sends.
    rtl.fireEvent.click(rtl.within(card).getByTestId("library-row-actions"))
    const menu = await rtl.waitFor(() => {
      const found = document.querySelector('[role="menu"]')
      if (!(found instanceof HTMLElement)) throw new Error("the menu is not open")
      return found
    })
    const archive = [...menu.querySelectorAll('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("Archive"),
    ) as HTMLElement
    rtl.fireEvent.click(archive)
    await rtl.waitFor(() => expect(manage).toHaveBeenCalled())
    expect(manage.mock.calls[0]?.slice(0, 2)).toEqual(["web", "website"])
    expect(manage.mock.calls[0]?.[2]).toMatchObject({ action: "archive" })
  })

  test("a new picture key replaces a card's picture without a reload", () => {
    const row = (thumb: string | null): LibraryRow => ({
      kind: "personal",
      key: "web:docs/artifacts/sketch.html",
      owner: "web",
      artifact: {
        file: "docs/artifacts/sketch.html",
        name: "sketch",
        scope: "project",
        title: "Sketch",
        purpose: "",
        changed: null,
        updated: Date.now(),
        sections: [],
        thumb,
      } as unknown as Extract<LibraryRow, { kind: "personal" }>["artifact"],
    })
    const props = {
      api: {} as never,
      choices: [],
      now: Date.now(),
      reload: () => undefined,
      go: () => undefined,
      open: () => undefined,
      onRenamed: () => undefined,
      location: "web",
      projectLabel: "website",
      archivedView: false,
      kept: false,
    }
    const view = rtl.render(<ArtifactCard {...props} row={row("k1")} />)
    const img = () => view.container.querySelector("img") as HTMLImageElement
    expect(img().getAttribute("src")).toEndWith("/thumb?k=k1")
    view.rerender(<ArtifactCard {...props} row={row("k2")} />)
    expect(img().getAttribute("src")).toEndWith("/thumb?k=k2")
    view.rerender(<ArtifactCard {...props} row={row(null)} />)
    expect(view.container.querySelector("img")).toBeNull()
    expect(view.container.querySelector(".ds-th.ph")).not.toBeNull()
  })

  test("the layout comes back after a reload", async () => {
    const first = mount()
    await first.view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(first.view)).toContain("website"))
    await pickLibraryView(rtl, "Gallery")
    expect(JSON.parse(localStorage.getItem("qualitylayer-artifacts-view-v1") ?? "{}")).toEqual({
      layout: "gallery",
    })
    // A reload: the page's own memory is gone, the browser's storage stays.
    rtl.cleanup()
    document.body.innerHTML = ""
    resetLibraryState()
    const second = mount()
    await second.view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(second.view)).toContain("website"))
    expect(await chosenLibraryView(rtl)).toContain("Gallery")
    expect(cards().length).toBeGreaterThan(3)
  })
})

describe("local-first: one person's artifacts", () => {
  test("one header count, two views, and no team wording anywhere on the page", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    expect(view.queryByRole("radiogroup", { name: "Whose artifacts" })).toBeNull()
    expect(view.queryByRole("button", { name: /^(Unfold|Fold) all$/ })).toBeNull()
    expect(view.container.querySelectorAll(".lib-head [role=status]")).toHaveLength(1)
    // One row: the title, the search and the View menu, no second row of tabs.
    expect(view.container.querySelectorAll(".lib-head .pg-row")).toHaveLength(1)
    expect(groupNames(view)).not.toContain("Shared with you")
    expect(view.container.textContent).not.toMatch(/Shared with|Yours|teammate/)
    // The count is the number of different artifacts (a listed copy counts once).
    const keys = new Set(
      [...document.querySelectorAll(".lib-title[data-lib]")].map((b) => b.getAttribute("data-lib")),
    )
    const count = Number(view.container.querySelector(".lib-head [role=status]")?.textContent)
    expect([...keys].filter((k) => !String(k).includes("@")).length).toBe(count)
  })

  test("a view stored by an older version with the removed filter opens Active, keeping its layout", async () => {
    for (const filter of ["shared", "yours"]) {
      localStorage.setItem(
        "qualitylayer-artifacts-view-v1",
        JSON.stringify({ layout: "gallery", filter }),
      )
      resetLibraryState()
      const { view } = mount()
      await view.findByTestId("artifacts-page")
      await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
      expect(view.queryByRole("button", { name: /^Archived/ })).toBeNull()
      expect(await chosenLibraryView(rtl)).toContain("Gallery")
      expect(groupNames(view)).toHaveLength(3)
      expect(cards().length).toBeGreaterThan(3)
      rtl.cleanup()
      document.body.innerHTML = ""
    }
  })

  test("an own artifact's menu keeps local management and offers no sharing", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    const row = rowOf("web:website")
    rtl.fireEvent.click(rtl.within(row).getByTestId("library-row-actions"))
    const menu = await rtl.waitFor(() => {
      const found = document.querySelector('[role="menu"]')
      if (!(found instanceof HTMLElement)) throw new Error("the menu is not open")
      return found
    })
    // The Team workspace is gone, so the menu offers no sharing.
    expect(menu.textContent).toContain("Rename…")
    expect(menu.textContent).not.toContain("Sharing and access…")
  })
})

test("the header names the project, the View menu the sort in use, and changing them keeps the search", async () => {
  const { view } = mountWith()
  await view.findByTestId("artifacts-page")
  await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
  const field = view.getByRole("searchbox", { name: "Find an artifact" })
  rtl.fireEvent.change(field, { target: { value: "model" } })
  await pickOption(view, "Project", "website")
  await pickLibraryView(rtl, "Name A–Z")
  expect(view.getByRole("combobox", { name: "Project" }).textContent).toContain("website")
  expect(await chosenLibraryView(rtl)).toEqual(["Name A–Z", "List"])
  expect(field).toHaveProperty("value", "model")
})

test("a Library without artifacts says how to start, with nothing to find or filter, and View stays", async () => {
  const { view } = mountWith({
    reshape: (overview) => ({
      ...overview,
      projects: overview.projects.map((project) => ({ ...project, lasting: [], personal: [] })),
    }),
  })
  await view.findByText("No artifacts yet")
  expect(view.queryByRole("searchbox", { name: "Find an artifact" })).toBeNull()
  expect(view.queryByRole("combobox")).toBeNull()
  // The archive stays reachable from a list with nothing in it.
  await pickLibraryView(rtl, "Show archived")
  expect(view.getByTestId("artifacts-nothing").textContent).toBe("Nothing archived")
  rtl.fireEvent.click(view.getByRole("button", { name: /^Archived/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "New artifact" }))
  expect(await view.findByTestId("new-artifact")).toBeTruthy()
})

describe("Home", () => {
  test("has no artifacts rail: no sidebar of the project's artifacts and no button for one", async () => {
    window.history.replaceState(null, "", "/#/")
    const { view } = mount()
    await view.findByTestId("home")
    expect(view.queryByTestId("home-shell")).toBeNull()
    expect(view.queryByTestId("artifacts-tab")).toBeNull()
    expect(view.queryByTestId("sidebar-button")).toBeNull()
  })
})

describe("Being changed", () => {
  const { ActivityTab } =
    require("../../src/ui/artifacts/ArtifactFacts.tsx") as typeof import("../../src/ui/artifacts/ArtifactFacts.tsx")
  const task = {
    id: "billing",
    title: "Usage-based billing",
    step: "implement",
    state: "work",
  } as const
  const artifact = {
    name: "app-model",
    title: "App Model",
    purpose: "",
    entry: "index.html",
    folder: ".qualitylayer/artifacts/app-model",
    pages: [{ file: "f", page: "index.html", title: "Home", thumb: null }],
    thumb: null,
    updated: 0,
    lastChange: null,
    alsoIn: [],
  }
  const history = { data: null, error: null, loading: false, reload: () => {} }

  test("one task with two drafts is one row with a link for each, and a task without a draft opens itself", () => {
    const opened: Array<[string, string | null]> = []
    const view = rtl.render(
      <ActivityTab
        artifact={{
          ...artifact,
          changing: [
            { task, draft: "plan-limits", file: "artifacts/plan-limits/index.html", pages: [] },
            { task, draft: "account", file: "artifacts/account/index.html", pages: [] },
            { task: { ...task, id: "late", title: "Late task" }, draft: "", file: "", pages: [] },
          ],
        }}
        history={history}
        onOpenTask={(opening, file) => opened.push([opening.id, file])}
      />,
    )
    const rows = view.getAllByTestId("changing-task")
    expect(rows).toHaveLength(2)
    expect(view.getByTestId("being-changed").textContent).toContain("2 tasks")
    rtl.fireEvent.click(view.getByRole("button", { name: "Open draft account" }))
    rtl.fireEvent.click(view.getByRole("button", { name: "Open draft plan-limits" }))
    rtl.fireEvent.click(view.getByRole("button", { name: "Open the task" }))
    expect(opened).toEqual([
      ["billing", "artifacts/account/index.html"],
      ["billing", "artifacts/plan-limits/index.html"],
      ["late", null],
    ])
  })
})

describe("the Library review changes", () => {
  test("the View menu holds the sorting, the layout and the archive with its count", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    const menu = await openLibraryView(rtl)
    expect(
      [...menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')].map(
        (item) => item.textContent,
      ),
    ).toEqual([
      "Recently changed",
      "Name A–Z",
      "Most pages",
      "Being changed first",
      "List",
      "Gallery",
      "Show archived0",
    ])
    expect(rtl.within(menu).getByRole("group", { name: "Sort artifacts by" })).toBeTruthy()
    expect(rtl.within(menu).getByRole("group", { name: "Show as" })).toBeTruthy()
  })

  test("a group's counts are marks and numbers; the sentences are tooltips and names", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    const web = view.getAllByTestId("artifacts-group")[1] as HTMLElement
    const counts = [...web.querySelectorAll<HTMLElement>(".lib-pc")]
    expect(counts.map((c) => c.getAttribute("aria-label"))).toContain("4 artifacts")
    const conflict = counts.find((c) => c.classList.contains("you"))
    expect(conflict?.getAttribute("aria-label")).toBe("1 page conflict")
    expect(conflict?.textContent).toBe("1 conflict")
    expect(web.textContent).not.toContain("being changed")
    for (const count of counts) expect(count.querySelector("svg")).not.toBeNull()
  })

  test("Favorites shows only once something is starred", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    expect(view.queryByRole("region", { name: "Favorites" })).toBeNull()
    expect(view.container.textContent).not.toContain("Star an artifact")
    rtl.fireEvent.click(
      rtl.within(rowOf("web:website")).getByRole("button", { name: "Add Website to favorites" }),
    )
    await view.findByRole("region", { name: "Favorites" })
  })

  test("an artifact listed in another project names it with its tile", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    const also = rowOf("web:workflow").querySelector(".lib-also")
    expect(also?.textContent).toContain("acme/payments")
    expect(also?.querySelector('[data-testid="project-tile"]')).not.toBeNull()
  })

  test("the opened row keeps the pages and the folder, not the repeated purpose or facts", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    rtl.fireEvent.click(
      rtl.within(rowOf("web:app-model")).getByRole("button", { name: /^Preview / }),
    )
    const preview = rowOf("web:app-model").querySelector(".lib-preview") as HTMLElement
    expect(preview.querySelector(".lib-pv-pages")).not.toBeNull()
    expect(preview.querySelector(".lib-pv-path code")?.textContent).toContain(
      ".qualitylayer/artifacts/app-model",
    )
    expect(preview.textContent).not.toContain("Last change")
    expect(preview.textContent).not.toContain("Being changed")
    expect(preview.textContent).not.toContain("Lives in")
    expect(preview.querySelector(".lib-pv-body > p")).toBeNull()
    expect(rtl.within(preview).getByRole("button", { name: "Open artifact" })).toBeTruthy()
  })

  test("empty states are one line with a mark; Archived says Nothing archived", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    rtl.fireEvent.change(view.getByLabelText("Find an artifact"), { target: { value: "zzz" } })
    const nothing = view.getByTestId("artifacts-nothing")
    expect(nothing.querySelector("svg")).not.toBeNull()
    expect(nothing.querySelector("p")).toBeNull()
    expect(nothing.textContent).toBe("No artifact matches “zzz”Clear search")
    expect(view.getByLabelText("Find an artifact").getAttribute("placeholder")).toBe(
      "Names, pages, projects…",
    )
    rtl.fireEvent.click(rtl.within(nothing).getByRole("button", { name: "Clear search" }))
    await pickLibraryView(rtl, "Show archived")
    const archived = view.getByTestId("artifacts-nothing")
    expect(archived.textContent).toBe("Nothing archived")
    expect(archived.querySelector("svg")).not.toBeNull()
  })

  test("Copy or show: two icon segments, one line for the chosen one, the limit behind an info mark", async () => {
    const { view } = mount()
    await view.findByTestId("artifacts-page")
    await rtl.waitFor(() => expect(groupNames(view)).toContain("website"))
    rtl.fireEvent.pointerDown(rtl.within(rowOf("pay:checkout")).getByTestId("library-row-actions"))
    rtl.fireEvent.click(rtl.within(rowOf("pay:checkout")).getByTestId("library-row-actions"))
    const item = await rtl.within(document.body).findByRole("menuitem", {
      name: /^Copy or show in another project/,
    })
    rtl.fireEvent.click(item)
    const dialog = rtl.within(await view.findByTestId("library-copy"))
    expect(dialog.queryByText(/^Moving isn't offered/)).toBeNull()
    expect(
      dialog.getByRole("button", { name: /^More about this: Moving isn't offered/ }),
    ).toBeTruthy()
    // The project is the kit picker, not a native select.
    expect(dialog.getByRole("combobox", { name: "Project" }).tagName).toBe("BUTTON")
    await pickOption(dialog, "Project", "website")
    const segments = dialog.getByRole("radiogroup", { name: "How" })
    const copy = rtl.within(segments).getByRole("radio", { name: "Copy" })
    const also = rtl.within(segments).getByRole("radio", { name: "Also show" })
    expect(copy.querySelector("svg")).not.toBeNull()
    expect(also.querySelector("svg")).not.toBeNull()
    expect(dialog.getByTestId("library-copy-line").textContent).toBe(
      "In website: a separate artifact with its own history from today.",
    )
    // The folder path is not printed under the name.
    expect(dialog.queryByText(/\.qualitylayer\/artifacts\//)).toBeNull()
    rtl.fireEvent.click(also)
    expect(dialog.getByTestId("library-copy-line").textContent).toContain(
      "one artifact listed in both",
    )
  })
})
