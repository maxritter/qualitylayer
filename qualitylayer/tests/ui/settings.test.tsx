// Settings in four tabs (Settings 1a to 1d) and About (Updates 1f): what each tab holds, and what
// each says in its own words. The Team tab's groups, Slack and links are covered in views.test.tsx
// and slack-card.test.tsx.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { AGENT_NAMES, type NativeAgent } from "../../src/core/agents/ids.ts"
import { readConfig, refuseSettingsPatch, writeConfig } from "../../src/core/config.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { touchesProtectedSettings } from "../../src/core/run/contracts.ts"
import type { Release, UpdateInfo } from "../../src/ui/api.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { memCtx } from "../helpers/memCtx.ts"

const rtl: Rtl = await mountDom()
const { Settings } = await import("../../src/ui/Settings.tsx")
const { checkedWords } = await import("../../src/ui/settings/About.tsx")

type Api = import("../../src/ui/api.ts").Api
type Updates = import("../../src/ui/Updates.tsx").Updates

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const AGENT = (agent: NativeAgent, runnable = true) => ({
  agent,
  label: AGENT_NAMES[agent],
  file: "/home/u/settings",
  models: [],
  current: null,
  recommended: "x",
  effort: null,
  efforts: [],
  runnable,
})

const NOTES = [
  "### New",
  "",
  "- A second opinion runs by itself on a **risky Plan**.",
  "",
  "### Fixed",
  "",
  "- The App counts a task's changes when it was started from the Dock.",
  "",
  "### Good to know",
  "",
  "- Settings has fewer choices.",
].join("\n")

const RELEASES: Release[] = [
  { version: "12.0.0-beta.14", label: "12.0.0-beta.14", notes: NOTES },
  {
    version: "12.0.0-beta.13",
    label: "12.0.0-beta.13",
    notes: "### Fixed\n\n- Reopening the App no longer lands on Home.",
  },
  { version: "11.0.6", label: "11.0.6 (Pilot Shell)", notes: "### Fixed\n\n- A memory fix." },
]

function show(props: Partial<Parameters<typeof Settings>[0]> = {}) {
  return rtl.render(
    <Settings
      config={DEFAULT_CONFIG}
      identity={null}
      onChange={() => {}}
      subagents={[AGENT("claude-code"), AGENT("codex")]}
      inApp
      {...props}
    />,
  )
}

const card = (view: ReturnType<typeof show>, testid: string) => rtl.within(view.getByTestId(testid))

describe("opening a running session from Sessions", () => {
  test("a row with a task opens it, one without selects its run's window and stays on the page", async () => {
    const { RunProvider, useOptionalRuns } = await import("../../src/ui/run-context.tsx")
    const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
    const { createDemoSessions } = await import("../../src/ui/demo/sessions.ts")
    const adapter = createDemoRunAdapter("plan-ready")
    const runs = await adapter.list()
    const sessions = createDemoSessions().view(runs)
    // The row of the demo's task carries the demo run's id.
    const demoRun = runs[0]?.id ?? ""
    expect(sessions.sessions.find((row) => row.taskId === DEMO_TASK_ID)?.run).toBe(demoRun)
    const noTask = {
      ...(sessions.sessions[1] as (typeof sessions.sessions)[number]),
      run: demoRun,
    }
    function Selected() {
      return <span data-testid="selected-run">{useOptionalRuns()?.selected?.id ?? "none"}</span>
    }
    window.location.hash = "#/settings/sessions"
    const view = rtl.render(
      <RunProvider adapter={adapter}>
        <Selected />
        <Settings
          config={DEFAULT_CONFIG}
          identity={null}
          onChange={() => {}}
          tab="sessions"
          inApp
          api={
            {
              agentSessions: async () => ({ ...sessions, sessions: [noTask] }),
              stopIdle: async () => [],
            } as unknown as Api
          }
        />
      </RunProvider>,
    )
    await rtl.waitFor(() => view.getByRole("button", { name: noTask.task }))
    rtl.fireEvent.click(view.getByRole("button", { name: noTask.task }))
    expect(view.getByTestId("selected-run").textContent).toBe(demoRun)
    // No task: nothing to navigate to; the window is the run dock's to show.
    expect(window.location.hash).toBe("#/settings/sessions")
  })
})

describe("the page", () => {
  test("Agents has no launch-location row; launch profiles and permission defaults are absent", () => {
    const onChange = mock((_patch: unknown) => {})
    for (const tab of ["agents", "interaction", "sessions", "appearance"]) {
      rtl.cleanup()
      const view = show({ onChange, tab })
      expect(view.queryByTestId("planning-defaults")).toBeNull()
      expect(view.queryByTestId("build-defaults")).toBeNull()
      expect(view.queryByRole("combobox", { name: "Permissions" })).toBeNull()
      expect(view.queryByText("All agent profiles")).toBeNull()
      // New task and Start the build ask where the agent runs, and remember the last answer.
      expect(view.queryByText("Where agents run by default")).toBeNull()
      expect(view.queryByRole("radiogroup", { name: "Where agents run by default" })).toBeNull()
    }
    rtl.cleanup()
    const agents = show({ onChange, tab: "agents" })
    expect(agents.getByTestId("agent-health").hasAttribute("data-run-where")).toBe(false)
    rtl.cleanup()
    expect(show({ onChange, tab: "appearance" }).getByTestId("agent-appearance")).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })

  test("the remembered launch location stays in the config and does not change what Settings shows", () => {
    const config = { ...DEFAULT_CONFIG, runWhere: "terminal" as const }
    const appearance = show({ config, tab: "appearance" })
    expect(appearance.getByTestId("agent-appearance")).toBeTruthy()
    rtl.cleanup()
    const view = show({ config, tab: "sessions" })
    expect(view.queryByRole("radiogroup", { name: "Where agents run by default" })).toBeNull()
    expect(view.getByRole("combobox", { name: "When you quit the App" })).toBeTruthy()
    expect(view.getByRole("combobox", { name: "Who can type in a session" })).toBeTruthy()
    expect(view.queryByRole("combobox", { name: "Permissions" })).toBeNull()
  })

  test("there is no Other coding agents row; stored program and argument settings retain validation and literal strings", async () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({ onChange })
    expect(view.queryByRole("textbox", { name: "Another agent's program" })).toBeNull()
    expect(view.queryByRole("textbox", { name: "Another agent's arguments" })).toBeNull()
    expect(view.queryByText("Other coding agents")).toBeNull()
    expect(view.container.textContent).not.toContain("Use the same workflow in your terminal.")
    expect(onChange).not.toHaveBeenCalled()
    const patch = {
      otherAgent: { program: "/opt/agent tool", args: ["--flag", "two words", "$(literal)"] },
    }
    expect(refuseSettingsPatch(patch)).toBeNull()
    const { ctx } = memCtx()
    await writeConfig(ctx, patch)
    expect((await readConfig(ctx)).otherAgent).toEqual(patch.otherAgent)
    expect(refuseSettingsPatch({ otherAgent: { args: "agent --flag" } })).toContain("array")
    expect(refuseSettingsPatch({ otherAgent: { program: "agent\n--flag" } })).toContain(
      "control characters",
    )
    expect((await readConfig(ctx)).otherAgent).toEqual(patch.otherAgent)
  })
  test("the page names its section; it has no tab rail, and an unknown section is General", () => {
    const view = show({ tab: "nonsense" })
    expect(view.getByRole("heading", { level: 1 }).textContent).toBe("General")
    expect(view.getByTestId("settings-lead").textContent).toBe(
      "New tasks, your agent and security data on this computer.",
    )
    expect(view.queryByRole("tablist")).toBeNull()
    expect(view.queryByRole("button", { name: /Tasks/ })).toBeNull()
    // The old Workflow and Interaction links land on General.
    rtl.cleanup()
    expect(show({ tab: "workflow" }).getByRole("heading", { level: 1 }).textContent).toBe("General")
    rtl.cleanup()
    expect(show({ tab: "interaction" }).getByRole("heading", { level: 1 }).textContent).toBe(
      "General",
    )
    rtl.cleanup()
    expect(show({ tab: "about" }).getByRole("heading", { level: 1 }).textContent).toBe("About")
  })
})

describe("General (one column, App Model Settings › General)", () => {
  const rowNames = (group: Element) =>
    [...group.querySelectorAll(".q-sr-n")].map((node) => node.textContent?.trim())

  test("no Level: New tasks holds the computer's default factory, then Your agent starts with the offer", () => {
    const view = show({ api: { instructions: async () => ({ text: "", updated: 0 }) } as never })
    expect(view.queryByTestId("level-card")).toBeNull()
    expect(view.queryByRole("radiogroup", { name: "Level" })).toBeNull()
    const tasks = view.getByTestId("general-new-tasks")
    expect(tasks.querySelector("h2")?.textContent).toBe("New tasks")
    expect(rowNames(tasks)).toEqual(["Default for new tasks", "Repository overrides"])
    const group = view.getByTestId("in-your-agent")
    expect(group.querySelector("h2")?.textContent).toBe("Your agent")
    expect(rowNames(group)).toEqual([
      "Offer QualityLayer",
      "Your instructions",
      "Answer questions in",
      "Approve in",
      "Panel in Herdr",
    ])
  })

  test("New tasks leads and links to Standard's defaults; reviews, scans and the handover live there, not here", () => {
    const view = show()
    const order = ["general-new-tasks", "in-your-agent", "security-data-group"]
    const groups = order.map((id) => view.getByTestId(id))
    for (let i = 1; i < groups.length; i++)
      expect(
        (groups[i - 1] as HTMLElement).compareDocumentPosition(groups[i] as HTMLElement) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    expect(view.getByTestId("in-your-agent").parentElement?.className).toBe("q-sgs")
    // No "Workflow moved" banner above the groups: the link sits in the default's own row.
    expect(view.container.querySelector(".q-moved")).toBeNull()
    expect(view.container.textContent).not.toContain("live in Standard")
    const link = rtl
      .within(view.getByTestId("default-factory-row"))
      .getByRole("link", { name: "Customize Standard defaults" })
    // Standard is global: the link names no project.
    expect(link.getAttribute("href")).toBe("#/factories/ql%2Fstandard")
    for (const gone of [
      "reviews",
      "independent-review",
      "design-review",
      "second-opinion",
      "security-scans",
      "scan-each-change",
      "plan-reviewers",
    ])
      expect(view.queryByTestId(gone), gone).toBeNull()
    for (const row of ["Approval cadence", "After Plan approval", "Scan each change"])
      expect(view.queryByRole("radiogroup", { name: row }), row).toBeNull()
    expect(
      [...view.container.querySelectorAll("details.q-sg-more > summary")].map((s) => s.textContent),
    ).toEqual(["What each scan covers"])
  })

  test("every row of New tasks, Your agent and Security data carries its icon", () => {
    const view = show({ api: { instructions: async () => ({ text: "", updated: 0 }) } as never })
    const named = (label: string) =>
      [...view.container.querySelectorAll<HTMLElement>(".q-sr-n")].find((node) =>
        node.textContent?.startsWith(label),
      )
    for (const label of [
      "Default for new tasks",
      "Repository overrides",
      "Offer QualityLayer",
      "Your instructions",
      "Answer questions in",
      "Approve in",
      "Panel in Herdr",
      "Dependency advisories",
    ]) {
      const icon = named(label)?.querySelector(".q-sr-i svg")
      expect(icon, label).not.toBeNull()
      expect(icon?.classList.contains("lucide"), label).toBe(true)
    }
  })

  test("Security data: Dependency advisories defaults to osv.dev, Local copy keeps them on this computer", () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({ onChange })
    const group = view.getByTestId("security-data-group")
    expect(group.querySelector("h2")?.textContent).toBe("Security data")
    const advisories = rtl.within(view.getByTestId("dependency-advisories-choice"))
    expect(advisories.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "osv.dev",
      "Local copy",
    ])
    expect(advisories.getByRole("radio", { name: "osv.dev" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    expect(view.getByTestId("dependency-advisories").textContent).toContain(
      "Changed lockfile package names and versions are checked against osv.dev.",
    )
    rtl.fireEvent.click(advisories.getByRole("radio", { name: "Local copy" }))
    expect(onChange).toHaveBeenLastCalledWith({ securityScans: { advisories: "local" } })
    for (const call of onChange.mock.calls) {
      expect(refuseSettingsPatch(call[0])).toBeNull()
      expect(touchesProtectedSettings(call[0] as Record<string, unknown>)).toBe(false)
    }
    rtl.cleanup()
    const local = show({
      config: {
        ...DEFAULT_CONFIG,
        securityScans: { ...DEFAULT_CONFIG.securityScans, advisories: "local" },
      },
    })
    expect(local.getByTestId("dependency-advisories").textContent).toContain(
      "Checked on this computer; no package names are sent. Scans update the copy from Google's servers.",
    )
    expect(local.queryByTestId("advisories-local-missing")).toBeNull()
    rtl.cleanup()
    // A chosen local copy that is not on disk says so and offers osv.dev instead.
    const missing = show({
      onChange,
      localAdvisoryStatus: "missing",
      config: {
        ...DEFAULT_CONFIG,
        securityScans: { ...DEFAULT_CONFIG.securityScans, advisories: "local" },
      },
    })
    const alert = missing.getByTestId("advisories-local-missing")
    expect(alert.textContent).toContain("Local advisory database is missing.")
    rtl.fireEvent.click(rtl.within(alert).getByRole("button", { name: "Use osv.dev" }))
    expect(onChange).toHaveBeenLastCalledWith({ securityScans: { advisories: "online" } })
  })

  test("Your agent: where questions and approvals go, and the offer, each saved at once", () => {
    const onChange = mock((_patch: unknown) => {})
    const config = {
      ...DEFAULT_CONFIG,
      answers: "terminal" as const,
      approvals: "app" as const,
      answerPlaceChosen: true,
    }
    const view = show({ config, onChange })
    const group = card(view, "in-your-agent")
    expect(view.getByTestId("in-your-agent").querySelector("h2")?.textContent).toBe("Your agent")
    const chosen = (row: string) =>
      rtl
        .within(group.getByRole("radiogroup", { name: row }))
        .getAllByRole("radio")
        .filter((radio) => radio.getAttribute("aria-checked") === "true")
        .map((radio) => radio.textContent)
    expect(chosen("Answer questions in")).toEqual(["In my own agent"])
    expect(chosen("Approve in")).toEqual(["In the App"])
    // The wire value stays terminal; the choice names every place your own agent can be.
    expect(group.getAllByRole("radio", { name: "In my own agent" })[0]?.getAttribute("title")).toBe(
      "Your terminal, IDE or agent app: Claude Code, Antigravity, Codex, T3 Code, Orca…",
    )
    // Each place leads with its icon.
    for (const radio of group.getAllByRole("radio"))
      expect(radio.querySelector(".q-choice-i svg"), radio.textContent ?? "").not.toBeNull()
    rtl.fireEvent.click(
      rtl.within(group.getByRole("radiogroup", { name: "Approve in" })).getByRole("radio", {
        name: "In my own agent",
      }),
    )
    // The other row keeps what it shows: one pick never moves both.
    expect(onChange).toHaveBeenLastCalledWith({ approvals: "terminal", answers: "terminal" })
    rtl.fireEvent.click(
      card(view, "in-your-agent").getByRole("switch", { name: "Offer QualityLayer" }),
    )
    expect(onChange).toHaveBeenLastCalledWith({ offerWorkflow: false })
    rtl.fireEvent.click(group.getByRole("switch", { name: "Panel in Herdr" }))
    expect(onChange).toHaveBeenLastCalledWith({
      herdr: DEFAULT_CONFIG.herdr === "off" ? "on" : "off",
    })
    expect(view.queryByTestId("in-your-agent-unchosen")).toBeNull()
    // Approvals that follow the questions show the questions' place.
    rtl.cleanup()
    const following = show({ config: { ...config, approvals: undefined } })
    expect(
      rtl
        .within(card(following, "in-your-agent").getByRole("radiogroup", { name: "Approve in" }))
        .getByRole("radio", { name: "In my own agent" })
        .getAttribute("aria-checked"),
    ).toBe("true")
  })

  test("searching approve, offer or your agent finds the group's rows in General", async () => {
    const { findSettings } = await import("../../src/ui/settings/sections.ts")
    const first = (query: string) => findSettings(query)[0]
    expect(first("approve")?.section.id).toBe("general")
    expect(first("approve")?.rows[0]).toBe("Approve in")
    expect(first("offer")?.rows[0]).toBe("Offer QualityLayer")
    expect(first("your agent")?.rows[0]).toBe("Your agent")
  })

  test("both effective App defaults are selected before an explicit preference is saved", () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({ onChange })
    const group = card(view, "in-your-agent")
    const radios = group.getAllByRole("radio")
    expect(radios).toHaveLength(4)
    expect(radios.filter((radio) => radio.getAttribute("aria-checked") === "true")).toHaveLength(2)
    for (const row of ["Answer questions in", "Approve in"])
      expect(
        rtl
          .within(group.getByRole("radiogroup", { name: row }))
          .getByRole("radio", { name: "In the App" })
          .getAttribute("aria-checked"),
      ).toBe("true")
    expect(view.queryByTestId("in-your-agent-unchosen")).toBeNull()
    rtl.fireEvent.click(
      rtl
        .within(group.getByRole("radiogroup", { name: "Answer questions in" }))
        .getByRole("radio", {
          name: "In my own agent",
        }),
    )
    expect(onChange).toHaveBeenLastCalledWith({ answers: "terminal", approvals: "app" })
  })

  test("confirming the selected App default saves both rows and survives a config reload", async () => {
    const mem = memCtx()
    const config = await readConfig(mem.ctx)
    const patches: unknown[] = []
    const view = show({
      config,
      onChange: (patch: unknown) => {
        patches.push(patch)
      },
    })
    rtl.fireEvent.click(
      rtl
        .within(card(view, "in-your-agent").getByRole("radiogroup", { name: "Approve in" }))
        .getByRole("radio", { name: "In the App" }),
    )
    await writeConfig(mem.ctx, patches[0] as Partial<typeof config>)
    const saved = await readConfig({ ...mem.ctx })
    expect(saved.answers).toBe("app")
    expect(saved.approvals).toBe("app")
    expect(saved.answerPlaceChosen).toBe(true)
    rtl.cleanup()
    const reopened = show({ config: saved })
    for (const row of ["Answer questions in", "Approve in"])
      expect(
        rtl
          .within(card(reopened, "in-your-agent").getByRole("radiogroup", { name: row }))
          .getByRole("radio", { name: "In the App" })
          .getAttribute("aria-checked"),
      ).toBe("true")
  })

  test("every patch General sends is one the real settings check accepts, and none is protected", async () => {
    const patches: unknown[] = []
    const onChange = mock((patch: unknown) => {
      patches.push(patch)
    })
    const view = show({ onChange })
    const inAgent = card(view, "in-your-agent")
    for (const row of ["Answer questions in", "Approve in"])
      rtl.fireEvent.click(
        rtl.within(inAgent.getByRole("radiogroup", { name: row })).getByRole("radio", {
          name: "In my own agent",
        }),
      )
    rtl.fireEvent.click(inAgent.getByRole("switch", { name: "Panel in Herdr" }))
    rtl.fireEvent.click(
      card(view, "in-your-agent").getByRole("switch", { name: "Offer QualityLayer" }),
    )
    rtl.fireEvent.click(
      rtl
        .within(view.getByTestId("dependency-advisories-choice"))
        .getByRole("radio", { name: "Local copy" }),
    )
    expect(patches.length).toBeGreaterThanOrEqual(5)
    for (const patch of patches) {
      expect(refuseSettingsPatch(patch)).toBeNull()
      expect(touchesProtectedSettings(patch as Record<string, unknown>)).toBe(false)
    }
  })

  test("Notifications is one switch for everything that needs you, ships or stops", () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({ onChange, tab: "notifications" })
    const toggle = view.getByRole("switch", { name: "Notifications" })
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    rtl.fireEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith({
      notifications: { gateOpened: false, taskFinished: false },
    })
  })

  test("a browser is offered its own permission prompt only while undecided; the App says where the system's switch is", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "Notification")
    const ask = mock(() => Promise.resolve("granted"))
    const withPermission = (permission: string) =>
      Object.defineProperty(globalThis, "Notification", {
        configurable: true,
        value: Object.assign(function Notification() {}, { permission, requestPermission: ask }),
      })
    try {
      withPermission("default")
      const asking = show({ inApp: false, tab: "notifications" })
      rtl.fireEvent.click(asking.getByRole("button", { name: "Allow them in this browser" }))
      expect(ask).toHaveBeenCalledTimes(1)
      rtl.cleanup()
      withPermission("granted")
      expect(
        show({ inApp: false, tab: "notifications" }).queryByRole("button", { name: /Allow them/ }),
      ).toBeNull()
      rtl.cleanup()
      withPermission("denied")
      expect(show({ inApp: false, tab: "notifications" }).container.textContent).toContain(
        "This browser blocks them; allow them in its site settings.",
      )
      rtl.cleanup()
      expect(show({ inApp: true, tab: "notifications" }).container.textContent).toContain(
        "None arriving? Allow QualityLayer in system settings.",
      )
    } finally {
      if (original !== undefined) Object.defineProperty(globalThis, "Notification", original)
      else Reflect.deleteProperty(globalThis, "Notification")
    }
  })
})

// Beta.54 drew a "This browser" card (remember it, download the App) under the level in a browser
// and folded every setting into "Agent defaults, reviews and notifications"; Max called it
// garbage (2026-10-12). In a browser and in the App the tab is the level, then the cards, open.
describe("Your instructions row (General)", () => {
  type Written = { text: string; updated: number }
  function withApi(first: Written) {
    let file = first
    const fake = {
      instructions: mock(async () => file),
      putInstructions: mock(async (text: string, base: number) => {
        if (base !== file.updated) return { conflict: file }
        file = { text, updated: Date.now() }
        return { saved: file }
      }),
    }
    return { fake, api: fake as unknown as Api }
  }
  const row = (view: ReturnType<typeof show>) => card(view, "in-your-agent")

  test("with no file the row says None yet, and Edit opens the sheet", async () => {
    const { api } = withApi({ text: "", updated: 0 })
    const view = show({ api })
    await rtl.waitFor(() => expect(row(view).getByText(/None yet/)).toBeTruthy())
    expect(row(view).getByText("Your instructions")).toBeTruthy()
    rtl.fireEvent.click(row(view).getByRole("button", { name: "Edit" }))
    const dialog = await rtl.within(document.body).findByRole("dialog")
    expect(rtl.within(dialog).getByRole("button", { name: "Start from an outline" })).toBeTruthy()
    // A sheet left open would keep the rest of the page hidden from the next test file.
    rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Cancel" }))
    await rtl.waitFor(() =>
      expect(rtl.within(document.body).queryByRole("dialog") === null).toBe(true),
    )
  })

  test("with a file it says how long it is and when it changed", async () => {
    const { api } = withApi({ text: "## Never\n- a\n- b\n", updated: Date.now() })
    const view = show({ api })
    await rtl.waitFor(() => expect(row(view).getByText(/3 lines · saved today at/)).toBeTruthy())
    expect(row(view).queryByText(/None yet/)).toBeNull()
  })

  test("saving in the sheet updates the row without a reload", async () => {
    const { api, fake } = withApi({ text: "", updated: 0 })
    const view = show({ api })
    await rtl.waitFor(() => expect(row(view).getByText(/None yet/)).toBeTruthy())
    rtl.fireEvent.click(row(view).getByRole("button", { name: "Edit" }))
    const dialog = await rtl.within(document.body).findByRole("dialog")
    rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Start blank" }))
    rtl.fireEvent.change(rtl.within(dialog).getByRole("textbox"), {
      target: { value: "Use pnpm, never npm.\nRun biome." },
    })
    await rtl.act(async () =>
      rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Save" })),
    )
    expect(fake.putInstructions).toHaveBeenCalledWith("Use pnpm, never npm.\nRun biome.", 0)
    await rtl.waitFor(() => expect(row(view).getByText(/2 lines · saved today at/)).toBeTruthy())
    rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Cancel" }))
    await rtl.waitFor(() =>
      expect(rtl.within(document.body).queryByRole("dialog") === null).toBe(true),
    )
  })
})

describe("In a browser and in the App (1d)", () => {
  test.each([false, true])(
    "inApp %p: every General group at once, notifications in their own section, and no browser card or fold",
    (inApp) => {
      const view = show({ inApp })
      expect(view.queryByTestId("this-browser")).toBeNull()
      expect(view.queryByText("The QualityLayer App")).toBeNull()
      expect(
        view.queryByRole("button", { name: /Agent defaults, reviews and notifications/ }),
      ).toBeNull()
      for (const id of [
        "standard-defaults-link",
        "default-factory-row",
        "general-new-tasks",
        "in-your-agent",
        "security-data-group",
      ])
        expect(view.getByTestId(id)).toBeTruthy()
      rtl.cleanup()
      expect(show({ inApp, tab: "notifications" }).getByTestId("notifications")).toBeTruthy()
    },
  )
})

describe("About (Updates 1f)", () => {
  const info = (patch: Partial<UpdateInfo> = {}): UpdateInfo => ({
    current: "12.0.0-beta.13",
    available: "12.0.0-beta.14",
    notes: NOTES,
    downloaded: true,
    checkedAt: new Date(2026, 9, 4, 9, 12).getTime(),
    state: "ready",
    later: false,
    managed: true,
    ...patch,
  })
  const updates = (patch: Partial<UpdateInfo> | null, extra: Partial<Updates> = {}): Updates => ({
    info: patch === null ? null : info(patch),
    line: null,
    sheet: null,
    restart: mock(() => {}),
    check: mock(() => {}),
    checking: false,
    checkStalled: false,
    openSheet: mock(() => {}),
    ...extra,
  })
  const api = (): Api => ({ releases: async () => RELEASES }) as unknown as Api
  const about = (u: Updates) => show({ tab: "about", api: api(), updates: u })

  test("the version, that one is ready and when it was looked for, Restart and update", async () => {
    const u = updates({})
    const view = about(u)
    expect(view.getByText("QualityLayer 12.0.0-beta.13")).toBeTruthy()
    const line = view.getByTestId("about-line").textContent ?? ""
    expect(line).toMatch(/^12\.0\.0-beta\.14 is ready · checked (today|yesterday|Oct 4) at 09:12$/)
    rtl.fireEvent.click(view.getByRole("button", { name: "Restart and update" }))
    expect(u.restart).toHaveBeenCalledTimes(1)
  })

  test("the update channel is Stable or Beta, saved as updates.channel; an installed beta starts on Beta", () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({
      tab: "about",
      api: api(),
      updates: updates({ current: "12.0.0-beta.13" }),
      onChange,
    })
    const channel = view.getByRole("radiogroup", { name: "Update channel" })
    expect(
      rtl.within(channel).getByRole("radio", { name: "Beta" }).getAttribute("aria-checked"),
    ).toBe("true")
    expect(view.getByTestId("about-channel-says").textContent).toContain("You get betas first")
    rtl.fireEvent.click(rtl.within(channel).getByRole("radio", { name: "Stable" }))
    expect(onChange).toHaveBeenCalledWith({ updates: { channel: "stable" } })
    rtl.cleanup()
    // the person's choice wins over the install's own kind; a stable install starts on Stable
    const chosen = show({
      tab: "about",
      api: api(),
      updates: updates({ current: "12.0.0.409614" }),
      config: { ...DEFAULT_CONFIG, updates: { channel: "beta" } },
    })
    expect(
      rtl
        .within(chosen.getByRole("radiogroup", { name: "Update channel" }))
        .getByRole("radio", { name: "Beta" })
        .getAttribute("aria-checked"),
    ).toBe("true")
    rtl.cleanup()
    const stable = show({
      tab: "about",
      api: api(),
      updates: updates({ current: "12.0.0.409614" }),
    })
    expect(stable.getByTestId("about-channel-says").textContent).toContain("Stable releases only")
  })

  test("What's new in that version from its notes, grouped; the Markdown is drawn", async () => {
    const view = about(updates({}))
    const card = view.getByTestId("about-new")
    expect(card.textContent).toContain("What's new in 12.0.0-beta.14")
    expect(card.textContent).toContain("GitHub Releases")
    expect(Array.from(card.querySelectorAll("h4")).map((h) => h.textContent)).toEqual([
      "New",
      "Fixed",
      "Good to know",
    ])
    expect(card.querySelector("strong")?.textContent).toBe("risky Plan")
  })

  test("with nothing newer: Up to date and Check now; while checking the button waits", async () => {
    const u = updates({ available: null, notes: null, downloaded: false, state: "idle" })
    const view = about(u)
    expect(view.getByTestId("about-line").textContent).toMatch(/^Up to date · checked .* at 09:12/)
    rtl.fireEvent.click(view.getByRole("button", { name: "Check now" }))
    expect(u.check).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    const checking = about(
      updates(
        { available: null, notes: null, downloaded: false, state: "idle" },
        { checking: true },
      ),
    )
    expect(
      (checking.getByRole("button", { name: "Checking…" }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  test("the running version's own notes show when nothing is waiting", async () => {
    const view = about(
      updates({
        current: "12.0.0-beta.14",
        available: null,
        notes: null,
        downloaded: false,
        state: "idle",
      }),
    )
    await rtl.waitFor(() =>
      expect(view.getByTestId("about-new").textContent).toContain("What's new in 12.0.0-beta.14"),
    )
  })

  test("a local App build explains its update status and keeps check and newer-release actions", () => {
    const u = updates({
      current: "12.0.0-beta.56.412183",
      available: null,
      notes: null,
      downloaded: false,
      state: "idle",
    })
    let view = about(u)
    expect(view.getByTestId("about-line").textContent).toMatch(
      /^Local build of 12\.0\.0-beta\.56 · checked .* · only newer releases are offered$/,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Check now" }))
    expect(u.check).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    const newer = updates({ current: "12.0.0-beta.56.412183", available: "12.0.0-beta.57" })
    view = about(newer)
    expect(view.getByTestId("about-line").textContent).toMatch(/^12\.0\.0-beta\.57 is ready/)
    rtl.fireEvent.click(view.getByRole("button", { name: "Restart and update" }))
    expect(newer.restart).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    view = about(
      updates(
        { current: "12.0.0-beta.56.412183", available: null, state: "idle" },
        { checkStalled: true },
      ),
    )
    expect(view.getByTestId("about-line").textContent).toBe(
      "The App did not answer. Open the QualityLayer App and try again.",
    )
  })

  test("Earlier releases is a fold of the releases before this one, with Pilot Shell's marked", async () => {
    const view = about(updates({}))
    const fold = await view.findByRole("button", { name: /Earlier releases/ })
    expect(fold.textContent).toContain("12.0.0-beta.13 · 11.0.6 (Pilot Shell)")
    expect(view.queryByTestId("about-earlier")).toBeNull()
    rtl.fireEvent.click(fold)
    const earlier = view.getByTestId("about-earlier")
    expect(earlier.textContent).toContain("Reopening the App no longer lands on Home.")
    expect(earlier.textContent).toContain("11.0.6 (Pilot Shell)")
    // the release shown above is not listed again
    expect(earlier.textContent).not.toContain("A second opinion runs by itself")
  })

  test("Earlier releases never lists a version newer than the one shown", async () => {
    // beta.13 runs, nothing is ready, and GitHub already lists beta.14
    const view = about(
      updates({
        available: null,
        notes: null,
        downloaded: false,
        state: "idle",
      }),
    )
    const fold = await view.findByRole("button", { name: /Earlier releases/ })
    expect(fold.textContent).toContain("11.0.6 (Pilot Shell)")
    expect(fold.textContent).not.toContain("beta.1")
    rtl.fireEvent.click(fold)
    expect(view.getByTestId("about-earlier").textContent).not.toContain("12.0.0-beta.14")
  })

  test("a missing or local installed version never labels newer GitHub releases as earlier", async () => {
    const view = about(
      updates({
        current: "12.0.0-beta.13.1",
        available: null,
        notes: null,
        downloaded: false,
        state: "idle",
      }),
    )
    const fold = await view.findByRole("button", { name: /Earlier releases/ })
    rtl.fireEvent.click(fold)
    expect(view.getByTestId("about-earlier").textContent).not.toContain("12.0.0-beta.14")
    expect(view.getByTestId("about-earlier").textContent).toContain("11.0.6 (Pilot Shell)")
  })

  test("Check now that the App never answered, and Windows waiting without a count, say so plainly", () => {
    const stalled = about(
      updates(
        { available: null, notes: null, downloaded: false, state: "idle" },
        { checkStalled: true },
      ),
    )
    expect(stalled.getByTestId("about-line").textContent).toBe(
      "The App did not answer. Open the QualityLayer App and try again.",
    )
    expect(stalled.getByRole("button", { name: "Check now" })).toBeTruthy()
    rtl.cleanup()
    expect(about(updates({ state: "waiting" })).getByTestId("about-line").textContent).toBe(
      "12.0.0-beta.14 is ready · waiting for running agent commands to finish",
    )
  })

  test("Help: the docs and an issue to open; What leaves this computer links Privacy", () => {
    const view = about(updates({}))
    const help = view.getByTestId("about-help")
    expect(help.textContent).toContain("Help")
    expect(view.getByRole("link", { name: "Open docs" }).getAttribute("href")).toBe(
      "https://qualitylayer.dev/docs/",
    )
    expect(view.getByRole("link", { name: "Open issue" }).getAttribute("href")).toStartWith(
      "https://github.com/maxritter/qualitylayer/issues/new?",
    )
    expect(view.queryByRole("button", { name: "Report…" })).toBeNull()
    const leaves = view.getByTestId("privacy-disclosure")
    expect(leaves.textContent).toContain("What leaves this computer")
    expect(leaves.textContent).toContain("QualityLayer sends none.")
    expect(leaves.textContent).toContain("To qualitylayer.dev and Polar: your licence key")
    expect(view.queryByRole("switch", { name: "Anonymous usage events" })).toBeNull()
    expect(rtl.within(leaves).getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe(
      "https://qualitylayer.dev/docs/reference/files#privacy",
    )
  })

  test("Windows waiting, a failure, an install under way, and a machine without the App each say so", () => {
    const waiting = about(updates({ state: "waiting", waitingFor: 2 }))
    expect(waiting.getByTestId("about-line").textContent).toBe(
      "12.0.0-beta.14 is ready · waiting for 2 agent commands to finish",
    )
    rtl.cleanup()
    const u = updates({ state: "failed", error: "signature" })
    const failed = about(u)
    expect(failed.getByTestId("about-line").textContent).toContain("did not finish")
    rtl.fireEvent.click(failed.getByRole("button", { name: "See why" }))
    expect(u.openSheet).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    expect(about(updates({ state: "installing" })).getByTestId("about-line").textContent).toBe(
      "Updating to 12.0.0-beta.14…",
    )
    rtl.cleanup()
    const cli = about(updates({ managed: false, available: null, notes: null, downloaded: false }))
    expect(cli.getByTestId("about-line").textContent).toBe(
      "Updates come with the App. On the command line, run qualitylayer update.",
    )
    expect(cli.queryByRole("button", { name: /Check now|Restart/ })).toBeNull()
  })

  test("a download in progress is not called ready, and a failed check offers Check now instead of a dead sheet button", () => {
    const view = about(updates({ downloaded: false, state: "downloading" }))
    expect(view.getByTestId("about-line").textContent).toBe("Downloading 12.0.0-beta.14…")
    expect(view.queryByRole("button", { name: "Restart and update" })).toBeNull()
    rtl.cleanup()

    const checkFailed = updates({
      available: null,
      notes: null,
      downloaded: false,
      state: "failed",
      error: "network",
    })
    const failedView = about(checkFailed)
    expect(failedView.getByTestId("about-line").textContent).toContain(
      "Could not check for updates",
    )
    expect(failedView.queryByRole("button", { name: "See why" })).toBeNull()
    rtl.fireEvent.click(failedView.getByRole("button", { name: "Check now" }))
    expect(checkFailed.check).toHaveBeenCalledTimes(1)
    rtl.cleanup()

    // An idle state with an error from a failed background download is not shown as still downloading.
    const idleError = about(updates({ downloaded: false, state: "idle", error: "network" }))
    expect(idleError.getByTestId("about-line").textContent).not.toContain("Downloading")
    expect(idleError.getByRole("button", { name: "Check now" })).toBeTruthy()
  })

  test("when it was looked for reads as today, yesterday or a date", () => {
    const now = new Date(2026, 9, 4, 15, 0).getTime()
    const at = (day: number, hour: number, minute: number) =>
      new Date(2026, 9, day, hour, minute).getTime()
    expect(checkedWords(at(4, 9, 12), now)).toBe("checked today at 09:12")
    expect(checkedWords(at(3, 23, 5), now)).toBe("checked yesterday at 23:05")
    expect(checkedWords(at(1, 7, 0), now)).toBe("checked Oct 1 at 07:00")
    expect(checkedWords(null, now)).toBe("not checked yet")
  })
})
