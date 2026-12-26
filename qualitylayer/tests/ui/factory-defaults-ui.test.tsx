// Wave C1 of the factory redesign, in the App's own components: Settings › General › New tasks
// offers only launchable task factories, lists only pinned repositories (Add override, Follow
// default, a page of six) and puts a refused save back; Webhooks opens
// a discovered watcher's Automations or offers to set one up; a new outbound webhook starts minimal;
// the sidebar's Factory filter applies and keeps Classic apart from Standard; the welcome names the
// factory that runs the first task.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { FactoryDiscoveryEntry } from "../../src/factory-contracts.ts"
import type { TaskSummary } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { InteractionTab } = await import("../../src/ui/settings/Interaction.tsx")
const { WebhooksTab } = await import("../../src/ui/settings/Webhooks.tsx")
const { findWatcher } = await import("../../src/ui/settings/InboundAutomationsNote.tsx")
const { startingScope, scopeSummary } = await import("../../src/ui/settings/AutomationForm.tsx")
const { CLASSIC_FACTORY, factoryOptions, matchesFactory, taskFactoryKey } = await import(
  "../../src/ui/sidebar/factory-filter.ts"
)
const { deriveSidebarLists } = await import("../../src/ui/sidebar-helpers.ts")
const { projectView } = await import("../../src/ui/sidebar/project-view.ts")
const { FirstRun } = await import("../../src/ui/FirstRun.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const entry = (patch: Partial<FactoryDiscoveryEntry> & { id: string }): FactoryDiscoveryEntry => ({
  name: patch.id,
  builtIn: false,
  kind: "task",
  relDir: `.qualitylayer/factories/${patch.id}`,
  valid: true,
  errorCount: 0,
  warningCount: 0,
  stageCount: 3,
  stages: [],
  triggerSummary: "Manual",
  gitShareState: "committed",
  ...patch,
})

const BUILTINS = [
  entry({ id: "ql/standard", name: "Standard", builtIn: true }),
  entry({ id: "ql/hotfix", name: "Hotfix", builtIn: true }),
  entry({ id: "ql/watcher", name: "Watcher", builtIn: true, kind: "automation" }),
  entry({ id: "ql/pr-review-triage", name: "PR review triage", builtIn: true, kind: "review" }),
]
const ACME = [
  entry({ id: "delivery", name: "delivery" }),
  entry({ id: "pr-watcher", name: "PR watcher", kind: "automation" }),
  entry({ id: "broken", name: "broken", valid: false }),
]
const PROJECTS = [
  { id: "acme", name: "acme", paths: ["/code/acme"], lastSeen: 2 },
  { id: "site", name: "site", paths: ["/code/site"], lastSeen: 1 },
]

function factoryApi() {
  return {
    list: mock(async (projectId: string) => ({
      checkoutId: "",
      factories: projectId === "builtin" ? BUILTINS : projectId === "acme" ? ACME : [],
      defaultFactory: "ql/standard",
    })),
  }
}

const api = { projects: async () => PROJECTS } as never

/** Lets the mocked lists land. */
const settle = () =>
  rtl.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

async function pick(view: ReturnType<typeof rtl.render>, label: string, option: string | RegExp) {
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  await rtl.within(document.body).findByRole("listbox")
  chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: option }))
}

async function optionsOf(view: ReturnType<typeof rtl.render>, label: string): Promise<string[]> {
  rtl.fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" })
  const list = await rtl.within(document.body).findByRole("listbox")
  const names = rtl
    .within(list)
    .getAllByRole("option")
    .map((option) => option.textContent?.trim() ?? "")
  rtl.fireEvent.keyDown(list, { key: "Escape" })
  await rtl.waitFor(() => expect(rtl.within(document.body).queryByRole("listbox")).toBeNull())
  return names
}

describe("Settings › General › New tasks", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, at) => ({
      id: `repo-${String(at + 1).padStart(2, "0")}`,
      name: `repo-${String(at + 1).padStart(2, "0")}`,
      paths: [`/code/repo-${at + 1}`],
      lastSeen: count - at,
    }))
  const withPins = (projects: Record<string, string>, base = "ql/standard") => ({
    ...DEFAULT_CONFIG,
    defaultFactory: { default: base, projects },
  })
  const count = (view: ReturnType<typeof rtl.render>) =>
    view.getByTestId("overrides-count").textContent
  const pinned = (view: ReturnType<typeof rtl.render>) =>
    [...view.container.querySelectorAll(".q-dfo-item .q-dft-name")].map((node) => node.textContent)

  test("the computer's default offers the built-in task factories only and links Standard's own defaults", async () => {
    const view = rtl.render(
      <InteractionTab
        config={DEFAULT_CONFIG}
        onChange={() => null}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    expect(await optionsOf(view, "Default factory")).toEqual(["Standard", "Hotfix"])
    const row = view.getByTestId("default-factory-row")
    expect(row.textContent).toContain("Default for new tasks")
    expect(
      rtl
        .within(row)
        .getByRole("link", { name: "Customize Standard defaults" })
        .getAttribute("href"),
    ).toBe("#/factories/ql%2Fstandard")
    // Nobody pinned: one count line, no rows.
    expect(count(view)).toBe("2 repositories follow Standard.")
    expect(view.queryByRole("list", { name: "Repository overrides" })).toBeNull()
  })

  test("Customize Standard defaults keeps opening Standard when another built-in is the default", async () => {
    const view = rtl.render(
      <InteractionTab
        config={withPins({}, "ql/hotfix")}
        onChange={() => null}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    expect(count(view)).toBe("2 repositories follow Hotfix.")
    expect(
      view.getByRole("link", { name: "Customize Standard defaults" }).getAttribute("href"),
    ).toBe("#/factories/ql%2Fstandard")
  })

  test("only pinned repositories have rows; each offers built-ins and its own task factories, never an automation, a review or an invalid one", async () => {
    const view = rtl.render(
      <InteractionTab
        config={withPins({ acme: "delivery" })}
        onChange={() => null}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    expect(pinned(view)).toEqual(["acme"])
    expect(count(view)).toBe("1 repository follows Standard.")
    const names = await optionsOf(view, "Default factory for acme")
    expect(names.map((name) => name.replace(/Current default$/, ""))).toEqual([
      "Standard",
      "Hotfix",
      "delivery",
    ])
    for (const gone of ["PR watcher", "Watcher", "PR review triage", "broken"])
      expect(names.join("|")).not.toContain(gone)
  })

  test("a pin saves per repository; a refused one goes back and says why; Follow default saves null and the row leaves", async () => {
    const patches: unknown[] = []
    let refuse: string | null = null
    const onChange = mock(async (patch: unknown) => {
      patches.push(patch)
      return refuse
    })
    const view = rtl.render(
      <InteractionTab
        config={withPins({ acme: "delivery", site: "ql/hotfix" })}
        onChange={onChange}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    expect(pinned(view)).toEqual(["acme", "site"])
    await pick(view, "Default factory for acme", "Hotfix")
    await rtl.waitFor(() =>
      expect(patches.at(-1)).toEqual({ defaultFactory: { projects: { acme: "ql/hotfix" } } }),
    )

    refuse = "ql/standard is not a task factory in acme."
    await pick(view, "Default factory for acme", /^Standard/)
    const error = await view.findByTestId("default-factory-error-acme")
    expect(error.textContent).toContain("is not a task factory")
    expect(view.getByRole("combobox", { name: "Default factory for acme" }).textContent).toContain(
      "Hotfix",
    )

    refuse = null
    rtl.fireEvent.click(view.getByRole("button", { name: "Follow default for site" }))
    await rtl.waitFor(() =>
      expect(patches.at(-1)).toEqual({ defaultFactory: { projects: { site: null } } }),
    )
    await rtl.waitFor(() => expect(pinned(view)).toEqual(["acme"]))
    expect(count(view)).toBe("1 repository follows Standard.")
    // Nothing but the one repository was ever sent.
    for (const patch of patches)
      expect(
        Object.keys((patch as { defaultFactory: { projects: object } }).defaultFactory.projects),
      ).toHaveLength(1)
  })

  test("a pin equal to the default stays pinned when the default changes; ids decide, never names", async () => {
    const onChange = mock(async (_patch: unknown) => null)
    const view = rtl.render(
      <InteractionTab
        config={withPins({ acme: "ql/standard" })}
        onChange={onChange}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    const row = view.getByTestId("default-factory-repo-acme")
    expect(row.textContent).toContain("Same as the default, kept if it changes")
    await pick(view, "Default factory", "Hotfix")
    expect(onChange).toHaveBeenCalledWith({ defaultFactory: { default: "ql/hotfix" } })
    expect(onChange).toHaveBeenCalledTimes(1)
    await rtl.waitFor(() => expect(count(view)).toBe("1 repository follows Hotfix."))
    expect(pinned(view)).toEqual(["acme"])
    expect(view.getByRole("combobox", { name: "Default factory for acme" }).textContent).toContain(
      "Standard",
    )
    expect(row.textContent).not.toContain("Same as the default")
  })

  test("a saved factory the repository no longer has stays visible as unavailable", async () => {
    const view = rtl.render(
      <InteractionTab
        config={withPins({ acme: "retired-release" })}
        onChange={() => null}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    const row = view.getByTestId("default-factory-repo-acme")
    expect(row.textContent).toContain("Factory unavailable")
    expect(await optionsOf(view, "Default factory for acme")).toContain(
      "retired-releaseNot available",
    )
  })

  test("a repository factory named like a built-in says where each comes from", async () => {
    const list = mock(async (projectId: string) => ({
      checkoutId: "",
      factories:
        projectId === "builtin"
          ? BUILTINS
          : [entry({ id: "local-standard", name: "Standard" }), ...ACME],
      defaultFactory: "ql/standard",
    }))
    const view = rtl.render(
      <InteractionTab
        config={withPins({ acme: "local-standard" })}
        onChange={() => null}
        api={api}
        factoryApi={{ list }}
      />,
    )
    await settle()
    // The repository's own Standard is not the default, though it shares the name.
    expect(view.getByTestId("default-factory-repo-acme").textContent).not.toContain(
      "Same as the default",
    )
    expect(await optionsOf(view, "Default factory for acme")).toEqual([
      "StandardBuilt-inCurrent default",
      "Hotfix",
      "StandardThis repository's",
      "delivery",
    ])
  })

  test("thirteen repositories following the default are one line; many pins page by six behind a filter", async () => {
    const thirteen = many(13)
    const listMany = async () => ({
      checkoutId: "",
      factories: BUILTINS,
      defaultFactory: "ql/standard",
    })
    const follow = rtl.render(
      <InteractionTab
        config={DEFAULT_CONFIG}
        onChange={() => null}
        api={{ projects: async () => thirteen } as never}
        factoryApi={{ list: listMany }}
      />,
    )
    await settle()
    expect(count(follow)).toBe("13 repositories follow Standard.")
    expect(follow.container.querySelectorAll(".q-dfo-item")).toHaveLength(0)
    expect(follow.queryByRole("searchbox", { name: "Filter overrides" })).toBeNull()
    rtl.cleanup()

    const pins = Object.fromEntries(thirteen.map((project) => [project.id, "ql/hotfix"]))
    const view = rtl.render(
      <InteractionTab
        config={withPins(pins)}
        onChange={() => null}
        api={{ projects: async () => thirteen } as never}
        factoryApi={{ list: listMany }}
      />,
    )
    await settle()
    expect(count(view)).toBe("Every repository has its own default.")
    expect((view.getByRole("button", { name: "Add override" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(pinned(view)).toHaveLength(6)
    expect(view.getByRole("navigation", { name: "Override pages" }).textContent).toContain(
      "1–6 of 13",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Next page" }))
    rtl.fireEvent.click(view.getByRole("button", { name: "Next page" }))
    expect(pinned(view)).toEqual(["repo-13"])
    expect((view.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    rtl.fireEvent.change(view.getByRole("searchbox", { name: "Filter overrides" }), {
      target: { value: "repo-1" },
    })
    expect(pinned(view)).toEqual(["repo-01", "repo-10", "repo-11", "repo-12", "repo-13"])
    expect(view.queryByRole("navigation", { name: "Override pages" })).toBeNull()
    rtl.fireEvent.change(view.getByRole("searchbox", { name: "Filter overrides" }), {
      target: { value: "nothing" },
    })
    expect(view.getByText("No overrides match “nothing”.")).toBeTruthy()
  })

  test("two repositories with one name show their folders", async () => {
    const twins = [
      { id: "a", name: "api", paths: ["/work/one/api"], lastSeen: 2 },
      { id: "b", name: "api", paths: ["/work/two/api"], lastSeen: 1 },
    ]
    const view = rtl.render(
      <InteractionTab
        config={withPins({ a: "ql/hotfix", b: "ql/hotfix" })}
        onChange={() => null}
        api={{ projects: async () => twins } as never}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    const paths = [...view.container.querySelectorAll(".q-dfo-item .q-dfo-path")].map(
      (node) => node.textContent,
    )
    expect(paths).toEqual(["/work/one/api", "/work/two/api"])
  })

  test("no repositories: the count says so and Add override waits; a failed read offers Retry", async () => {
    const none = rtl.render(
      <InteractionTab
        config={DEFAULT_CONFIG}
        onChange={() => null}
        api={{ projects: async () => [] } as never}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    expect(count(none)).toBe("No repositories yet.")
    expect((none.getByRole("button", { name: "Add override" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    rtl.cleanup()

    let fail = true
    const flaky = {
      projects: async () => {
        if (fail) throw new Error("offline")
        return PROJECTS
      },
    } as never
    const view = rtl.render(
      <InteractionTab
        config={DEFAULT_CONFIG}
        onChange={() => null}
        api={flaky}
        factoryApi={factoryApi()}
      />,
    )
    expect(count(view)).toBe("Reading your repositories…")
    expect((await view.findByTestId("default-factory-load-error")).textContent).toContain("offline")
    fail = false
    rtl.fireEvent.click(view.getByRole("button", { name: "Retry" }))
    await rtl.waitFor(() => expect(count(view)).toBe("2 repositories follow Standard."))
  })
})

describe("Add override", () => {
  const body = () => rtl.within(document.body)

  test("find a repository, choose its factory, save once; a refusal keeps both choices; focus returns to Add override", async () => {
    let refuse: string | null = "Select a registered checkout for this factory."
    const patches: unknown[] = []
    const onChange = mock(async (patch: unknown) => {
      patches.push(patch)
      await new Promise((resolve) => setTimeout(resolve, 5))
      return refuse
    })
    const view = rtl.render(
      <InteractionTab
        config={DEFAULT_CONFIG}
        onChange={onChange}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    const add = view.getByRole("button", { name: "Add override" })
    rtl.fireEvent.click(add)
    const dialog = await body().findByTestId("add-override-dialog")
    expect(body().getByRole("heading", { name: "Add repository override" })).toBeTruthy()
    const find = rtl.within(dialog).getByRole("searchbox", { name: "Repository" })
    await rtl.waitFor(() => expect(document.activeElement).toBe(find))
    // Both repositories follow the default; the search narrows them by name or folder.
    expect(
      rtl
        .within(dialog)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["ACacme/code/acme", "SIsite/code/site", "Cancel"])
    rtl.fireEvent.change(find, { target: { value: "/code/ac" } })
    expect(dialog.querySelectorAll(".q-dfo-candidate")).toHaveLength(1)
    rtl.fireEvent.change(find, { target: { value: "" } })
    // Arrows move through the repositories; up from the first returns to the search.
    rtl.fireEvent.keyDown(find, { key: "ArrowDown" })
    const first = body().getByTestId("override-candidate-acme")
    expect(document.activeElement).toBe(first)
    rtl.fireEvent.keyDown(first, { key: "ArrowDown" })
    expect(document.activeElement).toBe(body().getByTestId("override-candidate-site"))
    rtl.fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" })
    rtl.fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" })
    expect(document.activeElement).toBe(find)
    // Enter takes the first match.
    rtl.fireEvent.change(find, { target: { value: "acm" } })
    rtl.fireEvent.keyDown(find, { key: "Enter" })
    const chosen = await body().findByTestId("override-chosen")
    expect(chosen.textContent).toContain("acme")
    expect(chosen.textContent).toContain("/code/acme")
    const save = () =>
      body().getByRole("button", { name: /Save override|Saving/ }) as HTMLButtonElement
    expect(save().disabled).toBe(true)
    expect(dialog.textContent).toContain("keeps this factory when the computer's default changes")
    await settle()
    expect(await optionsOf(view, "Factory")).toEqual([
      "StandardCurrent default",
      "Hotfix",
      "delivery",
    ])
    await pick(view, "Factory", "delivery")
    expect(save().disabled).toBe(false)
    rtl.fireEvent.click(save())
    // A second press while saving sends nothing more.
    rtl.fireEvent.click(save())
    expect((await body().findByTestId("add-override-error")).textContent).toContain(
      "registered checkout",
    )
    expect(patches).toEqual([{ defaultFactory: { projects: { acme: "delivery" } } }])
    expect(body().getByRole("combobox", { name: "Factory" }).textContent).toContain("delivery")
    expect(body().getByTestId("override-chosen").textContent).toContain("acme")

    refuse = null
    rtl.fireEvent.click(save())
    await rtl.waitFor(() => expect(body().queryByTestId("add-override-dialog")).toBeNull())
    expect(patches).toHaveLength(2)
    await rtl.waitFor(() => expect(document.activeElement).toBe(add))
    expect(pinned(view)).toEqual(["acme"])
    expect(view.getByTestId("overrides-count").textContent).toBe("1 repository follows Standard.")
  })

  test("Change repository goes back to the search; Escape and Cancel close without saving", async () => {
    const onChange = mock(async () => null)
    const view = rtl.render(
      <InteractionTab
        config={DEFAULT_CONFIG}
        onChange={onChange}
        api={api}
        factoryApi={factoryApi()}
      />,
    )
    await settle()
    const add = view.getByRole("button", { name: "Add override" })
    rtl.fireEvent.click(add)
    const dialog = await body().findByTestId("add-override-dialog")
    rtl.fireEvent.click(body().getByTestId("override-candidate-site"))
    await body().findByTestId("override-chosen")
    rtl.fireEvent.click(body().getByRole("button", { name: "Change repository" }))
    const find = await rtl.within(dialog).findByRole("searchbox", { name: "Repository" })
    await rtl.waitFor(() => expect(document.activeElement).toBe(find))
    rtl.fireEvent.keyDown(find, { key: "Escape" })
    await rtl.waitFor(() => expect(body().queryByTestId("add-override-dialog")).toBeNull())
    rtl.fireEvent.click(add)
    await body().findByTestId("add-override-dialog")
    // A new opening starts at the search again.
    expect(body().queryByTestId("override-chosen")).toBeNull()
    rtl.fireEvent.click(body().getByRole("button", { name: "Cancel" }))
    await rtl.waitFor(() => expect(body().queryByTestId("add-override-dialog")).toBeNull())
    expect(onChange).not.toHaveBeenCalled()
  })
})

const pinned = (view: ReturnType<typeof rtl.render>) =>
  [...view.container.querySelectorAll(".q-dfo-item .q-dft-name")].map((node) => node.textContent)

describe("Webhooks › Open watcher", () => {
  test("a discovered automation opens its Automations tab, the current project searched first", async () => {
    const list = mock(async (projectId: string) => ({
      checkoutId: "",
      factories: projectId === "acme" ? ACME : [entry({ id: "delivery" })],
      defaultFactory: "ql/standard",
    }))
    expect(await findWatcher({ list }, ["site", "acme"])).toEqual({
      href: "#/factories/pr-watcher?project=acme&tab=automations",
      label: "Open watcher",
    })
    expect(list.mock.calls.map(([id]) => id)).toEqual(["site", "acme"])
  })

  test("with none, Set up a watcher opens the project's directory, never another blueprint", async () => {
    const list = async () => ({
      checkoutId: "",
      factories: [entry({ id: "ql/standard", builtIn: true })],
      defaultFactory: "ql/standard",
    })
    expect(await findWatcher({ list }, ["site"])).toEqual({
      href: "#/factories?scope=site",
      label: "Set up a watcher",
    })
    const failing = async () => {
      throw new Error("offline")
    }
    expect(await findWatcher({ list: failing }, ["site"])).toEqual({
      href: "#/factories?scope=site",
      label: "Set up a watcher",
    })
    expect((await findWatcher({ list }, [])).href).toBe("#/factories")
  })

  test("the page's link follows what the factory API finds", async () => {
    const view = rtl.render(
      <WebhooksTab
        api={{ projects: async () => PROJECTS } as never}
        onCopy={() => {}}
        factoryApi={factoryApi()}
      />,
    )
    const link = await view.findByTestId("webhooks-watcher-link")
    expect(link.textContent).toBe("Open watcher")
    expect(link.getAttribute("href")).toBe("#/factories/pr-watcher?project=acme&tab=automations")
  })
})

describe("a new outbound webhook starts minimal", () => {
  const reply = {
    events: ["task.created", "task.shipped"],
    projects: [
      { id: "acme", name: "acme" },
      { id: "site", name: "site" },
    ],
  }

  test("no event, the current project alone, and every project only by choice", () => {
    const fresh = startingScope(null, reply, "site")
    expect([...fresh.events]).toEqual([])
    expect(fresh.scope).toBe("some")
    expect([...fresh.chosen]).toEqual(["site"])
    expect([...startingScope(null, reply).chosen]).toEqual([])
    expect([...startingScope(null, reply, "gone").chosen]).toEqual([])
    expect([
      ...startingScope(null, { ...reply, projects: reply.projects.slice(0, 1) }).chosen,
    ]).toEqual(["acme"])
    expect(scopeSummary(reply, fresh.events, fresh.scope, fresh.chosen)).toBe("No event yet · site")
    expect(scopeSummary(reply, new Set(reply.events), "all", new Set())).toBe(
      "All events · All projects",
    )
  })

  test("an edited one shows what it holds", () => {
    const editing = {
      id: "au_1",
      kind: "url" as const,
      target: "https://x.test",
      events: "all" as const,
      projects: "all" as const,
      on: true,
      created: 0,
      last: null,
      failing: null,
    }
    const start = startingScope(editing, reply, "site")
    expect(start.scope).toBe("all")
    expect(start.events.size).toBe(2)
  })
})

describe("the sidebar's Factory filter", () => {
  const classic = summary({
    id: "a~classic",
    project: "a",
    projectName: "alpha",
    title: "Classic task",
  })
  const standard = summary({
    id: "a~std",
    project: "a",
    projectName: "alpha",
    title: "Standard task",
    factory: { id: "ql/standard", name: "Standard", runId: "r1" },
  })
  const deliveryA = summary({
    id: "a~del",
    project: "a",
    projectName: "alpha",
    title: "Alpha delivery",
    factory: { id: "delivery", name: "delivery", runId: "r2" },
  })
  const deliveryB = summary({
    id: "b~del",
    project: "b",
    projectName: "beta",
    title: "Beta delivery",
    factory: { id: "delivery", name: "delivery", runId: "r3" },
  })
  const tasks: TaskSummary[] = [classic, standard, deliveryA, deliveryB]

  test("a task without a factory is Classic, never Standard; repository factories are keyed by project", () => {
    expect(taskFactoryKey(classic)).toBe(CLASSIC_FACTORY)
    expect(matchesFactory(classic, "ql/standard")).toBe(false)
    expect(matchesFactory(standard, "ql/standard")).toBe(true)
    expect(matchesFactory(classic, CLASSIC_FACTORY)).toBe(true)
    expect(taskFactoryKey(deliveryA)).toBe("a::delivery")
    expect(matchesFactory(deliveryB, "a::delivery")).toBe(false)
    // An older saved filter with a bare ID still finds both.
    expect(matchesFactory(deliveryB, "delivery")).toBe(true)
    expect(factoryOptions(tasks, "")).toEqual([
      { id: "ql/standard", name: "Standard" },
      { id: "a::delivery", name: "delivery · alpha" },
      { id: "b::delivery", name: "delivery · beta" },
      { id: CLASSIC_FACTORY, name: "Classic" },
    ])
    // Standard and Classic are two options; one kind alone leaves nothing to filter by.
    expect(factoryOptions([classic, standard], "")).toEqual([
      { id: "ql/standard", name: "Standard" },
      { id: CLASSIC_FACTORY, name: "Classic" },
    ])
    expect(factoryOptions([classic], "")).toEqual([])
    expect(factoryOptions([standard], "")).toEqual([])
  })

  test("the filter narrows the lists by status and by project", () => {
    const lists = (factory: string) =>
      deriveSidebarLists({
        tasks,
        looks: { order: [], projects: {} },
        filter: { need: "", agent: "", project: "", factory },
        activity: "any",
        byProject: false,
        query: "",
        openId: null,
        now: Date.now(),
        interaction: true,
        attentionShell: undefined as never,
        managed: undefined as never,
        factsOf: () => ({ id: "a", label: "alpha", letters: "AL", color: "slate", folder: "" }),
      })
    const ids = (factory: string) =>
      lists(factory)
        .listShell.all.map((task) => task.id)
        .sort()
    expect(ids("ql/standard")).toEqual(["a~std"])
    expect(ids(CLASSIC_FACTORY)).toEqual(["a~classic"])
    expect(ids("b::delivery")).toEqual(["b~del"])
    const view = projectView({
      tasks,
      projects: [],
      looks: { order: [], projects: {} },
      filter: { need: "", agent: "", project: "", factory: "ql/standard" },
      folded: new Set(),
      doneOpen: new Set(),
      openId: null,
      now: Date.now(),
      query: "",
      managed: undefined,
      activity: "any",
    })
    expect(view.groups.flatMap((group) => group.rows.map((row) => row.task.id))).toEqual(["a~std"])
  })
})

test("the welcome names the factory that runs the first task", () => {
  const view = rtl.render(<FirstRun />)
  expect(view.getByTestId("first-factory").textContent).toBe(
    "Standard runs your first task. Choose another factory when your project needs it.",
  )
  const flow = view.getByTestId("flow-strip")
  expect(
    flow.compareDocumentPosition(view.getByTestId("first-factory")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})
