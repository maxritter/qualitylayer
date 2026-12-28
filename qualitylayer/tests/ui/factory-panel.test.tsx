// The panel beside a factory's drawing, clicked: Standard's values save at once, for every repository
// or for one; a factory of one's own is edited, saved and taken back; a mistake, an agent's draft and
// a refusal each keep what the person has.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { settleFactoryRoles } from "../../src/core/config-settle-factory.ts"
import { type Config, DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type {
  FactoryBrowserApi,
  FactoryDraftPayload,
  FactoryDraftState,
  FactorySpec,
} from "../../src/factory-contracts.ts"
import type { FactoryDraftApi, StandardDefaultsApi } from "../../src/ui/api-factories.ts"
import draftOfDelivery from "../../src/ui/demo/factory-draft.json" with { type: "json" }
import type { FactoryPageProps } from "../../src/ui/factory/FactoryPage.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { ApiError } = await import("../../src/ui/http.ts")
const { FactoryPage } = await import("../../src/ui/factory/FactoryPage.tsx")
const { resetDrafts } = await import("../../src/ui/factory/factory-drafts.ts")
const { createDemoStandardDefaults, demoFactoryApi } = await import(
  "../../src/ui/demo/factory-api.ts"
)
const { editedSpec } = await import("../../src/ui/factory/factory-yaml-read.ts")
const { useState } = await import("react")

beforeEach(() => resetDrafts())
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const words = (el: Element | null | undefined) =>
  (el?.textContent ?? "").replace(/\s+/g, " ").trim()

const PROJECTS = [
  { id: "platform", name: "acme/platform" },
  { id: "payments", name: "acme/payments" },
]

function open(factoryId: string, over: Partial<FactoryPageProps> = {}) {
  const view = rtl.render(
    <FactoryPage
      projectId={factoryId.startsWith("ql/") ? "" : "platform"}
      initialFactoryId={factoryId}
      projects={PROJECTS}
      api={demoFactoryApi}
      defaultsApi={createDemoStandardDefaults()}
      {...over}
    />,
  )
  const panel = () => view.getByTestId("factory-panel")
  const inPanel = () => rtl.within(panel())
  const ready = () => view.findByTestId("factory-panel")
  const row = (id: string) => panel().querySelector(`[data-param-id="${id}"]`) as HTMLElement
  const pick = async (id: string, choice: string) => {
    const at = await rtl.waitFor(() => {
      const button = row(id)?.querySelector(".fac-pan-pick")
      if (!button) throw new Error(`${id} cannot be chosen yet`)
      return button
    })
    rtl.fireEvent.click(at)
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: new RegExp(`^${choice}`) }))
  }
  const stage = async (id: string) => {
    await ready()
    rtl.fireEvent.click(view.container.querySelector(`[data-bp-node="${id}"]`) as Element)
  }
  const says = (id: string, text: string) =>
    rtl.waitFor(() => expect(words(row(id))).toContain(text))
  return { view, panel, inPanel, ready, row, pick, stage, says }
}

/** The demo's values with every write recorded. */
function recorded(write?: StandardDefaultsApi["write"]) {
  const api = createDemoStandardDefaults()
  const writes: unknown[] = []
  return {
    writes,
    api: {
      ...api,
      write: async (target, patch, revision) => {
        writes.push([target.scope, target.projectId ?? "", patch])
        return (write ?? api.write)(target, patch, revision)
      },
      reset: async (target, revision) => {
        writes.push([target.scope, target.projectId ?? "", "reset"])
        return api.reset(target, revision)
      },
    } satisfies StandardDefaultsApi,
  }
}

describe("Standard", () => {
  test("a choice saves at once, says what it was before, and Reset takes it back", async () => {
    const { api, writes } = recorded()
    const { pick, says, row, inPanel, ready } = open("ql/standard", { defaultsApi: api })
    await ready()
    await pick("designReview", "Always")
    await says("designReview", "Always")
    expect(words(row("designReview"))).toContain("Built-in: Off")
    expect(inPanel().getByText("Saved")).toBeTruthy()
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Reset Design review" }))
    await rtl.waitFor(() => expect(words(row("designReview"))).not.toContain("Built-in"))
    expect(writes).toEqual([
      ["personal", "", { designReview: "always" }],
      ["personal", "", { designReview: null }],
    ])
  })

  test("a refused save shows the saved value again, says why, and can be tried again", async () => {
    let refuse = true
    const kept = createDemoStandardDefaults()
    const { api, writes } = recorded(async (...args) => {
      if (refuse) throw new ApiError("Reload Standard defaults before saving.", 409, "conflict")
      return kept.write(args[0], args[1], "")
    })
    const { pick, says, row, inPanel, ready } = open("ql/standard", { defaultsApi: api })
    await ready()
    await pick("designReview", "Always")
    await says("designReview", "Not saved. Changed elsewhere since this page loaded.")
    expect(row("designReview").querySelector(".fac-pan-pick")?.textContent).toBe("Off")
    refuse = false
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Try again" }))
    await says("designReview", "Always")
    expect(writes).toHaveLength(2)
  })

  test("skipping the final approval skips the Plan's, in both rows and the drawing; Ask me brings back both", async () => {
    const { view, pick, says, row, ready } = open("ql/standard")
    await ready()
    await pick("finalApproval", "Skip")
    await says("finalApproval", "The Plan's approval is skipped too.")
    expect(words(row("planApproval"))).toContain("Ask me brings back both")
    const drawn = () => words(view.container.querySelector('[data-bp-node="plan"]'))
    await rtl.waitFor(() => expect(drawn()).not.toContain("Plan approval"))
    await pick("planApproval", "Ask me")
    await rtl.waitFor(() => expect(drawn()).toContain("Plan approval"))
    expect(row("finalApproval").querySelector(".fac-pan-pick")?.textContent).toBe("Ask me")
  })

  test("the first change for one repository is written there, and is compared with your own value", async () => {
    const { api, writes } = recorded()
    function Host() {
      const [project, setProject] = useState("")
      return (
        <FactoryPage
          projectId={project}
          initialFactoryId="ql/standard"
          projects={PROJECTS}
          defaultFor={(id) => (id === "payments" ? "ql/bugfix" : "ql/standard")}
          api={demoFactoryApi}
          defaultsApi={api}
          onNavigate={(next) => setProject(next.project ?? "")}
        />
      )
    }
    const view = rtl.render(<Host />)
    const panel = await view.findByTestId("factory-panel")
    rtl.fireEvent.click(view.container.querySelector('[data-bp-node="implement"]') as Element)
    const session = () => view.container.querySelector('[data-param-id="sessionMode"]')
    const choose = async (name: RegExp) => {
      const pick = await rtl.waitFor(() => {
        const at = session()?.querySelector(".fac-pan-pick")
        if (!at) throw new Error("not read yet")
        return at
      })
      rtl.fireEvent.click(pick)
      rtl.fireEvent.click(await view.findByRole("menuitem", { name }))
    }
    await choose(/^Fresh/)
    await rtl.waitFor(() => expect(words(session())).toContain("Built-in: Same session"))
    rtl.fireEvent.click(rtl.within(panel).getByTestId("standard-scope"))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /payments/ }))
    // The open stage stays open, and a repository with another default says so.
    await view.findByText(/acme\/payments uses Bugfix/)
    expect(view.getByRole("heading", { level: 3 }).textContent).toBe("Implement")
    await choose(/^Same/)
    await rtl.waitFor(() => expect(words(session())).toContain("Yours: Fresh session"))
    expect(writes).toEqual([
      ["personal", "", { sessionMode: "fresh" }],
      ["project", "payments", { sessionMode: "same" }],
    ])
  })

  test("a stage resets only itself; the whole factory resets all stages and says so", async () => {
    const { api, writes } = recorded()
    const { pick, stage, inPanel, says, ready } = open("ql/standard", { defaultsApi: api })
    await ready()
    await pick("designReview", "Always")
    await says("designReview", "Built-in")
    await pick("secondOpinion", "Always")
    await says("secondOpinion", "Built-in")
    await stage("verify")
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Reset 1 in Verify" }))
    await rtl.waitFor(() => expect(inPanel().queryByText(/^Reset 1 in/)).toBeNull())
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Back to the whole factory" }))
    rtl.fireEvent.click(await inPanel().findByRole("button", { name: "Reset 1 in all stages" }))
    await rtl.waitFor(() => expect(inPanel().queryByText(/in all stages/)).toBeNull())
    expect(writes.slice(2)).toEqual([
      ["personal", "", { secondOpinion: null }],
      ["personal", "", "reset"],
    ])
  })
})

describe("changes made while an earlier one is still being saved", () => {
  /** Writes wait until they are let go, one after the other. */
  function slow(refuses: (patch: object) => boolean = () => false) {
    const kept = createDemoStandardDefaults()
    const waiting: (() => void)[] = []
    const { api, writes } = recorded(async (target, patch, revision) => {
      await new Promise<void>((go) => waiting.push(go))
      if (refuses(patch)) throw new ApiError("The disk is full.", 500, "write_failed")
      return kept.write(target, patch, revision)
    })
    const letGo = async () => {
      await rtl.waitFor(() => expect(waiting.length).toBeGreaterThan(0))
      await rtl.act(async () => waiting.shift()?.())
    }
    return { api: { ...api, read: kept.read }, kept, writes, letGo }
  }

  test("are stored in their order, and Saved shows only once all of them are", async () => {
    const { api, kept, writes, letGo } = slow()
    const { pick, row, inPanel, ready } = open("ql/standard", { defaultsApi: api })
    await ready()
    await pick("designReview", "Always")
    await pick("secondOpinion", "Always")
    await pick("finalApproval", "Skip")
    // Every choice stays in sight while it waits.
    expect(words(row("secondOpinion"))).toContain("Always")
    expect(words(row("planApproval"))).toContain("Skip")
    await letGo()
    await letGo()
    expect(inPanel().queryByText("Saved")).toBeNull()
    await letGo()
    expect(await inPanel().findByText("Saved")).toBeTruthy()
    expect(writes.map((write) => (write as unknown[])[2])).toEqual([
      { designReview: "always" },
      { secondOpinion: "always" },
      { finalApproval: "skip", planApproval: "skip" },
    ])
    expect((await kept.read({ scope: "personal" })).parameters).toEqual({
      designReview: "always",
      secondOpinion: "always",
      finalApproval: "skip",
      planApproval: "skip",
    })
  })

  test("a repository picked meanwhile is read after them, and its own changes go to it", async () => {
    const { api, writes, letGo } = slow()
    const { view, pick, says, row, inPanel, ready } = open("ql/standard", { defaultsApi: api })
    await ready()
    await pick("designReview", "Always")
    rtl.fireEvent.click(inPanel().getByTestId("standard-scope"))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /payments/ }))
    await letGo()
    await pick("designReview", "Auto")
    await letGo()
    await says("designReview", "Yours: Always")
    expect(words(row("designReview").querySelector(".fac-pan-pick"))).toBe("Auto")
    expect(writes).toEqual([
      ["personal", "", { designReview: "always" }],
      ["project", "payments", { designReview: "auto" }],
    ])
  })

  test("a refused one says so on its row, the others are stored, and nothing says Saved", async () => {
    const { api, kept, letGo } = slow((patch) => "designReview" in patch || "sessionMode" in patch)
    const { pick, says, row, inPanel, ready } = open("ql/standard", { defaultsApi: api })
    await ready()
    await pick("designReview", "Always")
    await pick("sessionMode", "Fresh")
    await pick("secondOpinion", "Always")
    for (let at = 0; at < 3; at += 1) await letGo()
    await says("designReview", "Not saved. The disk is full.")
    await says("sessionMode", "Not saved. The disk is full.")
    expect(words(row("designReview").querySelector(".fac-pan-pick"))).toBe("Off")
    expect(words(row("secondOpinion"))).toContain("Always")
    expect(inPanel().queryByText("Saved")).toBeNull()
    expect((await kept.read({ scope: "personal" })).parameters).toEqual({ secondOpinion: "always" })
  })
})

test("a repository's own value that is the same as yours is shown, and can be taken back", async () => {
  const { api, writes } = recorded()
  const { pick, says, row, inPanel, ready } = open("ql/standard", {
    projectId: "platform",
    defaultsApi: api,
  })
  await ready()
  await pick("designReview", "Always")
  await says("designReview", "Yours: Off")
  await pick("designReview", "Off")
  await says("designReview", "Set for this repository, same as yours")
  expect(inPanel().getByRole("button", { name: "Reset 1 in all stages" })).toBeTruthy()
  rtl.fireEvent.click(inPanel().getByRole("button", { name: "Reset Design review" }))
  await rtl.waitFor(() => expect(words(row("designReview"))).not.toContain("Set for"))
  expect(writes.at(-1)).toEqual(["project", "platform", { designReview: null }])
  expect((await api.read({ scope: "project", projectId: "platform" })).parameters).toEqual({})
})

describe("who works", () => {
  test("another agent and another effort are saved for the role, and the effort stays", async () => {
    let config: Config = DEFAULT_CONFIG
    const saved: unknown[] = []
    const defaultsApi = createDemoStandardDefaults()
    const installed = (["claude-code", "codex"] as NativeAgent[]).map((agent) => ({
      agent,
      runnable: true,
      models: [],
    }))
    const onConfig = async (patch: unknown) => {
      saved.push(patch)
      config = {
        ...config,
        factoryRoles: settleFactoryRoles(config.factoryRoles, patch as Record<string, unknown>),
      } as Config
      view.rerender(page())
    }
    const page = () => (
      <FactoryPage
        projectId=""
        initialFactoryId="ql/standard"
        projects={PROJECTS}
        api={demoFactoryApi}
        defaultsApi={defaultsApi}
        agents={{ config, installed: installed as never }}
        onConfig={onConfig}
      />
    )
    const view = rtl.render(page())
    await view.findByTestId("factory-panel")
    const reviewer = () =>
      view.container.querySelector(
        '.fac-pan-who [aria-label^="Reviewer: "].fac-pan-pick',
      ) as Element
    rtl.fireEvent.click(reviewer())
    expect(await view.findByText("in every factory on this computer")).toBeTruthy()
    const choose = async (what: string, name: RegExp) => {
      // It rests while the last choice is still being saved.
      await rtl.waitFor(() => {
        const box = view.getByRole("combobox", { name: `Reviewer: ${what}` })
        expect((box as HTMLButtonElement).disabled).toBe(false)
        rtl.fireEvent.click(box)
      })
      chooseOption(rtl, await view.findByRole("option", { name }))
    }
    await choose("effort", /^Medium/)
    await rtl.waitFor(() => expect(words(reviewer())).toEndWith("Medium"))
    await choose("agent", /^Codex/)
    await rtl.waitFor(() => expect(words(reviewer())).toContain("Codex"))
    expect(words(reviewer())).toEndWith("Medium")
    expect(saved).toEqual([
      { factoryRoles: { "ql/reviewer": { agent: "claude-code", effort: "medium" } } },
      { factoryRoles: { "ql/reviewer": { agent: "codex" } } },
    ])
  })
})

/** acme-delivery with what a save sends. */
function ownApi(over: Partial<FactoryBrowserApi> = {}) {
  const commits: FactoryDraftPayload[] = []
  const api: FactoryBrowserApi = {
    ...demoFactoryApi,
    commitDraft: async (draft) => {
      commits.push(draft)
      const { spec, readiness } = await demoFactoryApi.get(draft.ref)
      return { saved: true, treeDigest: "next", spec, gitVisibility: readiness.gitVisibility }
    },
    ...over,
  }
  return { api, commits }
}

describe("a factory in a repository", () => {
  const memory = (panel: HTMLElement) =>
    rtl.within(panel).getByRole("button", { name: /^Memory: (?:Auto|Read-only|Off)$/ })

  test("edits are marked until Save writes the file, and Discard or Reset drops them", async () => {
    const { api, commits } = ownApi()
    const { view, panel, inPanel, stage } = open("acme-delivery", { api })
    await stage("plan")
    expect(inPanel().getByText("In Git with acme/platform")).toBeTruthy()
    const off = async () => {
      await rtl.waitFor(() => memory(panel()))
      rtl.fireEvent.click(memory(panel()))
      rtl.fireEvent.click(await view.findByRole("menuitem", { name: /^Off/ }))
      await inPanel().findByText("1 change not saved")
    }
    await off()
    expect(inPanel().getByText("Saved: Auto")).toBeTruthy()
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Reset Memory" }))
    await rtl.waitFor(() => expect(inPanel().queryByText(/not saved/)).toBeNull())
    await off()
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Discard" }))
    await rtl.waitFor(() => expect(inPanel().queryByText(/not saved/)).toBeNull())
    expect(commits).toEqual([])
    await off()
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Save" }))
    await rtl.waitFor(() => expect(commits).toHaveLength(1))
    expect(commits[0]?.files.map(({ relPath }) => relPath)).toEqual(["factory.yaml"])
    expect(commits[0]?.files[0]?.content).toMatch(/memory: "?off"?/)
  })

  test("a memory rule of its own says what it does, gives way to a choice and comes back", async () => {
    const own = "memory: { read: [project], capture: true, maintain: false }"
    const custom = { read: ["project"], capture: true, maintain: false } as const
    const { api, commits } = ownApi({
      get: async (ref) => {
        const read = await demoFactoryApi.get(ref)
        const spec = structuredClone(read.spec) as FactorySpec
        Object.assign(spec.blueprint.stages.plan as object, { memory: custom })
        return { ...read, spec }
      },
      readFile: async (ref, relPath) => {
        const file = await demoFactoryApi.readFile(ref, relPath)
        return relPath === "factory.yaml"
          ? { ...file, content: file.content.replace("memory: auto", own) }
          : file
      },
    })
    const { view, inPanel, stage } = open("acme-delivery", { api })
    await stage("plan")
    rtl.fireEvent.click(await inPanel().findByRole("button", { name: "Memory: Its own rule" }))
    const rule = await view.findByRole("menuitem", { name: /^Its own rule/ })
    expect(words(rule)).toContain("reads project, captures")
    rtl.fireEvent.keyDown(rule, { key: "Escape" })
    const details = inPanel().getByRole("button", { name: "What the rule says" })
    rtl.fireEvent.click(details)
    const lines = details.closest(".fac-pan-row")?.querySelectorAll("dd") ?? []
    expect([...lines].map(words)).toEqual(["The project's lessons", "Yes", "No"])
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Memory: Its own rule" }))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /^Read-only/ }))
    await inPanel().findByText("Saved: Its own rule")
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Reset Memory" }))
    await inPanel().findByRole("button", { name: "Memory: Its own rule" })
    expect(inPanel().queryByText(/not saved/)).toBeNull()
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Memory: Its own rule" }))
    rtl.fireEvent.click(await view.findByRole("menuitem", { name: /^Read-only/ }))
    rtl.fireEvent.click(await inPanel().findByRole("button", { name: "Save" }))
    await rtl.waitFor(() => expect(commits).toHaveLength(1))
    const saved = commits[0]?.files[0]?.content ?? ""
    expect(saved).toContain("memory: read-only")
    expect(saved).not.toContain("capture: true")
  })

  test("its page is taken out with the other edits, and can be brought back before Save", async () => {
    const { inPanel, stage } = open("acme-delivery", { api: ownApi().api })
    await stage("plan")
    rtl.fireEvent.click(await inPanel().findByRole("button", { name: /^Page.*sections$/ }))
    expect(inPanel().getByText("API changes")).toBeTruthy()
    rtl.fireEvent.click(await inPanel().findByRole("button", { name: "Remove page" }))
    await inPanel().findByText("1 change not saved")
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Reset Page" }))
    await rtl.waitFor(() => expect(inPanel().queryByText(/not saved/)).toBeNull())
    expect(inPanel().getByRole("button", { name: /^Page.*sections$/ })).toBeTruthy()
  })

  test("a mistake in the file keeps the panel, names the line and offers the repair", async () => {
    let broken = false
    const { api } = ownApi({
      get: async (ref) => {
        const read = await demoFactoryApi.get(ref)
        if (!broken) return read
        const spec = {
          ...read.spec,
          valid: false,
          parameters: {},
          blueprint: { ...read.spec.blueprint, stages: {}, stageOrder: [] },
          diagnostics: [
            { severity: "error", code: "yaml", file: "factory.yaml", line: 61, message: "Bad key" },
          ],
        } as unknown as FactorySpec
        return { ...read, spec, readiness: { ...read.readiness, validDefinition: false } }
      },
    })
    const first = open("acme-delivery", { api })
    await first.ready()
    first.view.unmount()
    broken = true
    const { view, inPanel, stage } = open("acme-delivery", { api, draftApi: noDraft })
    await stage("plan")
    expect(inPanel().getByRole("alert").textContent).toContain("Line 61: Bad key")
    expect(inPanel().queryByRole("button", { name: /^Memory: (?:Auto|Read-only|Off)$/ })).toBeNull()
    expect(inPanel().getByText("Memory")).toBeTruthy()
    // The sentence stands once: the bar above the page leaves it to the panel.
    expect(view.queryByTestId("factory-readiness-bar")).toBeNull()
    const field = inPanel().getByRole("textbox", { name: "What should change?" })
    expect(field.getAttribute("placeholder")).toBe("Ask an agent to fix line 61…")
    rtl.fireEvent.focus(field)
    expect((field as HTMLTextAreaElement).value).toContain("Line 61: Bad key")
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Open line 61" }))
    await view.findByRole("textbox", { name: /factory\.yaml/ })
    await rtl.waitFor(() =>
      expect(
        [...view.container.querySelectorAll('.fac-yaml-lnum[data-active="true"]')].map(words),
      ).toEqual(["61"]),
    )
  })

  const noDraft: FactoryDraftApi = {
    read: async () => null,
    begin: async () => {},
    merge: async () => {},
    save: async () => ({ saved: true }),
    discard: async () => {},
  }

  test("while the agent's draft waits, values rest, nothing resets and the draft has its ways out", async () => {
    let settled = ""
    const draftApi: FactoryDraftApi = {
      ...noDraft,
      read: async () => (settled ? null : (draftOfDelivery as unknown as FactoryDraftState)),
      save: async () => {
        settled = "used"
        return { saved: true }
      },
    }
    const { view, inPanel, stage } = open("acme-delivery", { api: ownApi().api, draftApi })
    await stage("plan")
    await inPanel().findByText("The agent's draft")
    expect(view.getAllByTestId("factory-draft")).toHaveLength(1)
    expect(inPanel().queryByRole("button", { name: /^Memory: (?:Auto|Read-only|Off)$/ })).toBeNull()
    expect(inPanel().queryByRole("button", { name: /^Reset/ })).toBeNull()
    expect(inPanel().queryByTestId("factory-ask")).toBeNull()
    rtl.fireEvent.click(inPanel().getByRole("button", { name: "Use it" }))
    await inPanel().findByTestId("factory-ask")
    expect(settled).toBe("used")
  })
})

test("a built-in factory says its values as words, and asking for a change copies it first", async () => {
  const { view, inPanel, stage } = open("ql/bugfix")
  await stage("root-cause")
  expect(inPanel().getByText("Built in. Copy it to change it.")).toBeTruthy()
  expect(inPanel().queryByRole("button", { name: /^Your approval: Ask/ })).toBeNull()
  const field = inPanel().getByRole("textbox", { name: "What should change?" })
  rtl.fireEvent.focus(field)
  rtl.fireEvent.change(field, { target: { value: "Ask twice" } })
  rtl.fireEvent.click(await inPanel().findByRole("button", { name: "Copy and start…" }))
  expect(await view.findByTestId("factory-copy-dialog")).toBeTruthy()
})

test("copying Standard promises the full copy it writes, not Standard's updates", async () => {
  const { view, inPanel, stage } = open("ql/standard")
  await stage("plan")
  const field = inPanel().getByRole("textbox", { name: "What should change?" })
  rtl.fireEvent.focus(field)
  rtl.fireEvent.change(field, { target: { value: "Ask twice" } })
  rtl.fireEvent.click(await inPanel().findByRole("button", { name: "Copy and start…" }))
  const words = (await view.findByTestId("factory-copy-dialog")).textContent
  expect(words).toContain("A full copy with your current defaults")
  expect(words).toContain("Later updates to Standard do not reach it.")
  expect(words).not.toContain("Extends")
})

describe("what is changed while a save runs", () => {
  /** acme-delivery on a disk that checks the digest, and whose answers wait until they are let go. */
  function slowDisk({ refuses = false } = {}) {
    const ref = { projectId: "platform", checkoutId: "", factoryId: "acme-delivery" }
    const waiting: (() => void)[] = []
    const wait = () => new Promise<void>((go) => waiting.push(go))
    const texts: string[] = []
    const disk = async () =>
      texts.at(-1) ?? (await demoFactoryApi.readFile(ref, "factory.yaml")).content
    const digest = () => `disk-${texts.length}`
    const get: FactoryBrowserApi["get"] = async (asked) => {
      const read = await demoFactoryApi.get(asked)
      return { ...read, spec: editedSpec(read.spec, await disk()), treeDigest: digest() }
    }
    const api: FactoryBrowserApi = {
      ...demoFactoryApi,
      get,
      readFile: async (asked, relPath) => {
        const file = await demoFactoryApi.readFile(asked, relPath)
        return relPath === "factory.yaml"
          ? { ...file, content: await disk(), digest: digest() }
          : file
      },
      commitDraft: async (draft) => {
        const [file] = draft.files
        await wait()
        if (refuses) throw new ApiError("The disk is full.", 500, "write_failed")
        if (!file || file.expectedDigest !== digest()) {
          const now = { relPath: "factory.yaml", diskDigest: digest(), diskContent: await disk() }
          return { conflict: true, conflicts: [now] }
        }
        texts.push(file.content)
        const { spec, readiness } = await get(draft.ref)
        return { saved: true, treeDigest: digest(), spec, gitVisibility: readiness.gitVisibility }
      },
    }
    const letGo = async () => {
      await rtl.waitFor(() => expect(waiting.length).toBeGreaterThan(0))
      await rtl.act(async () => waiting.shift()?.())
    }
    return { api, texts, letGo, wait }
  }

  async function opened(api: FactoryBrowserApi, over: Partial<FactoryPageProps> = {}) {
    const page = open("acme-delivery", { api, ...over })
    const { view, inPanel, stage } = page
    await stage("plan")
    const memory = async (name: RegExp) => {
      rtl.fireEvent.click(
        await inPanel().findByRole("button", { name: /^Memory: (?:Auto|Read-only|Off)$/ }),
      )
      rtl.fireEvent.click(await view.findByRole("menuitem", { name }))
    }
    const press = (name: string) =>
      rtl.fireEvent.click(inPanel().getByRole("button", { name, exact: true } as never))
    return { ...page, memory, press }
  }
  const planMemory = (text: string | undefined) =>
    /^ {4}plan:[\s\S]*?memory: "?([a-z-]+)"?/m.exec(text ?? "")?.[1]

  test("a newer choice stays unsaved on top of the saved file, and is saved next", async () => {
    const { api, texts, letGo } = slowDisk()
    const { inPanel, memory, press } = await opened(api)
    await memory(/^Off/)
    await inPanel().findByText("1 change not saved")
    press("Save")
    await memory(/^Read-only/)
    await letGo()
    await inPanel().findByText("Saved: Off")
    expect(inPanel().getByText("1 change not saved")).toBeTruthy()
    expect(planMemory(texts.at(-1))).toBe("off")
    press("Save")
    await letGo()
    await rtl.waitFor(() => expect(inPanel().queryByText(/not saved/)).toBeNull())
    expect(texts.map(planMemory)).toEqual(["off", "read-only"])
  })

  test("the old value chosen again meanwhile is a change of the file that was just saved", async () => {
    const { api, texts, letGo } = slowDisk()
    const { inPanel, memory, press } = await opened(api)
    await memory(/^Off/)
    press("Save")
    press("Reset Memory")
    await letGo()
    await inPanel().findByText("Saved: Off")
    expect(inPanel().getByRole("button", { name: "Memory: Auto" })).toBeTruthy()
    expect(planMemory(texts.at(-1))).toBe("off")
  })

  /** What another window of the App writes; `told` is false while this one has not heard of it yet. */
  function otherWindow(content: string, told = true) {
    const KEY = "qualitylayer-factory-drafts"
    const all = JSON.parse(localStorage.getItem(KEY) ?? "{}")
    const [key = ""] = Object.keys(all)
    localStorage.setItem(
      KEY,
      JSON.stringify({ ...all, [key]: { content, baseDigest: all[key].baseDigest } }),
    )
    if (told) window.dispatchEvent(new StorageEvent("storage", { key: KEY }))
    return () => JSON.parse(localStorage.getItem(KEY) ?? "{}")[key]?.content
  }

  test.each([true, false])(
    "another window's words survive the save here and show here (told: %p)",
    async (told) => {
      const { api, texts, letGo } = slowDisk()
      const { view, inPanel, memory, press } = await opened(api)
      await memory(/^Off/)
      press("Save")
      const theirs = "# theirs\nname: acme-delivery\n"
      const left = await rtl.act(async () => otherWindow(theirs, told))
      await letGo()
      await rtl.waitFor(() => expect(texts).toHaveLength(1))
      expect(left()).toBe(theirs)
      await inPanel().findByText(/not saved/)
      rtl.fireEvent.click(view.getByRole("button", { name: "YAML" }))
      const field = (await view.findByLabelText("factory.yaml editor")) as HTMLTextAreaElement
      await rtl.waitFor(() => expect(field.value).toBe(theirs))
      rtl.fireEvent.change(field, { target: { value: `# both\n${theirs}` } })
      expect(left()).toBe(`# both\n${theirs}`)
      // Their words come first where they arrive under a key press; Discard drops only what it shows.
      const newer = "# newer\nname: acme-delivery\n"
      otherWindow(newer, false)
      rtl.fireEvent.change(field, { target: { value: `# lost race\n${theirs}` } })
      expect(left()).toBe(newer)
      await rtl.waitFor(() => expect(field.value).toBe(newer))
    },
  )

  test("a refused save keeps both choices; the old value again leaves nothing unsaved", async () => {
    const { api, texts, letGo } = slowDisk({ refuses: true })
    const { inPanel, memory, press } = await opened(api)
    await memory(/^Off/)
    press("Save")
    await memory(/^Read-only/)
    await letGo()
    await inPanel().findByText("The disk is full.")
    expect(inPanel().getByRole("button", { name: "Memory: Read-only" })).toBeTruthy()
    press("Save")
    press("Reset Memory")
    await letGo()
    await rtl.waitFor(() => expect(inPanel().queryByRole("button", { name: "Save" })).toBeNull())
    expect(texts).toEqual([])
  })

  test("words typed in the YAML editor stay, and Discard there shows the saved file", async () => {
    const { api, texts, letGo } = slowDisk()
    const { view } = await opened(api)
    rtl.fireEvent.click(view.getByRole("button", { name: "YAML" }))
    const field = (await view.findByLabelText("factory.yaml editor")) as HTMLTextAreaElement
    await rtl.waitFor(() => expect(field.value).toContain("name:"))
    const type = (value: string) => rtl.fireEvent.change(field, { target: { value } })
    const press = (name: string) => rtl.fireEvent.click(view.getByRole("button", { name }))
    const first = `# one\n${field.value}`
    type(first)
    press("Save")
    type(`# two\n${first}`)
    await letGo()
    await view.findByText("Saved factory.yaml.")
    expect(field.value).toBe(`# two\n${first}`)
    expect(view.getByTestId("yaml-unsaved")).toBeTruthy()
    press("Save")
    await letGo()
    await rtl.waitFor(() => expect(view.queryByTestId("yaml-unsaved")).toBeNull())
    expect(texts).toEqual([first, `# two\n${first}`])

    type(`# three\n${first}`)
    press("Save")
    press("Discard")
    await letGo()
    await rtl.waitFor(() => expect(field.value).toBe(`# three\n${first}`))
    expect(view.queryByTestId("yaml-unsaved")).toBeNull()
  })

  test("the values rest while an agent takes over the draft, and come back when it cannot start", async () => {
    const { api, wait, letGo } = slowDisk()
    const begun: string[] = []
    const draftApi: FactoryDraftApi = {
      read: async () => null,
      begin: async (_ref, text) => {
        begun.push(text ?? "")
        await wait()
        throw new Error("The draft folder is full.")
      },
      merge: async () => {},
      save: async () => ({ saved: true }),
      discard: async () => {},
    }
    const { RunProvider } = await import("../../src/ui/run-context.tsx")
    const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
    const installed = [{ agent: "claude-code", runnable: true, models: [] }] as never
    const adapter = {
      ...createDemoRunAdapter(),
      list: async () => [],
      support: () => ({ supported: true, canStart: true, canConfigure: true }),
    }
    const view = rtl.render(
      <RunProvider adapter={adapter}>
        <FactoryPage
          projectId="platform"
          initialFactoryId="acme-delivery"
          projects={PROJECTS}
          api={api}
          draftApi={draftApi}
          agents={{ config: DEFAULT_CONFIG, installed }}
        />
      </RunProvider>,
    )
    const panel = rtl.within(await view.findByTestId("factory-panel"))
    rtl.fireEvent.click(view.container.querySelector('[data-bp-node="plan"]') as Element)
    const memory = async (name: RegExp) => {
      rtl.fireEvent.click(
        await panel.findByRole("button", { name: /^Memory: (?:Auto|Read-only|Off)$/ }),
      )
      rtl.fireEvent.click(await view.findByRole("menuitem", { name }))
    }
    await memory(/^Off/)
    const field = panel.getByRole("textbox", { name: "What should change?" })
    rtl.fireEvent.focus(field)
    rtl.fireEvent.change(field, { target: { value: "Add a check" } })
    const start = await panel.findByRole("button", { name: "Start" })
    await rtl.waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(start)
    await rtl.waitFor(() => expect(begun).toHaveLength(1))
    expect(planMemory(begun[0])).toBe("off")
    const choice = () => panel.queryByRole("button", { name: "Memory: Off" })
    expect(choice()).toBeNull()
    expect(panel.queryByRole("button", { name: "Reset Memory" })).toBeNull()
    expect((panel.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    await letGo()
    await panel.findByText("The draft folder is full.")
    expect(choice()).toBeTruthy()
    expect(panel.getByText("1 change not saved")).toBeTruthy()
  })
})
