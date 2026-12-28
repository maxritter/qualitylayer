// The Library's lifecycle in the UI: the Library and Archived lists (a deleted artifact never lists, an
// archived one lists once under its owner, an artifact another project shows keeps its owner, search
// reads every field), what a draft says about its base (found in its owner project; archived,
// deleted or missing said as such, never another artifact of the same name), the row's Rename dialog
// (busy, keeps the words on a failure, Try again), Save to library (pages, destination, collisions,
// a cross-project base explained and never adopted) and the way back to the task.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type {
  Artifact,
  ArtifactsOverview,
  LastingArtifact,
} from "../../src/core/artifact/format.ts"
import { NO_LOOKS } from "../../src/core/project-look.ts"
import type { Api, KeepResult, Project } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { openLibraryView } from "../helpers/library-view.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl = await mountDom()
const { libraryGroups, libraryCounts, LIBRARY_FIRST } = await import(
  "../../src/ui/artifacts/model.ts"
)
const { draftLine } = await import("../../src/ui/artifact/task-lasting.ts")
const { KeepDialog } = await import("../../src/ui/artifact/KeepDialog.tsx")
const { LibraryActions } = await import("../../src/ui/artifacts/LibraryActions.tsx")
const { noteOrigin, originOf, forgetOrigin } = await import("../../src/ui/artifacts/origin.ts")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
  forgetOrigin()
})
afterAll(() => unmountDom(rtl))

const REV = "a".repeat(64)

function lasting(name: string, extra: Partial<LastingArtifact> = {}): LastingArtifact {
  return {
    name,
    title: name.replace(/-/g, " "),
    purpose: `What ${name} shows`,
    entry: "index.html",
    folder: `.qualitylayer/artifacts/${name}`,
    pages: [
      {
        page: "index.html",
        title: "Home",
        file: `.qualitylayer/artifacts/${name}/index.html`,
      } as LastingArtifact["pages"][number],
    ],
    thumb: null,
    updated: 1_000,
    managerRevision: REV,
    lastChange: null,
    changing: [],
    alsoIn: [],
    ...extra,
  }
}

const projects: Project[] = [
  { id: "web", name: "acme/web" } as Project,
  { id: "pay", name: "acme/payments" } as Project,
]

function overviewOf(): ArtifactsOverview {
  const shared = lasting("checkout", { alsoIn: ["web"] })
  return {
    projects: [
      {
        id: "web",
        name: "acme/web",
        lasting: [
          lasting("app-model", {
            pages: [
              {
                page: "index.html",
                title: "Home",
                file: ".qualitylayer/artifacts/app-model/index.html",
              },
              {
                page: "settings.html",
                title: "Settings panel",
                file: ".qualitylayer/artifacts/app-model/settings.html",
              },
            ] as LastingArtifact["pages"],
          }),
          lasting("old-onboarding", { archivedAt: 2_000 }),
          lasting("gone", { deletedAt: 3_000 }),
        ],
        also: [{ project: "pay", artifact: shared }],
        personal: [],
        drafts: [],
      },
      {
        id: "pay",
        name: "acme/payments",
        lasting: [shared, lasting("app-model", { title: "Payments app model" })],
        also: [],
        personal: [],
        drafts: [],
      },
    ],
  }
}

const groupsOf = (view: "library" | "archived", query = "", project = "") =>
  libraryGroups({
    overview: overviewOf(),
    projects,
    tasks: [],
    looks: NO_LOOKS,
    view,
    query,
    project,
    sort: "name",
  })

const keys = (groups: ReturnType<typeof groupsOf>) =>
  groups.flatMap((g) => g.rows.map((r) => r.key))

// ---------------------------------------------------------------- Library and Archived

test("the Library lists active artifacts by owner; Archived lists an archived one once; deleted never lists", () => {
  const library = keys(groupsOf("library"))
  expect(library).toContain("web:app-model")
  expect(library).toContain("pay:app-model")
  expect(library).toContain("pay:checkout")
  // An artifact web shows from payments keeps payments as its owner.
  expect(library).toContain("pay:checkout@web")
  expect(library.some((k) => k.includes("old-onboarding"))).toBe(false)
  expect(library.some((k) => k.includes("gone"))).toBe(false)

  expect(keys(groupsOf("archived"))).toEqual(["web:old-onboarding"])
  // An artifact shown in another project counts once.
  expect(libraryCounts(overviewOf(), NO_LOOKS)).toEqual({ library: 3, archived: 1 })
})

test("the Library distinguishes unique artifacts from listings in several projects", async () => {
  const { ArtifactsPage, resetLibraryState } = await import(
    "../../src/ui/artifacts/ArtifactsPage.tsx"
  )
  resetLibraryState()
  const view = rtl.render(
    <ArtifactsPage
      api={{} as Api}
      overview={{ data: overviewOf(), error: null, loading: false, reload: () => {} }}
      projects={projects}
      tasks={[]}
      looks={NO_LOOKS}
      go={() => {}}
    />,
  )
  expect(view.queryByRole("button", { name: /^Archived/ })).toBeNull()
  // The count names artifacts, each once: a project that only lists one adds none.
  const count = view.getByRole("status", { name: "3 artifacts" })
  expect(count.textContent).toBe("3")
  expect(count.getAttribute("aria-label")).not.toContain("listing")
  const shared = document.querySelector('.lib-title[data-lib="pay:checkout@web"]')
  expect(shared?.closest("li")?.textContent).toContain("from")
  expect(shared?.closest("li")?.textContent).toContain("payments")
})

test("library menus retain local management without hosted sharing actions", async () => {
  const { ArtifactsPage, resetLibraryState } = await import(
    "../../src/ui/artifacts/ArtifactsPage.tsx"
  )
  resetLibraryState()
  const view = rtl.render(
    <ArtifactsPage
      api={{} as Api}
      overview={{
        data: overviewOf(),
        error: null,
        loading: false,
        reload: () => {},
      }}
      projects={projects}
      tasks={[]}
      looks={NO_LOOKS}
      go={() => {}}
    />,
  )
  const rowOf = (key: string) =>
    document.querySelector(`.lib-title[data-lib="${key}"]`)?.closest("li") as HTMLElement
  // No team wording: no Shared with line on a row and no Shared with you group.
  expect(rowOf("web:app-model").textContent).not.toContain("Shared")
  expect(view.queryByRole("region", { name: "Shared with you" })).toBeNull()
  const items = async (key: string) => {
    const actions = rowOf(key).querySelector('[data-testid="library-row-actions"]') as HTMLElement
    rtl.fireEvent.click(actions)
    const menu = await rtl.waitFor(() => {
      const found = document.querySelector('[role="menu"]')
      if (!(found instanceof HTMLElement)) throw new Error("the menu is not open")
      return found
    })
    return [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)
  }
  const local = await items("web:app-model")
  expect(local).toEqual([
    "Rename…",
    "Duplicate…",
    "Copy or show in another project…",
    "Archive",
    "Delete…",
  ])
  expect(view.queryByRole("dialog")).toBeNull()
  rtl.fireEvent.keyDown(document.querySelector('[role="menu"]') as HTMLElement, {
    key: "Escape",
  })
  await rtl.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
  const plain = await items("pay:app-model")
  expect(plain).toEqual(local)
})

test("the rendered Library row uses a newer local edit while history retains the older commit", async () => {
  const { ArtifactsPage, resetLibraryState } = await import(
    "../../src/ui/artifacts/ArtifactsPage.tsx"
  )
  resetLibraryState()
  const now = Date.now()
  const current = lasting("backend", {
    title: "Backend",
    updated: now - 5 * 60_000,
    lastChange: { sha: "f".repeat(40), at: now - 4 * 86_400_000, subject: "Older commit" },
  })
  const data = {
    projects: [
      { id: "web", name: "acme/web", lasting: [current], also: [], personal: [], drafts: [] },
    ],
  }
  const view = rtl.render(
    <ArtifactsPage
      api={{} as Api}
      overview={{ data, error: null, loading: false, reload: () => {} }}
      projects={projects}
      tasks={[]}
      looks={NO_LOOKS}
      go={() => {}}
    />,
  )
  const row = view.getByRole("button", { name: /^Backend$/ }).closest("li")
  expect(row?.querySelector(".lib-when")?.textContent).toBe("5 min ago")
  expect(current.lastChange?.at).toBe(now - 4 * 86_400_000)
})

test("search reads the title, what it shows, a page's title and the project", () => {
  expect(keys(groupsOf("library", "settings panel"))).toEqual(["web:app-model"])
  expect(keys(groupsOf("library", "What checkout"))).toEqual(
    expect.arrayContaining(["pay:checkout", "pay:checkout@web"]),
  )
  expect(keys(groupsOf("library", "acme/payments"))).toEqual(
    expect.arrayContaining(["pay:checkout", "pay:app-model"]),
  )
  expect(groupsOf("library", "nothing like this")).toEqual([])
  // The project filter narrows to one owner.
  expect(keys(groupsOf("library", "", "pay")).every((k) => k.startsWith("pay:"))).toBe(true)
})

test("a project shows a bounded first page of rows", () => {
  expect(LIBRARY_FIRST).toBe(8)
})

// ---------------------------------------------------------------- a draft's base

const draft = (draftOn?: Artifact["draftOn"]): Artifact =>
  ({
    file: "artifacts/settings.html",
    name: "settings",
    scope: "task",
    title: "Settings",
    purpose: "",
    changed: null,
    updated: 0,
    sections: [],
    width: null,
    thumb: null,
    comments: 0,
    ...(draftOn !== undefined ? { draftOn } : {}),
  }) as Artifact

const everywhere = { projects: overviewOf().projects, project: "web" }

test("a draft's base is found in its owner project, never by name in the task's own", () => {
  const own = draftLine(
    draft({ artifact: "app-model", page: "settings.html" }),
    [],
    "t1",
    everywhere,
  )
  expect(own).toMatchObject({ title: "app model", owner: "web", state: "ok" })
  expect(own?.pages).toEqual(["Settings panel"])

  const other = draftLine(draft({ artifact: "app-model", project: "pay" }), [], "t1", everywhere)
  expect(other).toMatchObject({ title: "Payments app model", owner: "pay", state: "ok" })

  // Payments has no "old-onboarding": the base is missing, not web's artifact of that name.
  const missing = draftLine(
    draft({ artifact: "old-onboarding", project: "pay" }),
    [],
    "t1",
    everywhere,
  )
  expect(missing).toMatchObject({ state: "missing", known: false, owner: "pay" })
  expect(missing?.base).toBeUndefined()
})

test("an archived or deleted base says so", () => {
  expect(draftLine(draft({ artifact: "old-onboarding" }), [], "t1", everywhere)?.state).toBe(
    "archived",
  )
  expect(draftLine(draft({ artifact: "gone" }), [], "t1", everywhere)?.state).toBe("deleted")
  expect(draftLine(draft(), [], "t1", everywhere)).toBeNull()
})

// ---------------------------------------------------------------- Rename from a row

// Role queries are slow in the test DOM; the menu and its items are found by their attributes.
const openMenu = async (view: ReturnType<typeof rtl.render>) => {
  rtl.fireEvent.click(view.getByTestId("library-row-actions"))
  return rtl.waitFor(() => {
    const menu = document.querySelector('[role="menu"]')
    if (!(menu instanceof HTMLElement)) throw new Error("the menu is not open")
    return menu
  })
}
const menuItem = (menu: HTMLElement, label: string) =>
  [...menu.querySelectorAll('[role="menuitem"]')].find((item) =>
    item.textContent?.includes(label),
  ) as HTMLElement

test("Rename keeps the words on a failure, offers Try again, and sends title and purpose", async () => {
  let fail = true
  const manage = mock(async () => {
    if (fail) throw new Error("This artifact changed since you opened it. Read it again.")
    return { name: "app-model", revision: "b".repeat(64) }
  })
  const reload = mock(() => undefined)
  const api = { manageLibraryArtifact: manage } as unknown as Api
  const view = rtl.render(
    <LibraryActions
      api={api}
      artifact={lasting("app-model")}
      owner="web"
      projects={[{ id: "web", label: "acme/web" }]}
      reload={reload}
      go={() => undefined}
    />,
  )
  const menu = await openMenu(view)
  rtl.fireEvent.click(menuItem(menu, "Rename"))
  const dialog = await rtl.screen.findByTestId("library-rename")
  const name = rtl.within(dialog).getByLabelText("Name") as HTMLInputElement
  const save = () => dialog.querySelector('button[type="submit"]') as HTMLButtonElement
  const alert = () => dialog.querySelector('[role="alert"]')?.textContent ?? ""
  // Nothing changed yet: nothing to send.
  expect(save().disabled).toBe(true)
  rtl.fireEvent.change(name, { target: { value: "App model v2" } })
  rtl.fireEvent.click(save())
  await rtl.waitFor(() => expect(alert()).toContain("changed since you opened it"))
  expect(manage).toHaveBeenCalledTimes(1)
  expect(name.value).toBe("App model v2")
  expect(save().textContent).toBe("Try again")
  rtl.fireEvent.click(rtl.within(dialog).getByText("Read it again"))
  expect(reload).toHaveBeenCalled()

  fail = false
  rtl.fireEvent.click(save())
  // The dialog closes once the change is saved. (A waitFor straight after the click stalls on the
  // test DOM's act queue for seconds; one real tick lets the save settle first.)
  await new Promise((done) => setTimeout(done, 100))
  expect(document.querySelector('[data-testid="library-rename"]')).toBeNull()
  expect(manage).toHaveBeenLastCalledWith("web", "app-model", {
    action: "rename",
    expected: REV,
    title: "App model v2",
    purpose: "What app-model shows",
  })
})

test("an artifact without a manager revision offers no management", async () => {
  const view = rtl.render(
    <LibraryActions
      api={{} as Api}
      artifact={lasting("app-model", { managerRevision: undefined })}
      owner="web"
      projects={[]}
      reload={() => undefined}
      go={() => undefined}
    />,
  )
  const menu = await openMenu(view)
  const rename = menuItem(menu, "Rename")
  expect(
    rename.getAttribute("aria-disabled") ?? rename.getAttribute("data-disabled"),
  ).not.toBeNull()
  expect(menu.textContent).toContain("can't manage it yet")
})

// ---------------------------------------------------------------- Save to library

const folderDraft = (draftOn?: Artifact["draftOn"]): Artifact =>
  ({
    ...draft(draftOn),
    file: "artifacts/queue/index.html",
    name: "queue",
    title: "Queue",
    pages: [
      { page: "index.html", title: "Queue", file: "artifacts/queue/index.html" },
      { page: "retry.html", title: "Retry", file: "artifacts/queue/retry.html" },
    ],
  }) as Artifact

const task = { id: "t1", project: "web", projectName: "acme/web" }

function keepApi(result: Partial<KeepResult> = {}) {
  const keepArtifact = mock(async () => ({
    where: "repository",
    name: "queue",
    path: ".qualitylayer/artifacts/queue",
    ...result,
  }))
  const draftOnArtifact = mock(async () => ({}))
  return { keepArtifact, draftOnArtifact } as unknown as Pick<Api, "keepArtifact"> & {
    keepArtifact: ReturnType<typeof mock>
    draftOnArtifact: ReturnType<typeof mock>
  }
}

test("Save to library sends the chosen pages, and adopts a new draft only in its own project", async () => {
  const api = keepApi()
  const kept = mock(() => undefined)
  rtl.render(
    <KeepDialog
      api={api as never}
      task={task}
      draft={folderDraft()}
      projects={overviewOf().projects}
      onClose={() => undefined}
      onKept={kept}
    />,
  )
  const dialog = await rtl.screen.findByTestId("keep-dialog")
  expect(rtl.within(dialog).getByRole("heading").textContent).toContain("Save to library")
  const pages = rtl.within(dialog).getByTestId("keep-pages")
  rtl.fireEvent.click(rtl.within(pages).getByLabelText("Retry"))
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Save to library" }))
  await rtl.waitFor(() => expect(kept).toHaveBeenCalled())
  expect(api.keepArtifact).toHaveBeenCalledWith(
    "web",
    expect.objectContaining({ name: "queue", pages: ["index.html"], where: "repository" }),
  )
  expect(api.draftOnArtifact).toHaveBeenCalledWith("t1", { draft: "queue", artifact: "queue" })
  expect(kept).toHaveBeenCalledWith(expect.anything(), [], "acme/web")
})

test("no page chosen, or a name the destination already has, cannot be sent", async () => {
  const api = keepApi()
  rtl.render(
    <KeepDialog
      api={api as never}
      task={task}
      draft={folderDraft()}
      projects={overviewOf().projects}
      onClose={() => undefined}
      onKept={() => undefined}
    />,
  )
  const dialog = await rtl.screen.findByTestId("keep-dialog")
  const submit = () =>
    rtl.within(dialog).getByRole("button", { name: "Save to library" }) as HTMLButtonElement
  const pages = rtl.within(dialog).getByTestId("keep-pages")
  rtl.fireEvent.click(rtl.within(pages).getByLabelText("Queue"))
  rtl.fireEvent.click(rtl.within(pages).getByLabelText("Retry"))
  expect(submit().disabled).toBe(true)
  expect(dialog.textContent).toContain("Choose at least one page.")
  rtl.fireEvent.click(rtl.within(pages).getByLabelText("Retry"))
  expect(submit().disabled).toBe(false)

  rtl.fireEvent.change(rtl.within(dialog).getByLabelText("Name"), {
    target: { value: "App model" },
  })
  expect(submit().disabled).toBe(true)
  expect(dialog.textContent).toContain("already has an artifact named app-model")
  expect(api.keepArtifact).not.toHaveBeenCalled()
})

test("a cross-project base is explained, and the saved copy never becomes the draft's base", async () => {
  const api = keepApi({ name: "queue-copy" })
  const base = draftLine(
    folderDraft({ artifact: "checkout", project: "pay" }),
    [],
    "t1",
    everywhere,
  )
  rtl.render(
    <KeepDialog
      api={api as never}
      task={task}
      draft={folderDraft({ artifact: "checkout", project: "pay" })}
      base={base}
      projects={overviewOf().projects}
      onClose={() => undefined}
      onKept={() => undefined}
    />,
  )
  const dialog = await rtl.screen.findByTestId("keep-dialog")
  expect(rtl.within(dialog).getByTestId("keep-base").textContent).toContain(
    "Review cannot change another project's artifact",
  )
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Save to library" }))
  await rtl.waitFor(() => expect(api.keepArtifact).toHaveBeenCalled())
  expect(api.draftOnArtifact).not.toHaveBeenCalled()
})

test("saved into another project, the draft is not adopted there; a failure keeps the words", async () => {
  let fail = true
  const keepArtifact = mock(async () => {
    if (fail) throw new Error("An artifact named queue is already in acme/payments.")
    return { where: "repository", name: "queue", path: ".qualitylayer/artifacts/queue" }
  })
  const draftOnArtifact = mock(async () => ({}))
  rtl.render(
    <KeepDialog
      api={{ keepArtifact, draftOnArtifact } as never}
      task={task}
      draft={folderDraft()}
      projects={overviewOf().projects}
      onClose={() => undefined}
      onKept={() => undefined}
    />,
  )
  const dialog = await rtl.screen.findByTestId("keep-dialog")
  rtl.fireEvent.keyDown(rtl.within(dialog).getByTestId("keep-destination"), { key: "ArrowDown" })
  chooseOption(rtl, await rtl.within(document.body).findByRole("option", { name: "acme/payments" }))
  rtl.fireEvent.change(rtl.within(dialog).getByLabelText("What it shows"), {
    target: { value: "The retry queue" },
  })
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Save to library" }))
  await rtl.waitFor(() =>
    expect(rtl.within(dialog).getByRole("alert").textContent).toContain("already in acme/payments"),
  )
  expect((rtl.within(dialog).getByLabelText("What it shows") as HTMLInputElement).value).toBe(
    "The retry queue",
  )
  fail = false
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Try again" }))
  await rtl.waitFor(() => expect(keepArtifact).toHaveBeenCalledTimes(2))
  expect(keepArtifact).toHaveBeenLastCalledWith("pay", expect.anything())
  expect(draftOnArtifact).not.toHaveBeenCalled()
})

// ---------------------------------------------------------------- a rename during a search, in the App

test("a row renamed out of the search stays, says why, keeps its menu, and goes when the search changes", async () => {
  const { App } = await import("../../src/ui/App.tsx")
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  const { resetLibraryState } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")
  resetLibraryState()
  localStorage.clear()
  window.history.replaceState(null, "", "/#/artifacts")
  const world = createDemoApi()
  const view = rtl.render(
    <App
      api={world.api}
      look={world.look}
      runAdapter={{
        ...world.runs,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
      events={false}
    />,
  )
  await view.findByTestId("artifacts-page")
  const find = view.getByLabelText("Find an artifact") as HTMLInputElement
  rtl.fireEvent.change(find, { target: { value: "three steps" } })
  const workflowRow = () =>
    document.querySelector('.lib-title[data-lib="web:workflow"]')?.closest("li") ?? null
  await rtl.waitFor(() => expect(workflowRow()).not.toBeNull())

  const actions = workflowRow()?.querySelector('[data-testid="library-row-actions"]') as HTMLElement
  rtl.fireEvent.click(actions)
  const menu = await rtl.waitFor(() => {
    const open = document.querySelector('[role="menu"]')
    if (!(open instanceof HTMLElement)) throw new Error("the menu is not open")
    return open
  })
  rtl.fireEvent.click(menuItem(menu, "Rename"))
  const dialog = await rtl.screen.findByTestId("library-rename")
  rtl.fireEvent.change(rtl.within(dialog).getByLabelText("What it shows"), {
    target: { value: "Each step and who acts on it." },
  })
  rtl.fireEvent.click(dialog.querySelector('button[type="submit"]') as HTMLElement)
  await new Promise((done) => setTimeout(done, 150))
  expect(document.querySelector('[data-testid="library-rename"]')).toBeNull()

  // The overview was read again with the new words: the row no longer matches, and stays.
  await rtl.waitFor(() =>
    expect(workflowRow()?.textContent).toContain("Each step and who acts on it."),
  )
  expect(workflowRow()?.querySelector('[data-testid="library-row-kept"]')?.textContent).toContain(
    "no longer matches your search",
  )
  expect(workflowRow()?.querySelector('[data-testid="library-row-actions"]')).not.toBeNull()

  // A new search lets it go.
  rtl.fireEvent.change(find, { target: { value: "three steps " } })
  await rtl.waitFor(() => expect(workflowRow()).toBeNull())
  rtl.fireEvent.change(find, { target: { value: "" } })
  await rtl.waitFor(() =>
    expect(workflowRow()?.querySelector('[data-testid="library-row-kept"]') === null).toBe(true),
  )
  expect(workflowRow()).not.toBeNull()
})

test("Stop showing removes only the listing; the owner keeps the artifact", async () => {
  const { App } = await import("../../src/ui/App.tsx")
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  const { resetLibraryState } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")
  resetLibraryState()
  localStorage.clear()
  window.history.replaceState(null, "", "/#/artifacts")
  const world = createDemoApi()
  const view = rtl.render(
    <App
      api={world.api}
      look={world.look}
      runAdapter={{
        ...world.runs,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
      events={false}
    />,
  )
  await view.findByTestId("artifacts-page")
  // Payments lists the website project's Workflow; website owns it.
  const listed = () =>
    document.querySelector('.lib-title[data-lib="web:workflow@pay"]')?.closest("li") ?? null
  const owned = () => document.querySelector('.lib-title[data-lib="web:workflow"]')
  await rtl.waitFor(() => expect(listed()).not.toBeNull())
  // The owner's own row offers no Stop showing.
  rtl.fireEvent.click(
    owned()?.closest("li")?.querySelector('[data-testid="library-row-actions"]') as HTMLElement,
  )
  const ownMenu = await rtl.waitFor(() => {
    const open = document.querySelector('[role="menu"]')
    if (!(open instanceof HTMLElement)) throw new Error("the menu is not open")
    return open
  })
  expect(ownMenu.textContent).not.toContain("Stop showing")
  rtl.fireEvent.keyDown(ownMenu, { key: "Escape" })
  await rtl.waitFor(() => expect(document.querySelector('[role="menu"]') === null).toBe(true))

  rtl.fireEvent.click(listed()?.querySelector('[data-testid="library-row-actions"]') as HTMLElement)
  const menu = await rtl.waitFor(() => {
    const open = document.querySelector('[role="menu"]')
    if (!(open instanceof HTMLElement)) throw new Error("the menu is not open")
    return open
  })
  const stop = menuItem(menu, "Stop showing in")
  expect(stop.textContent).toContain("Stop showing in acme/payments")
  rtl.fireEvent.click(stop)
  await new Promise((done) => setTimeout(done, 150))
  await rtl.waitFor(() => expect(listed()).toBeNull())
  expect(owned()).not.toBeNull()
  expect((await world.look.looks()).projects.pay?.artifacts ?? []).not.toContain("web:workflow")
})

test("a deleted artifact is found again under Archived › Recently deleted, and Restore brings it back", async () => {
  const { App } = await import("../../src/ui/App.tsx")
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  const { resetLibraryState } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")
  resetLibraryState()
  localStorage.clear()
  window.history.replaceState(null, "", "/#/artifacts")
  const world = createDemoApi()
  const view = rtl.render(
    <App
      api={world.api}
      look={world.look}
      runAdapter={{
        ...world.runs,
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
      events={false}
    />,
  )
  await view.findByTestId("artifacts-page")
  const title = (key: string) => document.querySelector(`.lib-title[data-lib="${key}"]`)
  await rtl.waitFor(() => expect(title("web:website")).not.toBeNull())

  // Delete Website from its row.
  rtl.fireEvent.click(
    title("web:website")
      ?.closest("li")
      ?.querySelector('[data-testid="library-row-actions"]') as HTMLElement,
  )
  const menu = await rtl.waitFor(() => {
    const open = document.querySelector('[role="menu"]')
    if (!(open instanceof HTMLElement)) throw new Error("the menu is not open")
    return open
  })
  rtl.fireEvent.click(menuItem(menu, "Delete"))
  const dialog = await rtl.screen.findByTestId("library-delete")
  const sure = dialog.querySelector('.lib-check input[type="checkbox"]')
  if (sure instanceof HTMLInputElement) rtl.fireEvent.click(sure)
  rtl.fireEvent.click(rtl.within(dialog).getByText("Delete"))
  await new Promise((done) => setTimeout(done, 150))

  // The Library has no deleted artifact, and Archived starts with Recently deleted folded.
  await rtl.waitFor(() => expect(title("web:website")).toBeNull())
  expect(document.querySelector('[data-testid="recently-deleted"]')).toBeNull()
  // The View menu counts it apart from the archived ones.
  const places = (await openLibraryView(rtl)).textContent
  expect(places).toContain("Show archived0")
  expect(places).toContain("Recently deleted1")
  rtl.fireEvent.click(rtl.screen.getByRole("menuitem", { name: /^Show archived/ }))
  const section = await view.findByTestId("recently-deleted")
  const fold = section.querySelector("button[aria-expanded]") as HTMLElement
  expect(fold.getAttribute("aria-expanded")).toBe("false")
  expect(fold.textContent).toContain("Recently deleted")
  expect(section.querySelectorAll('[data-testid="deleted-row"]')).toHaveLength(0)
  rtl.fireEvent.click(fold)
  const row = await rtl.waitFor(() => {
    const found = section.querySelector('[data-testid="deleted-row"]')
    if (!(found instanceof HTMLElement)) throw new Error("no deleted row")
    return found
  })
  expect(row.textContent).toContain("Website")
  expect(row.textContent).toContain("website · deleted")
  expect(section.textContent).toContain("keeps its folder, pages, feedback and history")
  expect(section.querySelector(".lib-pv-frame, iframe")).toBeNull()

  // Search reaches it in Archived too.
  const find = view.getByLabelText("Find an artifact") as HTMLInputElement
  rtl.fireEvent.change(find, { target: { value: "nothing like this" } })
  await rtl.waitFor(() => expect(view.queryByTestId("recently-deleted") === null).toBe(true))
  rtl.fireEvent.change(find, { target: { value: "website" } })
  await rtl.waitFor(() =>
    expect(
      view.getByTestId("recently-deleted").querySelector('[data-testid="deleted-row"]'),
    ).not.toBeNull(),
  )

  rtl.fireEvent.click(
    rtl.within(view.getByTestId("recently-deleted")).getByRole("button", { name: "Restore" }),
  )
  await new Promise((done) => setTimeout(done, 150))
  await rtl.waitFor(() => expect(view.queryByTestId("recently-deleted") === null).toBe(true))
  rtl.fireEvent.change(find, { target: { value: "" } })
  rtl.fireEvent.click(view.getByRole("button", { name: /^Archived/ }))
  await rtl.waitFor(() => expect(title("web:website")).not.toBeNull())
})

test("Recently deleted stays bounded and its search resets previously expanded rows", async () => {
  const { resetLibraryState } = await import("../../src/ui/artifacts/ArtifactsPage.tsx")
  const { App } = await import("../../src/ui/App.tsx")
  const { createDemoApi } = await import("../../src/ui/demo/api.ts")
  resetLibraryState()
  window.history.replaceState(null, "", "/#/artifacts")
  const world = createDemoApi()
  world.api.artifactsOverview = async () => ({
    projects: [
      {
        id: "web",
        name: "website",
        also: [],
        personal: [],
        drafts: [],
        lasting: Array.from({ length: 50 }, (_, i) =>
          lasting(`deleted-${i}`, { title: `Deleted ${i}`, deletedAt: 1000 + i }),
        ),
      },
    ],
  })
  const view = rtl.render(<App api={world.api} look={world.look} events={false} />)
  await view.findByTestId("artifacts-page")
  await openLibraryView(rtl)
  rtl.fireEvent.click(rtl.screen.getByRole("menuitem", { name: /^Show archived/ }))
  const section = await view.findByTestId("recently-deleted")
  expect(view.getByRole("status", { name: "50 artifacts" }).textContent).toBe("50")
  rtl.fireEvent.click(rtl.within(section).getByRole("button", { name: /^Recently deleted/ }))
  expect(section.querySelectorAll('[data-testid="deleted-row"]')).toHaveLength(8)
  rtl.fireEvent.click(
    rtl.within(section).getByRole("button", { name: "Show 25 more deleted artifacts" }),
  )
  expect(section.querySelectorAll('[data-testid="deleted-row"]')).toHaveLength(33)
  rtl.fireEvent.change(view.getByLabelText("Find an artifact"), { target: { value: "Deleted" } })
  expect(section.querySelectorAll('[data-testid="deleted-row"]')).toHaveLength(8)
})

// ---------------------------------------------------------------- the way back

test("a Library artifact opened from a task remembers that task, for that artifact only", () => {
  window.location.hash = "#/task/t1/artifacts/settings.html"
  noteOrigin("Settings redesign", "web", "app-model")
  expect(originOf("web", ".qualitylayer/artifacts/app-model/settings.html")).toMatchObject({
    hash: "#/task/t1/artifacts/settings.html",
    title: "Settings redesign",
  })
  expect(originOf("pay", ".qualitylayer/artifacts/app-model/index.html")).toBeNull()
  expect(originOf("web", ".qualitylayer/artifacts/checkout/index.html")).toBeNull()

  // Opened from the Artifacts place, there is no task to go back to.
  window.location.hash = "#/artifacts"
  noteOrigin("Settings redesign", "web", "app-model")
  expect(originOf("web", ".qualitylayer/artifacts/app-model/index.html")).toBeNull()
})

test("Recently deleted includes searchable project and task drafts and restores the selected revision", async () => {
  const { deletedRows } = await import("../../src/ui/artifacts/model.ts")
  const { RecentlyDeleted } = await import("../../src/ui/artifacts/LibraryDeleted.tsx")
  const overview = overviewOf()
  const home = overview.projects[0]
  if (!home) throw new Error("Missing project")
  const item = {
    file: "docs/artifacts/cart/index.html",
    name: "cart",
    title: "Checkout",
    managerRevision: REV,
    deletedAt: 4200,
  }
  Object.assign(home, {
    deletedDrafts: [
      item,
      {
        ...item,
        file: "artifacts/cart.html",
        task: "web~plan",
        managerRevision: "b".repeat(64),
        deletedAt: 5200,
      },
    ],
  })
  const rows = deletedRows({
    overview,
    projects,
    tasks: [],
    looks: NO_LOOKS,
    query: "Checkout",
    project: "web",
  })
  expect(rows.map((r) => r.artifact.managerRevision)).toEqual(["b".repeat(64), REV])
  const mutate = mock(async () => ({}))
  const view = rtl.render(
    <RecentlyDeleted
      rows={rows}
      open
      onToggle={mock()}
      shown={8}
      onMore={mock()}
      now={6200}
      api={{ artifactMutate: mutate } as never}
      reload={mock()}
      onOpen={mock()}
    />,
  )
  const [task, project] = view.getAllByRole("button", { name: "Restore" })
  if (!task || !project) throw new Error("Missing restore")
  rtl.fireEvent.click(task)
  rtl.fireEvent.click(project)
  expect(mutate).toHaveBeenCalledWith({ scope: "task", id: "web~plan" }, "artifacts/cart.html", {
    action: "restoreDraft",
    expected: "b".repeat(64),
  })
  expect(mutate).toHaveBeenCalledWith({ scope: "project", id: "web" }, item.file, {
    action: "restoreDraft",
    expected: REV,
  })
})

test("the viewer's menu holds what its row has: rename, copies, Archive and Delete", async () => {
  const { useLibraryMenu } = await import("../../src/ui/artifacts/LibraryActions.tsx")
  const { ArtifactMenu } = await import("../../src/ui/artifact/ArtifactMenu.tsx")
  function Menu() {
    const nothing = () => {}
    const { items, dialog } = useLibraryMenu({
      ...{ api: {} as Api, artifact: lasting("cart"), owner: "web", projects: [] },
      ...{ reload: nothing, go: nothing },
    })
    return (
      <>
        <ArtifactMenu own={items}>{null}</ArtifactMenu>
        {dialog}
      </>
    )
  }
  const view = rtl.render(<Menu />)
  expect(view.queryByRole("button", { name: "Archive" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "More: this artifact" }))
  const menu = await view.findByRole("menu")
  const words = rtl.within(menu).getAllByRole("menuitem")
  expect(words.map((item) => item.textContent)).toEqual([
    "Rename…",
    "Duplicate…",
    "Copy or show in another project…",
    "Archive",
    "Delete…",
  ])
})
