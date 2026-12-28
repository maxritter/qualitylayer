import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
// The demonstration draws every surface of the redesigned App with believable, generic content, in the
// light theme and the dark one: several of the eight agents on the task rows, plan limits with one
// window running low, a full Settings, the sessions and the usage. Screenshots, the tour and the
// films show this data, so nothing in it may be personal or name an internal build.

import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { version } from "../../package.json"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { DEMO_VERSION } from "../../src/ui/demo/version.ts"
import { SECTIONS } from "../../src/ui/settings/sections.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const THEMES = ["light", "dark"] as const
const GONE = /Microsoft Teams|beta\.\d|\bRitter\b|\/Users\/max|\bmaxritter\b|-dev\b/

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
  delete document.documentElement.dataset.theme
})

/** The App at an address, in one theme, on the demo's own data. */
async function open(hash: string, theme: (typeof THEMES)[number]) {
  localStorage.setItem("qualitylayer-demo-settings", JSON.stringify({ theme }))
  window.history.replaceState(null, "", `/${hash}`)
  const world = createDemoApi()
  const runAdapter = {
    ...world.runs,
    support: () => ({ supported: true, canStart: true, canConfigure: true }),
  }
  const view = rtl.render(<App api={world.api} runAdapter={runAdapter} events={false} />)
  await rtl.waitFor(() => expect(document.documentElement.dataset.theme).toBe(theme))
  return view
}

/** What each Settings section shows of the demo, by its address. */
const SECTION_CONTENT: Record<string, (view: Awaited<ReturnType<typeof open>>) => Promise<void>> = {
  general: async (view) => {
    await view.findByTestId("default-factory-row")
    await view.findByTestId("in-your-agent")
    await view.findByText("Answer questions in")
  },
  models: async (view) => {
    await view.findByText("Machine role defaults")
    await view.findByTestId("model-role-ql-planner")
    await view.findByRole("button", { name: /models.*models$/i })
    expect(
      (
        await view.findByRole("radiogroup", { name: "Agent whose role defaults you set" })
      ).querySelectorAll('[role="radio"]'),
    ).toHaveLength(9)
  },
  agents: async (view) => {
    for (const name of [
      "Claude Code",
      "Codex",
      "Pi",
      "OpenCode",
      "Cursor",
      "Grok",
      "Antigravity",
      "GitHub Copilot",
    ])
      expect((await view.findAllByText(name)).length).toBeGreaterThan(0)
    await view.findByText("Another agent")
  },
  usage: async (view) => {
    await view.findByText("What your agents used")
    expect((await view.findAllByTestId("limit-window")).length).toBe(7)
    expect(rtl.within(view.getByTestId("plan-limits")).getByText("82 %").className).toContain(
      "q-lim-n",
    )
    // The demo's agents are on plans: tokens, and no dollars.
    expect((await view.findByTestId("usage-total")).textContent).toMatch(/^[\d.]+[KMB]? tokens/)
  },
  sessions: async (view) => {
    const rows = await view.findAllByTestId("session-row")
    expect(rows.length).toBe(4)
    expect(rows.filter((row) => row.getAttribute("data-idle") === "true")).toHaveLength(1)
    const agents = new Set(
      rows.map((row) => row.querySelector("[data-agent-mark]")?.getAttribute("data-agent-mark")),
    )
    expect(agents.size).toBe(4)
  },
  notifications: async (view) => {
    await view.findByText("Play a sound with it")
  },
  source: async (view) => {
    await view.findByText("GitHub CLI")
    await view.findByText("Watch pull requests")
  },
  sharing: async (view) => {
    // Its links and key are answered by the demo's own fetch, which this App does not use.
    await view.findByText("Your links")
    await view.findByText("ShipStatic")
  },
  webhooks: async (view) => {
    // The draft's three outbound webhooks, one failing, and the five deliveries; nothing is sent.
    await view.findByText("https://hooks.acme.test/qualitylayer")
    await view.findByText("./scripts/move-ticket.sh")
    await view.findByText("https://n8n.acme.test/webhook/ql-tasks")
    expect((await view.findByRole("status")).textContent).toContain("Failing since")
    expect(
      (await view.findByRole("list", { name: "Recent deliveries" })).querySelectorAll("li"),
    ).toHaveLength(5)
  },
  machines: async (view) => {
    // The demo has no server to reach machines through: this computer alone, and nobody is asked.
    await view.findByText("This computer")
    await view.findByText("No other machines yet.")
    expect(view.queryByRole("button", { name: "Add machine" })).toBeNull()
  },
  permissions: async (view) => {
    // The demo checkout has no custom grants: built-in components need no permission.
    await view.findByText("Granted permissions")
    await view.findByText("No custom permissions granted for this checkout")
  },
  appearance: async (view) => {
    await view.findByText("Task rows")
    await view.findByText("Agent terminal")
  },
  memory: async (view) => {
    await view.findByText("Saved memories")
  },
  licence: async (view) => {
    const card = await view.findByTestId("licence-card")
    expect(card.textContent).toContain("Individual licence")
    expect(card.textContent).toContain("Updates until")
  },
  about: async (view) => {
    await view.findByText(`QualityLayer ${DEMO_VERSION}`)
    await view.findByText("Update channel")
  },
}

describe("every Settings section shows the demo's data in both themes", () => {
  test("the demo fills each section the App has", () => {
    expect(Object.keys(SECTION_CONTENT).sort()).toEqual(SECTIONS.map((s) => s.id).sort())
  })
  for (const theme of THEMES)
    for (const section of SECTIONS)
      test(`${section.label}, ${theme}`, async () => {
        const view = await open(`#/settings/${section.id}`, theme)
        await view.findByRole("heading", { level: 1, name: section.label })
        await (SECTION_CONTENT[section.id] as NonNullable<(typeof SECTION_CONTENT)[string]>)(view)
        expect(document.body.textContent).not.toMatch(GONE)
      })
})

describe("nothing personal or internal is in the demo's data", () => {
  /** A person's name, a real home, an internal build or release name. "Claude Max" is a plan's name. */
  const PERSONAL =
    /\bMax\b|Ritter|maxritter|\/Users\/(?!you\/|sam\/)|\/home\/(?!dev\/|person\/)|beta[. -]?\d|-dev\b/

  test("what the demo's API answers for every surface holds none of it", async () => {
    const { api, runs } = createDemoApi()
    const { demoSetup } = await import("../../src/ui/demo/onboarding.ts")
    const setup = demoSetup("setup", "", api.putConfig, api)
    const shown = {
      tasks: await api.tasks(),
      projects: await api.projects(),
      sessions: await api.agentSessions?.(),
      usage: await Promise.all(
        [7, 30, "month"].map((period) => api.usage?.(period as 7 | 30 | "month")),
      ),
      limits: await runs.limits?.(),
      health: await api.agentHealth?.(),
      update: await api.update(),
      releases: await api.releases(),
      identity: await api.identity(),
      licence: await api.licence(),
      config: await api.config(),
      setup: await setup.state(),
      found: await setup.foundProjects?.(),
      automations: await api.automations?.list(),
      deliveries: await api.automations?.deliveries(),
    }
    const text = JSON.stringify(shown).replaceAll("Claude Max", "Claude Pro")
    const hit = PERSONAL.exec(text)
    expect(hit === null ? null : text.slice(Math.max(0, hit.index - 60), hit.index + 60)).toBeNull()
    expect(JSON.stringify(shown.found)).toContain("docs-site")
  })

  test("nor does any scene of the website's gallery: tasks, change, conversation", async () => {
    const { WEBSITE_SCENES, websiteGalleryApi } = await import(
      "../../src/ui/demo/website-gallery.ts"
    )
    const { galleryConversation, galleryTurnChanges } = await import(
      "../../src/ui/demo/gallery-conversation.ts"
    )
    const { api } = createDemoApi()
    for (const scene of WEBSITE_SCENES) {
      const gallery = websiteGalleryApi(api, scene)
      const text = JSON.stringify([
        await gallery.tasks(),
        await gallery.task(DEMO_TASK_ID),
        await gallery.walkthrough?.(DEMO_TASK_ID),
        await gallery.projects(),
        galleryConversation(scene),
        galleryTurnChanges(scene),
      ])
      const hit = PERSONAL.exec(text)
      expect(
        hit === null
          ? null
          : `${scene}: ${text.slice(Math.max(0, hit.index - 60), hit.index + 60)}`,
      ).toBeNull()
    }
  })

  test("the update the demo shows is a stable release with plain notes", async () => {
    const { api } = createDemoApi()
    const { current } = await api.update()
    // The release this checkout ships, without a prerelease tag, so screenshots never show a stale number.
    expect(current).toBe(version.replace(/-.*$/, ""))
    expect((await api.releases()).map((release) => release.version)).not.toContainEqual(
      expect.stringContaining("-"),
    )
  })
})

describe("Setup shows the eight agents and the projects found in their history", () => {
  for (const theme of THEMES)
    test(`${theme}`, async () => {
      document.documentElement.dataset.theme = theme
      const { Setup } = await import("../../src/ui/Setup.tsx")
      const { demoSetup } = await import("../../src/ui/demo/onboarding.ts")
      const { api } = createDemoApi()
      const view = rtl.render(
        <Setup api={demoSetup("setup", "", api.putConfig, api)} onDone={() => {}} />,
      )
      const projects = await view.findByTestId("projects-step")
      await rtl.waitFor(() => expect(rtl.within(projects).getAllByRole("checkbox")).toHaveLength(4))
      expect(projects.textContent).toContain("3 of 4 chosen")
      expect(projects.textContent).toContain("conversations")
      // Every agent signed in is a row of its own: none is folded away.
      const agents = await view.findByTestId("agents-step")
      await rtl.waitFor(() =>
        expect(agents.querySelectorAll("[data-agent]").length).toBe(NATIVE_AGENTS.length),
      )
      expect(document.body.textContent).not.toMatch(GONE)
    })
})

describe("the Conversation's demo sessions", () => {
  // Verify's session reads and checks; it edits nothing and names no file in code, so it has no first
  // turn's files to fold.
  const scenes = ["plan", "implement", "artifact"]

  test("Verify ends with every result proven and nothing left open", async () => {
    const { galleryConversation } = await import("../../src/ui/demo/gallery-conversation.ts")
    for (const scene of ["verify", "billing-verify"]) {
      const snapshot = galleryConversation(scene)
      const text = JSON.stringify(snapshot?.events)
      expect(snapshot?.state).toBe("idle")
      expect(text).toContain("All six results are proven")
      expect(text).not.toMatch(/unverified|live account check in Review/)
    }
  })

  test("a recheck's Conversation says what is checked again and withholds readiness", async () => {
    const { galleryConversation } = await import("../../src/ui/demo/gallery-conversation.ts")
    const { storyScene } = await import("../../src/ui/demo/gallery-conversation.ts")
    const snapshot = galleryConversation(storyScene("verify-rechecking") ?? "")
    expect(snapshot?.state).toBe("working")
    const text = JSON.stringify(snapshot?.events)
    expect(text).toContain("The reviewer is checking that result again")
    expect(text).not.toMatch(/All six results are proven|unverified/)
  })

  test("a gallery session ends its first turn at the time its changes name, so that turn folds with its files", async () => {
    const { galleryConversation, galleryTurnChanges } = await import(
      "../../src/ui/demo/gallery-conversation.ts"
    )
    for (const scene of scenes) {
      const events = galleryConversation(scene)?.events ?? []
      const [turn] = galleryTurnChanges(scene)
      const ended = events.find((event) => event.kind === "turn-end")
      expect(turn && "files" in turn ? turn.files.length : 0).toBeGreaterThan(0)
      // A scene that still works has no end to fold at yet.
      if (galleryConversation(scene)?.state === "idle")
        expect(ended?.kind === "turn-end" ? ended.at : undefined).toBe(turn?.at)
      const first = events.find((event) => event.kind === "user")
      const began = first?.kind === "user" ? Date.parse(first.at ?? "") : Number.NaN
      expect(began).toBeGreaterThanOrEqual(Date.parse(turn?.since ?? ""))
      expect(began).toBeLessThan(Date.parse(turn?.at ?? ""))
    }
  })

  test("the answers name files and commits in code, which the Conversation draws as chips", async () => {
    const { galleryConversation } = await import("../../src/ui/demo/gallery-conversation.ts")
    const { chipOf } = await import("../../src/ui/agent-window/conversation/chips.ts")
    for (const scene of ["implement", "artifact"]) {
      const answer = galleryConversation(scene)?.events.find((event) => event.kind === "assistant")
      const spans = answer?.kind === "assistant" ? [...answer.text.matchAll(/`([^`]+)`/g)] : []
      expect(spans.map((span) => chipOf(span[1] ?? "")).filter(Boolean).length).toBeGreaterThan(0)
    }
  })
})

describe("the Files card's counts", () => {
  test("a file of the gallery's billing change shows the lines its own diff adds and removes", async () => {
    const { websiteGalleryApi, websiteMoment } = await import(
      "../../src/ui/demo/website-gallery.ts"
    )
    const { api } = createDemoApi(() => {}, undefined, undefined, websiteMoment("pull-request"))
    const gallery = websiteGalleryApi(api, "pull-request")
    const change = await gallery.changes(DEMO_TASK_ID)
    const files = change.files
    const stats = (await gallery.task(DEMO_TASK_ID)).pullRequest?.stats
    expect(stats?.files).toBe(files.length)
    expect(stats?.additions).toBe(
      files.reduce((sum, file) => {
        if (file.additions === null) throw new Error("The demo must have measured counts")
        return sum + file.additions
      }, 0),
    )
    for (const file of files) {
      const lines = (await gallery.fileDiff(DEMO_TASK_ID, file.path)).split("\n")
      expect(file.additions).toBe(
        lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length,
      )
      expect(file.deletions).toBe(
        lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length,
      )
    }
    expect(new Set(files.map((file) => file.additions)).size).toBeGreaterThan(3)
  })
})

describe("Home and the sidebar", () => {
  for (const theme of THEMES)
    test(`task rows carry several agents' marks and the plan limits show one window low, ${theme}`, async () => {
      const view = await open("#/", theme)
      // The foot is gauge marks and percentages; the words are its accessible name.
      const foot = (await view.findByTestId("usage-foot")).getAttribute("aria-label")
      expect(foot).toContain("Plan limits")
      await rtl.waitFor(() => {
        const marked = new Set(
          [...document.querySelectorAll("[data-testid=sidebar] [data-agent-mark]")].map((mark) =>
            mark.getAttribute("data-agent-mark"),
          ),
        )
        expect(marked.size).toBeGreaterThanOrEqual(4)
      })
      expect(foot).toContain("Antigravity 41 % used this week")
      expect(document.querySelector("[data-testid=usage-foot]")?.textContent).toContain("41 %")
      expect(document.body.textContent).not.toMatch(GONE)
    })

  test("the demo's automations change in memory and send nothing", async () => {
    const { api } = createDemoApi()
    const automations = api.automations
    if (automations === undefined) throw new Error("the demo has no automations")
    const network = spyOn(globalThis, "fetch")
    const before = await automations.list()
    expect(before.automations).toHaveLength(3)
    expect(before.automations.filter((a) => a.failing !== null)).toHaveLength(1)
    // The command's project limit names one of the demo's own projects.
    expect(before.projects.map((p) => p.name)).toContain("acme/payments")
    expect(await automations.deliveries()).toHaveLength(5)

    const added = await automations.add({
      kind: "url",
      target: "https://example.test/hook",
      events: "all",
      projects: "all",
    })
    expect(added.secret).toContain("•")
    const sent = await automations.test(added.id)
    expect(sent).toMatchObject({ delivered: true, result: "200" })
    // The try is a line in the demo's deliveries, newest first.
    expect((await automations.deliveries())[0]).toMatchObject({ event: "automation.test" })
    await automations.change(added.id, { on: false })
    expect((await automations.list()).automations.find((a) => a.id === added.id)?.on).toBe(false)
    await automations.remove(added.id)
    expect((await automations.list()).automations).toHaveLength(3)
    expect(network).not.toHaveBeenCalled()
    network.mockRestore()
  })

  test("the demo's tasks are started by at least five of the eight agents", async () => {
    const { api } = createDemoApi()
    const agents = new Set(
      (await api.tasks()).flatMap((task) => (task.session ? [task.session.agent] : [])),
    )
    expect(agents.size).toBeGreaterThanOrEqual(5)
    for (const agent of agents) expect(NATIVE_AGENTS as readonly string[]).toContain(agent)
  })
})
