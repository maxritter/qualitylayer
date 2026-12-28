// Settings in the sidebar's place: Back, a search and the local sections with their icons; the page
// beside it names its section with one lead line, and every group on it has a header.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { Identity, UpdateInfo } from "../../src/ui/api.ts"
import { createDemoMemory } from "../../src/ui/demo/memory.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { SettingsNav, versionLine } = await import("../../src/ui/settings/SettingsNav.tsx")
const { SECTIONS, findSettings, sectionOf } = await import("../../src/ui/settings/sections.ts")
const { askReveal, takeReveal } = await import("../../src/ui/settings/reveal.ts")
const { ROW_ALIASES, WHATS_NEW } = await import("../../src/ui/settings/sections.ts")
const { Settings } = await import("../../src/ui/Settings.tsx")

type Api = import("../../src/ui/api.ts").Api

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

// Three runs (Max, 5 November 2026): how the work runs, how the App behaves for you, your account.
// Permissions (formerly Component trust) is found by the search and opened by links, not listed.
const LABELS = [
  "General",
  "Agents",
  "Models",
  "Sessions",
  "Machines",
  "Memory",
  "Git and editor",
  "Sharing",
  "Webhooks",
  "Notifications",
  "Appearance",
  "Usage",
  "Licence",
  "About",
]

function nav(props: Partial<Parameters<typeof SettingsNav>[0]> = {}) {
  const onGo = mock((_tab: string) => {})
  const onBack = mock(() => {})
  const view = rtl.render(
    <SettingsNav
      tab="general"
      onGo={onGo}
      onBack={onBack}
      status="12.0.0 · up to date"
      {...props}
    />,
  )
  return { view, onGo, onBack }
}

const items = (view: ReturnType<typeof nav>["view"]) =>
  rtl.within(view.getByRole("navigation", { name: "Settings sections" })).queryAllByRole("button")

describe("the Settings sidebar", () => {
  test("Back, a search, the local sections in order, and no Team workspace", () => {
    const { view } = nav()
    expect(view.getByRole("button", { name: "Back" })).toBeTruthy()
    expect(view.getByRole("searchbox", { name: "Find a setting" })).toBeTruthy()
    expect(items(view).map((item) => item.textContent)).toEqual(LABELS)
    expect(SECTIONS.filter((section) => !section.unlisted).map((section) => section.label)).toEqual(
      LABELS,
    )
    expect(SECTIONS.filter((section) => section.unlisted).map((s) => s.label)).toEqual([
      "Permissions",
    ])
    // A thin rule ends each run while nothing is searched.
    expect(view.container.querySelectorAll(".q-set-sep")).toHaveLength(2)
    expect(
      Array.from(view.container.querySelectorAll(".q-set-sep")).map(
        (rule) => rule.previousElementSibling?.textContent,
      ),
    ).toEqual(["Git and editor", "Appearance"])
    // General leads with the sliders mark (Max, 21 December 2026).
    expect(items(view)[0]?.querySelector("svg")?.getAttribute("class")).toContain(
      "lucide-sliders-horizontal",
    )
    for (const item of items(view)) expect(item.querySelector("svg")).not.toBeNull()
    expect(view.container.textContent).not.toMatch(/Shortcuts|Teams/)
  })

  test("the section on show is the current page; a pick or Back says so", () => {
    const { view, onGo, onBack } = nav({ tab: "usage" })
    const current = items(view).filter((item) => item.getAttribute("aria-current") === "page")
    expect(current.map((item) => item.textContent)).toEqual(["Usage"])
    rtl.fireEvent.click(view.getByRole("button", { name: "About" }))
    expect(onGo).toHaveBeenCalledWith("about")
    rtl.fireEvent.click(view.getByRole("button", { name: "Back" }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  test("an unknown section is General, and legacy aliases still resolve", () => {
    expect(sectionOf("nonsense").id).toBe("general")
    expect(sectionOf(undefined).id).toBe("general")
    for (const old of ["interaction", "workflow", "reviews", "defaults"])
      expect(sectionOf(old).id).toBe("general")
    for (const old of ["trust", "component-trust", "permissions"])
      expect(sectionOf(old).label).toBe("Permissions")
    expect(sectionOf("automations").id).toBe("webhooks")
    expect(sectionOf("source").label).toBe("Git and editor")
  })

  test("Permissions is found by its name and its former words, and is current while open", () => {
    for (const term of ["permissions", "component trust", "trust", "revoke", "digest", "grants"])
      expect(findSettings(term)[0]?.section.id, term).toBe("permissions")
    for (const term of ["interaction", "workflow", "repository overrides", "follow default"])
      expect(findSettings(term)[0]?.section.id, term).toBe("general")
    // Open, it has no row of its own to mark: the list shows the listed sections only.
    const { view } = nav({ tab: "permissions" })
    expect(items(view).map((item) => item.textContent)).toEqual(LABELS)
    expect(items(view).some((item) => item.getAttribute("aria-current") === "page")).toBe(false)
  })

  test("the version line is the foot and opens About; About itself has no such line", () => {
    const { view, onGo } = nav({ status: "12.1.0-beta.3 · Beta" })
    rtl.fireEvent.click(view.getByRole("button", { name: "12.1.0-beta.3 · Beta" }))
    expect(onGo).toHaveBeenCalledWith("about")
    rtl.cleanup()
    expect(nav({ tab: "about" }).view.queryByRole("button", { name: /up to date/ })).toBeNull()
  })

  test("Tab goes Back, the search, each section and the version, in that order", () => {
    const { view } = nav()
    const order = Array.from(view.container.querySelectorAll<HTMLElement>("button, input, a[href]"))
    expect(order.map((el) => el.getAttribute("aria-label") ?? el.textContent)).toEqual([
      "Back",
      "Find a setting",
      ...LABELS,
      "12.0.0 · up to date",
    ])
    // nothing jumps the queue
    expect(order.every((el) => el.tabIndex === 0)).toBe(true)
  })

  test("the arrow keys move between sections; Home and End reach the first and the last", () => {
    const { view } = nav()
    const list = items(view) as HTMLElement[]
    const [first, second] = list as [HTMLElement, HTMLElement]
    const last = list.at(-1) as HTMLElement
    first.focus()
    rtl.fireEvent.keyDown(first, { key: "ArrowDown" })
    expect(document.activeElement === second).toBe(true)
    rtl.fireEvent.keyDown(second, { key: "ArrowUp" })
    expect(document.activeElement === first).toBe(true)
    rtl.fireEvent.keyDown(first, { key: "End" })
    expect(document.activeElement === last).toBe(true)
    rtl.fireEvent.keyDown(last, { key: "Home" })
    expect(document.activeElement === first).toBe(true)
  })

  test("the search finds a section by its name, by what it holds, and a row by its label", () => {
    const { view, onGo } = nav()
    const search = view.getByRole("searchbox", { name: "Find a setting" })
    rtl.fireEvent.change(search, { target: { value: "quit" } })
    expect(items(view).map((item) => item.textContent)).toEqual([
      "Sessions",
      "When you quit the App",
    ])
    // a row opens its section and asks for the row to be shown
    rtl.fireEvent.click(view.getByRole("button", { name: "When you quit the App" }))
    expect(onGo).toHaveBeenCalledWith("sessions")
    expect(takeReveal("sessions")).toBe("When you quit the App")
    expect(takeReveal("sessions")).toBeNull()

    rtl.fireEvent.change(search, { target: { value: "licence" } })
    expect(items(view)[0]?.textContent).toBe("Licence")
    rtl.fireEvent.change(search, { target: { value: "cursor" } })
    expect(items(view).map((item) => item.textContent)).toContain("Agents")
    rtl.fireEvent.change(search, { target: { value: "sound" } })
    expect(items(view).map((item) => item.textContent)).toContain("Notifications")
    expect(items(view).map((item) => item.textContent)).toContain("Play a sound with it")
    rtl.fireEvent.change(search, { target: { value: "zzz" } })
    expect(items(view)).toHaveLength(0)
    expect(view.getByText(/No setting matches/)).toBeTruthy()
  })

  test("Enter opens the first result and Escape clears the search", () => {
    const { view, onGo } = nav()
    const search = view.getByRole("searchbox", { name: "Find a setting" }) as HTMLInputElement
    rtl.fireEvent.change(search, { target: { value: "sound" } })
    rtl.fireEvent.keyDown(search, { key: "Enter" })
    expect(onGo).toHaveBeenCalledWith("notifications")
    rtl.fireEvent.keyDown(search, { key: "Escape" })
    expect(search.value).toBe("")
    expect(items(view)).toHaveLength(LABELS.length)
  })

  test("ArrowDown from the search moves into the results", () => {
    const { view } = nav()
    const search = view.getByRole("searchbox", { name: "Find a setting" })
    search.focus()
    rtl.fireEvent.keyDown(search, { key: "ArrowDown" })
    expect(document.activeElement === items(view)[0]).toBe(true)
  })

  test("the search ranks the section or row a word names first", () => {
    const first = (query: string) => {
      const hit = findSettings(query)[0]
      return `${hit?.section.id}${hit?.rows[0] === undefined ? "" : ` › ${hit.rows[0]}`}`
    }
    expect(sectionOf("team").id).toBe("general")
    expect(first("update")).toBe("about › Check for updates")
    expect(first("updates")).toBe("about › Check for updates")
    expect(first("machines")).toBe("machines")
    expect(first("open factories")).toBe("about › Open factories")
    for (const word of ["billing", "licence", "license", "invoice", "trial", "subscription"])
      expect(first(word), word).toStartWith("licence")
    expect(first("licence key")).toBe("licence › Licence key")
    expect(findSettings("fair source")).toEqual([])
    expect(first("browser notifications")).toBe("notifications › Tell me when a task needs me")
  })

  test("a model's name and the words mode and dark find their section", () => {
    expect(findSettings("opus").map((hit) => hit.section.id)).toEqual(["models"])
    expect(findSettings("codex models")[0]?.section.id).toBe("models")
    expect(findSettings("reviewer models")[0]?.section.id).toBe("models")
    expect(findSettings("conversation").map((hit) => hit.section.id)).toEqual(["appearance"])
    expect(findSettings("extra arguments").map((hit) => hit.section.id)).toEqual(["agents"])
    expect(findSettings("another agent").map((hit) => hit.section.id)).toEqual(["agents"])
    expect(findSettings("default permission").map((hit) => hit.section.id)).toEqual(["agents"])
    expect(findSettings("dark mode")[0]?.section.id).toBe("appearance")
    expect(findSettings("mode").map((hit) => hit.section.id)).toEqual(
      expect.arrayContaining(["agents", "appearance"]),
    )
  })

  test("findSettings: every word has to match, and no query finds nothing to narrow", () => {
    expect(findSettings("").map((hit) => hit.section.id)).toEqual(
      SECTIONS.filter((s) => !s.unlisted).map((s) => s.id),
    )
    expect(findSettings("pull request").map((hit) => hit.section.id)).toEqual(["source"])
    expect(findSettings("second opinion").map((hit) => hit.section.id)).toContain("models")
    expect(findSettings("qqq")).toEqual([])
  })
})

describe("the version line", () => {
  const info = (patch: Partial<UpdateInfo> = {}): UpdateInfo => ({
    current: "12.0.0.409614",
    available: null,
    notes: null,
    downloaded: false,
    checkedAt: null,
    state: "idle",
    later: false,
    managed: true,
    ...patch,
  })
  test("the release, with up to date, ready or the channel", () => {
    expect(versionLine(info(), "stable", "12.0.0")).toBe("12.0.0 · up to date")
    expect(versionLine(info({ current: "12.1.0-beta.3.409614" }), "beta", "x")).toBe(
      "12.1.0-beta.3 · Beta",
    )
    expect(versionLine(info({ available: "12.0.1" }), "stable", "12.0.0")).toBe("12.0.1 is ready")
    expect(versionLine(null, "stable", "12.0.0")).toBe("12.0.0")
    expect(versionLine(info({ withheld: { version: "12.1.0", until: 0 } }), "stable", "x")).toBe(
      "12.0.0 · 12.1.0 is out",
    )
    expect(versionLine(null, "stable", undefined)).toBe("")
  })
})

const IDENTITY: Identity = { name: "Sam", version: "16.0.0" }
const API = {
  slack: async () => ({ connected: false as const }),
  email: async () => ({
    on: true,
    you: { email: false, bouncedAt: null, channel: "app" as const },
  }),
  teamGroups: async () => ({ groups: [], mine: [] }),
  teamTasks: async () => [],
  instructions: async () => ({ text: "", updated: 0 }),
  agentHealth: async () => [],
  releases: async () => [],
  // About › Server draws only when the server can say its port and restart.
  serverPort: async () => ({ port: 41888, wanted: 41888, from: "setting", ignored: null }),
  restartServer: async () => ({ port: 41888, wanted: 41888, url: "http://127.0.0.1:41888" }),
  memory: createDemoMemory(() => {}),
  // Automations: none yet, so its page shows the group, the command row and the docs row.
  automations: {
    list: async () => ({ automations: [], events: [], projects: [] }),
    deliveries: async () => [],
  },
} as unknown as Api

function page(tab: string) {
  return rtl.render(
    <Settings
      config={{
        ...DEFAULT_CONFIG,
        securityScans: { ...DEFAULT_CONFIG.securityScans, enabled: true },
      }}
      identity={IDENTITY}
      licence={{ state: "active", tier: "solo", updates: { until: Date.now() + 1, covered: true } }}
      onLicenceKey={async () => {}}
      tab={tab}
      onChange={() => {}}
      subagents={[]}
      api={API}
      inApp
    />,
  )
}

describe("the Settings page", () => {
  for (const section of SECTIONS) {
    test(`${section.label}: its name, one lead line, no tab rail, and a header on every group`, async () => {
      const view = page(section.id)
      expect(view.getByRole("heading", { level: 1 }).textContent).toBe(section.label)
      expect(view.getByTestId("settings-lead").textContent).toBe(section.lead)
      expect(view.queryByRole("tablist")).toBeNull()
      expect(view.queryByRole("tab")).toBeNull()
      // let a section's own reads settle before looking at its groups
      await rtl.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      const groups = Array.from(view.container.querySelectorAll(".q-sg"))
      expect(groups.length).toBeGreaterThan(0)
      for (const group of groups) {
        expect(group.querySelector(":scope > .q-sg-h > h2")?.textContent?.trim()).toBeTruthy()
      }
      expect(view.container.querySelector(".q-set, .q-card-h, .sc")).toBeNull()
      expect(view.container.textContent).not.toMatch(/Teams|Shortcuts/)
    })
  }

  test("every row the search lists is on its page, and every section is covered", async () => {
    for (const section of SECTIONS) {
      rtl.cleanup()
      const view = page(section.id)
      await rtl.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      const names = Array.from(view.container.querySelectorAll(".q-sr-n")).map(
        (el) => el.textContent?.trim() ?? "",
      )
      const groups = Array.from(view.container.querySelectorAll(".q-sg-h h2")).map(
        (el) => el.textContent?.trim() ?? "",
      )
      // a section with nothing listed has nothing but its empty row; one with rows lists them all
      if (section.rows.length === 0 && !section.groups) {
        expect(view.queryByTestId("section-empty"), section.label).not.toBeNull()
      }
      for (const row of section.rows) {
        const called = [row, ...(ROW_ALIASES[row] ?? [])]
        expect(
          names.some((name) => called.some((one) => name.startsWith(one))),
          `${section.label}: ${row}`,
        ).toBe(true)
      }
      for (const group of section.groups ?? []) {
        expect(
          groups.some((title) =>
            [group, ...(ROW_ALIASES[group] ?? [])].some((name) => title.startsWith(name)),
          ),
          `${section.label}: ${group}`,
        ).toBe(true)
      }
    }
  })

  test("What's new brings the notes into view, also while they are still loading", () => {
    const view = page("about")
    rtl.act(() => askReveal("about", WHATS_NEW))
    expect(view.container.querySelector("[data-found]")?.getAttribute("data-testid")).toBe(
      "about-new",
    )
  })

  test("a row asked for in the section already open is marked at once; one asked for elsewhere is dropped", async () => {
    const view = page("sessions")
    expect(view.container.querySelector(".q-sr[data-found]")).toBeNull()
    rtl.act(() => askReveal("sessions", "When you quit the App"))
    const found = view.container.querySelector(".q-sr[data-found] .q-sr-n")
    expect(found?.textContent?.trim()).toBe("When you quit the App")
    expect(takeReveal("sessions")).toBeNull()
    // a request for a section the person never reached must not fire when they get there later
    rtl.cleanup()
    askReveal("agents", "Show agent sessions as")
    const other = page("sessions")
    expect(other.container.querySelector("[data-found]")).toBeNull()
    rtl.cleanup()
    const agents = page("agents")
    await rtl.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    expect(agents.container.querySelector("[data-found]")).toBeNull()
  })
})
