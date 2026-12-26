// Settings › About in the one-column style: every section is a `.q-sgs` column of
// groups with a header bar (the status on its right), each row a label with its one-line hint and the
// control on the right.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { UpdateInfo } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { Settings } = await import("../../src/ui/Settings.tsx")

type Api = import("../../src/ui/api.ts").Api
type Updates = import("../../src/ui/Updates.tsx").Updates

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

function show(props: Partial<Parameters<typeof Settings>[0]> = {}) {
  return rtl.render(
    <Settings
      config={DEFAULT_CONFIG}
      identity={null}
      onChange={() => {}}
      subagents={[]}
      inApp
      {...props}
    />,
  )
}

/** The panel's one column, and the groups in it. */
function column(view: ReturnType<typeof show>) {
  const columns = view.container.querySelectorAll(".q-sbody > .q-sgs")
  expect(columns).toHaveLength(1)
  return columns[0] as HTMLElement
}

const titles = (root: HTMLElement) =>
  Array.from(root.querySelectorAll(".q-sg > .q-sg-h h2")).map((h) => h.textContent)

test("a search for the open catalogue finds its row in About", async () => {
  const { findSettings } = await import("../../src/ui/settings/sections.ts")
  const hit = findSettings("Open factories")[0]
  expect(hit?.section.id).toBe("about")
  expect(hit?.rows).toEqual(["Open factories"])
})

describe("About", () => {
  const updates = (patch: Partial<UpdateInfo> = {}): Updates => ({
    info: {
      current: "12.0.0-beta.13",
      available: null,
      notes: "### Fixed\n\n- A fix.",
      downloaded: false,
      checkedAt: new Date(2026, 9, 4, 9, 12).getTime(),
      state: "idle",
      later: false,
      managed: true,
      ...patch,
    },
    line: null,
    sheet: null,
    restart: mock(() => {}),
    check: mock(() => {}),
    checking: false,
    checkStalled: false,
    openSheet: mock(() => {}),
  })
  const api = {
    releases: async () => [
      { version: "12.0.0-beta.13", label: "12.0.0-beta.13", notes: "### Fixed\n\n- A fix." },
      { version: "12.0.0-beta.12", label: "12.0.0-beta.12", notes: "### Fixed\n\n- Older." },
    ],
  } as unknown as Api

  test("the version titles its group; the update line and its button are one row", async () => {
    const view = show({ tab: "about", api, updates: updates() })
    await view.findByRole("button", { name: /Earlier releases/ })
    const root = column(view)
    expect(titles(root)).toEqual([
      "QualityLayer 12.0.0-beta.13",
      "Source and author",
      "What's new in 12.0.0-beta.13",
      "Help",
      "What leaves this computer",
    ])
    // the status is the group's header; "Check for updates" and its button are one row, the channel next
    expect(root.querySelector(".q-sg-end")?.textContent).toMatch(
      /^Up to date · checked .* at 09:12$/,
    )
    const row = Array.from(root.querySelectorAll(".q-sr")).find(
      (r) => r.querySelector(".q-sr-n")?.textContent === "Check for updates",
    )
    expect(row?.querySelector(".q-sr-c button")?.textContent).toBe("Check now")
    expect(row?.nextElementSibling?.querySelector(".q-sr-n")?.textContent).toBe("Update channel")
    expect(root.querySelector(".q-set, .q-card-h")).toBeNull()
  })

  test("Help: the docs and the tour are row controls, then Open issue opens a prefilled GitHub issue", () => {
    const view = show({ tab: "about", api: undefined, updates: updates() })
    const rows = view.getByTestId("about-help").querySelectorAll(".q-sr")
    expect(rows).toHaveLength(3)
    expect(rows[0]?.querySelector(".q-sr-c a")?.getAttribute("href")).toBe(
      "https://qualitylayer.dev/docs/",
    )
    expect(rows[1]?.querySelector(".q-sr-n")?.textContent).toBe("App tour")
    expect(rows[1]?.querySelector(".q-sr-c button")?.textContent).toMatch(
      /Replay tour|Continue tour/,
    )
    expect(rows[2]?.querySelector(".q-sr-n")?.textContent).toBe("Something wrong or a wish?")
    const open = view.getByTestId("about-open-issue")
    expect(open.textContent).toBe("Open issue")
    expect(open.getAttribute("href")).toStartWith(
      "https://github.com/maxritter/qualitylayer/issues/new?",
    )
    expect(rows[2]?.querySelector(".q-sr-d")?.textContent).toContain("GitHub issue")
    expect(view.queryByRole("button", { name: "Report…" })).toBeNull()
    // each row leads with its own icon: docs, the tour's route, the life buoy
    expect(
      Array.from(view.getByTestId("about-help").querySelectorAll(".q-sr-i svg")).map((svg) =>
        [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide"),
      ),
    ).toEqual(["lucide-book-open", "lucide-route", "lucide-life-buoy"])
  })

  test("What leaves this computer names every connection, each with when", () => {
    const view = show({ tab: "about", updates: updates() })
    const leaves = Array.from(view.getByTestId("privacy-disclosure").querySelectorAll(".q-sr"))
    expect(
      leaves.map((r) => [
        r.querySelector(".q-sr-n")?.textContent,
        r.querySelector(".q-sr-c")?.textContent,
      ]),
    ).toEqual([
      ["Your agents", "While you use them"],
      ["Git and tickets", "When a task uses them"],
      ["Dependency advisories", "When a check reads a lockfile"],
      ["Licence check", "Once a day"],
      ["Update checks", "Once an hour"],
      ["Tool downloads", "In Setup and after updates"],
      ["Shared links", "Only when you make a link"],
      ["Webhooks", "Only if you add one"],
      ["Your machines", "Only if you add one"],
      ["Issues you open", "When you open the link"],
      ["Usage events", "None"],
    ])
  })

  test("the advisories row follows Settings › General: osv.dev, or nothing sent with the local copy", () => {
    const row = (advisories: "online" | "local") => {
      const view = show({
        tab: "about",
        updates: updates(),
        config: {
          ...DEFAULT_CONFIG,
          securityScans: { ...DEFAULT_CONFIG.securityScans, advisories },
        },
      })
      const text = view.getByTestId("privacy-disclosure").textContent ?? ""
      rtl.cleanup()
      return text
    }
    expect(row("online")).toContain("To osv.dev: the package names and versions")
    expect(row("local")).not.toContain("osv.dev")
    expect(row("local")).toContain("No package names are sent.")
  })

  test("with no button to offer the row has no control cell", () => {
    const view = show({ tab: "about", updates: updates({ managed: false }) })
    const row = Array.from(view.container.querySelectorAll(".q-sr")).find(
      (r) => r.querySelector(".q-sr-n")?.textContent === "Check for updates",
    )
    expect(row).toBeDefined()
    expect(row?.querySelector(".q-sr-c")).toBeNull()
  })
})
