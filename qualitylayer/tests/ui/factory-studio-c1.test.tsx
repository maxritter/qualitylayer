// Wave C1 Factories: stage-scoped Standard Config with honest rollback, stale validation clearing,
// session drafts that survive leaving the page, the 9-blueprint gallery, route-owned factory
// switching (no revert to Standard), copy collision protection and the factories route.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import type {
  FactoryBrowserApi,
  FactoryDiscoveryEntry,
  FactoryParameterDef,
  FactorySpec,
  FactoryStageDef,
  FactoryTeammateReadiness,
} from "../../src/factory-contracts.ts"
import type { StandardDefaultsApi, StandardDefaultsState } from "../../src/ui/api-factories.ts"
import builtins from "../../src/ui/demo/factory-builtins.json"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ApiError } = await import("../../src/ui/http.ts")
const { standardConfigGroups, patchFor, humanizeKey, paramHint } = await import(
  "../../src/ui/factory/standard-config.ts"
)
const { FactoryStandardConfig } = await import("../../src/ui/factory/FactoryStandardConfig.tsx")
const { FactoryBlueprint } = await import("../../src/ui/factory/FactoryBlueprint.tsx")
const { FactoryDirectory } = await import("../../src/ui/factory/FactoryDirectory.tsx")
const { FactoryPage } = await import("../../src/ui/factory/FactoryPage.tsx")
const { nameProblem } = await import("../../src/ui/factory/FactoryCopyDialog.tsx")
const { resetDrafts } = await import("../../src/ui/factory/factory-drafts.ts")
const { parseRoute, routeHash } = await import("../../src/ui/hooks-route.ts")
const { useState } = await import("react")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
beforeEach(() => resetDrafts())

const tri = (id: string, stage: string, def: string, extra: Partial<FactoryParameterDef> = {}) =>
  ({
    id,
    type: "enum",
    choices: [
      { value: "off", label: "Off" },
      { value: "auto", label: "Auto" },
      { value: "always", label: "Always" },
    ],
    default: def,
    scope: "task",
    locked: false,
    advanced: false,
    stage,
    ...extra,
  }) as FactoryParameterDef
const bool = (id: string, stage: string, def: boolean, extra: Partial<FactoryParameterDef> = {}) =>
  ({
    id,
    type: "boolean",
    default: def,
    scope: "task",
    locked: false,
    advanced: false,
    stage,
    ...extra,
  }) as FactoryParameterDef
const choice = (id: string, stage: string, def: string, values: string[], labels: string[]) =>
  ({
    id,
    type: "enum",
    choices: values.map((value, i) => ({ value, label: labels[i] })),
    default: def,
    scope: "task",
    locked: false,
    advanced: false,
    stage,
  }) as FactoryParameterDef

const stage = (id: string, name: string, surface: string, to?: string): FactoryStageDef =>
  ({
    id,
    displayName: name,
    worker: "lead",
    runner: "ql/agent",
    surface,
    gates: {},
    gateOrder: [],
    to: to ? [{ stage: to }] : [],
  }) as unknown as FactoryStageDef

function standardSpec(values: Record<string, string | boolean> = {}): FactorySpec {
  const params: Record<string, FactoryParameterDef> = {
    planApproval: choice("planApproval", "plan", "ask", ["ask", "skip"], ["Ask me", "Skip"]),
    designReview: tri("designReview", "plan", "off", { scope: "preset" }),
    sessionMode: choice(
      "sessionMode",
      "implement",
      "same",
      ["same", "fresh"],
      ["Same session", "Fresh session"],
    ),
    finalApproval: choice("finalApproval", "verify", "ask", ["ask", "skip"], ["Ask me", "Skip"]),
    independentReview: tri("independentReview", "verify", "auto"),
    secondOpinion: tri("secondOpinion", "verify", "off"),
    securityScans: tri("securityScans", "verify", "auto"),
    scanSecrets: bool("scanSecrets", "verify", true, { group: "securityScans" }),
    scanDependencies: bool("scanDependencies", "verify", true, { group: "securityScans" }),
    scanWorkflows: bool("scanWorkflows", "verify", true, { group: "securityScans" }),
    scanRiskyCode: bool("scanRiskyCode", "verify", true, { group: "securityScans" }),
    sonar: bool("sonar", "verify", true),
    pullRequest: choice(
      "pullRequest",
      "verify",
      "ready",
      ["ready", "draft"],
      ["Ready for review", "Draft"],
    ),
    approvalCadence: choice("approvalCadence", "", "two-gates", ["two-gates"], ["Plan + Verify"]),
    planHandover: choice(
      "planHandover",
      "",
      "continue",
      ["continue", "fresh"],
      ["Continue", "Fresh"],
    ),
  }
  ;(params.approvalCadence as { supersededBy?: string[] }).supersededBy = [
    "planApproval",
    "finalApproval",
  ]
  ;(params.planHandover as { supersededBy?: string[] }).supersededBy = ["sessionMode"]
  for (const [id, value] of Object.entries(values)) {
    const def = params[id]
    if (def) params[id] = { ...def, default: value } as FactoryParameterDef
  }
  return {
    id: "ql/standard",
    name: "Standard",
    builtIn: true,
    relDir: null,
    kind: "task",
    parameters: params,
    suites: {},
    reviews: {},
    diagnostics: [],
    valid: true,
    automations: {},
    triggers: [],
    blueprint: {
      foreman: "lead",
      start: [{ stage: "plan" }],
      stageOrder: ["plan", "implement", "verify"],
      stages: {
        plan: stage("plan", "Plan", "plan", "implement"),
        implement: stage("implement", "Implement", "build", "verify"),
        verify: stage("verify", "Verify", "verify"),
      },
    },
  } as unknown as FactorySpec
}

function defaultsState(spec: FactorySpec, revision = "r1"): StandardDefaultsState {
  return {
    scope: "personal",
    parameters: {},
    personal: {},
    project: {},
    builtin: Object.fromEntries(
      Object.entries(standardSpec().parameters).map(([k, d]) => [k, d.default]),
    ),
    spec,
    revision,
    overlayRevision: revision,
  }
}

/** The Blueprint with nothing chosen, as Standard opens. */
const drawn = {
  runs: [],
  mode: "visual" as const,
  onModeChange: () => {},
  selectedStageId: null,
  onSelectStage: () => {},
  yamlContent: "",
  yamlDigest: "",
  yamlLoading: false,
  yamlReadOnly: true,
  onYamlChange: () => {},
  onYamlValidate: async () => ({ valid: true, diagnostics: [] }),
  onYamlSave: async () => ({ saved: true as const }),
  onYamlReload: async () => {},
  onOpenAutomations: () => {},
  onOpenDefinitionFile: () => {},
}

describe("Standard Config grouping", () => {
  test("orders Plan → Implement → Verify, hides superseded keys and nests scanners", () => {
    const groups = standardConfigGroups(standardSpec())
    expect(groups.map((g) => g.label)).toEqual(["Plan", "Implement", "Verify"])
    expect(groups.map((g) => g.rows.map((r) => r.id))).toEqual([
      ["planApproval", "designReview"],
      ["sessionMode"],
      [
        "finalApproval",
        "independentReview",
        "secondOpinion",
        "securityScans",
        "sonar",
        "pullRequest",
      ],
    ])
    const scans = groups[2]?.rows.find((r) => r.id === "securityScans")
    expect(scans?.children.map((c) => c.id)).toEqual([
      "scanSecrets",
      "scanDependencies",
      "scanWorkflows",
      "scanRiskyCode",
    ])
    expect(humanizeKey("scanRiskyCode")).toBe("Scan risky code")
  })

  test("an approval on Skip no longer says the person approves", () => {
    const { planApproval, finalApproval } = standardSpec().parameters
    if (!planApproval || !finalApproval) throw new Error("Missing approvals")
    expect(paramHint(planApproval, "ask")).toContain("You approve")
    expect(paramHint(planApproval, "skip")).toBe("The agent builds the plan without asking you.")
    expect(paramHint(finalApproval, "skip")).toContain("without your approval")
  })

  test("the drawing leaves out an approval on Skip", () => {
    const labels = (choice: string) => {
      const base = builtins.factories["ql/standard"].spec as unknown as FactorySpec
      const planApproval = { ...base.parameters.planApproval, default: choice }
      const spec = {
        ...base,
        parameters: { ...base.parameters, planApproval },
      } as unknown as FactorySpec
      const view = rtl.render(<FactoryBlueprint {...drawn} spec={spec} />)
      const text = view.container.textContent ?? ""
      rtl.cleanup()
      return text
    }
    expect(labels("ask")).toContain("Plan approval")
    expect(labels("skip")).not.toContain("Plan approval")
    expect(labels("skip")).toContain("Final approval")
  })

  test("Final approval Skip also skips Plan approval", () => {
    expect(patchFor("finalApproval", "skip", standardSpec())).toEqual({
      finalApproval: "skip",
      planApproval: "skip",
    })
  })
})

function ConfigHarness({ api }: { api: StandardDefaultsApi }) {
  const [filter, setFilter] = useState("")
  return (
    <FactoryStandardConfig
      spec={standardSpec()}
      project={null}
      api={api}
      stageFilter={filter}
      onStageFilter={setFilter}
      onRefineWithAgent={() => {}}
      onCopyToRepository={() => {}}
    />
  )
}

describe("Standard Config saving", () => {
  test("a refused save rolls back to the saved value and says why beside the row", async () => {
    const writes: unknown[] = []
    const api: StandardDefaultsApi = {
      read: async () => defaultsState(standardSpec()),
      write: async (_t, patch) => {
        writes.push(patch)
        throw new ApiError("Reload Standard defaults before saving.", 409, "conflict")
      },
      reset: async () => defaultsState(standardSpec()),
    }
    rtl.render(<ConfigHarness api={api} />)
    const group = await rtl.screen.findByRole("radiogroup", { name: "Design review" })
    const always = rtl.within(group).getByRole("radio", { name: "Always" })
    rtl.fireEvent.click(always)
    await rtl.screen.findByTestId("standard-save-error-designReview")
    expect(writes).toEqual([{ designReview: "always" }])
    expect(rtl.within(group).getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe(
      "true",
    )
    expect(always.getAttribute("aria-checked")).toBe("false")
    expect(rtl.screen.getByTestId("standard-save-banner").textContent).toContain("not saved")
    expect(rtl.screen.getByRole("button", { name: "Reapply my choice" })).toBeTruthy()
  })

  test("a successful save shows the server's value and Saved", async () => {
    const api: StandardDefaultsApi = {
      read: async () => defaultsState(standardSpec()),
      write: async () => defaultsState(standardSpec({ designReview: "always" }), "r2"),
      reset: async () => defaultsState(standardSpec()),
    }
    rtl.render(<ConfigHarness api={api} />)
    const group = await rtl.screen.findByRole("radiogroup", { name: "Design review" })
    rtl.fireEvent.click(rtl.within(group).getByRole("radio", { name: "Always" }))
    await rtl.screen.findByText("Saved · new tasks use it")
    expect(
      rtl.within(group).getByRole("radio", { name: "Always" }).getAttribute("aria-checked"),
    ).toBe("true")
    expect(rtl.screen.queryByText("Approval cadence")).toBeNull()
  })

  test("the stage filter shows only that stage, and All stages brings every stage back", async () => {
    const api: StandardDefaultsApi = {
      read: async () => defaultsState(standardSpec()),
      write: async () => defaultsState(standardSpec()),
      reset: async () => defaultsState(standardSpec()),
    }
    const { container } = rtl.render(<ConfigHarness api={api} />)
    const filter = await rtl.screen.findByRole("radiogroup", { name: "Show settings for" })
    rtl.fireEvent.click(rtl.within(filter).getByRole("radio", { name: "Verify" }))
    await rtl.waitFor(() =>
      expect(
        [...container.querySelectorAll("[data-stage]")].map((n) => n.getAttribute("data-stage")),
      ).toEqual(["verify"]),
    )
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "All stages" }))
    await rtl.waitFor(() => expect(container.querySelectorAll("[data-stage]").length).toBe(3))
  })
})

describe("Blueprint YAML validation", () => {
  test("an edit clears the green result of the previous text", async () => {
    const props = {
      spec: {
        ...standardSpec(),
        builtIn: false,
        id: "team",
        relDir: ".qualitylayer/factories/team",
      } as FactorySpec,
      runs: [],
      mode: "yaml" as const,
      onModeChange: () => {},
      selectedStageId: null,
      onSelectStage: () => {},
      yamlDigest: "d1",
      yamlLoading: false,
      yamlReadOnly: false,
      onYamlChange: () => {},
      onYamlValidate: async () => ({ valid: true, diagnostics: [] }),
      onYamlSave: async () => ({ saved: true as const }),
      onYamlReload: async () => {},
      onOpenAutomations: () => {},
      onOpenDefinitionFile: () => {},
    }
    const view = rtl.render(<FactoryBlueprint {...props} yamlContent={"name: team\n"} />)
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Validate" }))
    await rtl.waitFor(() =>
      expect(rtl.screen.getByTestId("yaml-check-result").textContent).toContain("this exact text"),
    )
    view.rerender(<FactoryBlueprint {...props} yamlContent={"name: [unclosed\n"} />)
    expect(rtl.screen.getByTestId("yaml-check-result").textContent).toContain(
      "Changed since the last check",
    )
    expect(rtl.screen.queryByText(/this exact text/)).toBeNull()
  })
})

const builtinIds = [
  "standard",
  "ci-flake-healer",
  "version-upgrade",
  "performance-fix",
  "delivery",
  "docs-and-release",
  "hotfix",
  "migration-zero-downtime",
  "data-logic-change",
  "pr-review-triage",
  "security-hardening",
  "watcher",
]
const builtinEntries: FactoryDiscoveryEntry[] = builtinIds.map((name) => ({
  id: `ql/${name}`,
  name: name === "standard" ? "Standard" : name,
  builtIn: true,
  kind: name === "watcher" ? "automation" : name === "pr-review-triage" ? "review" : "task",
  relDir: null,
  valid: true,
  errorCount: 0,
  warningCount: 0,
  stageCount: 3,
  stages: [],
  triggerSummary: "",
  gitShareState: "unknown",
}))

describe("Factories directory", () => {
  test("shows every built-in blueprint behind one card, with Copy and Adapt in its menu", async () => {
    const copied: string[] = []
    rtl.render(
      <FactoryDirectory
        scope="builtin"
        projects={[{ id: "p1", name: "assistant" }]}
        builtins={builtinEntries}
        repoFactories={[]}
        defaultFor={() => "ql/standard"}
        loading={false}
        error={null}
        onScope={() => {}}
        onOpen={() => {}}
        onNewFactory={() => {}}
        onCopy={(id) => copied.push(id)}
        onAsk={() => {}}
        onRetry={() => {}}
      />,
    )
    expect(rtl.screen.getByTestId("directory-standard")).toBeTruthy()
    const gallery = rtl.screen.getByTestId("blueprint-gallery")
    expect(gallery.querySelectorAll("article").length).toBe(11)
    rtl.fireEvent.click(
      rtl.within(rtl.screen.getByTestId("blueprint-card-hotfix")).getByRole("button", {
        name: /^Actions for/,
      }),
    )
    rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Copy to repository…" }))
    expect(copied).toEqual(["ql/hotfix"])
    expect(rtl.screen.queryByRole("heading", { name: "Your factories" })).toBeNull()
  })

  test("a card starts a task or a review with its factory, and still opens it; an automation starts none", () => {
    const started: unknown[] = []
    const opened: string[] = []
    rtl.render(
      <FactoryDirectory
        scope="p1"
        projects={[{ id: "p1", name: "assistant" }]}
        builtins={builtinEntries.map((entry) =>
          entry.id === "ql/delivery" ? { ...entry, valid: false } : entry,
        )}
        repoFactories={[]}
        defaultFor={() => "ql/standard"}
        loading={false}
        error={null}
        onScope={() => {}}
        onOpen={(id) => opened.push(id)}
        onNewFactory={() => {}}
        onNewTask={(factory) => started.push(factory)}
        onCopy={() => {}}
        onAsk={() => {}}
        onRetry={() => {}}
      />,
    )
    const { getByRole, getByTestId } = rtl.screen
    rtl.fireEvent.click(getByRole("button", { name: "New task with hotfix" }))
    rtl.fireEvent.click(getByRole("button", { name: "New review with pr-review-triage" }))
    rtl.fireEvent.click(getByRole("button", { name: "New task with Standard" }))
    expect(started).toMatchObject([
      { id: "ql/hotfix", name: "hotfix", kind: "task", projectId: "p1" },
      { id: "ql/pr-review-triage", kind: "review", projectId: "p1" },
      { id: "ql/standard", name: "Standard", kind: "task" },
    ])
    expect(opened).toEqual([])
    // An automation starts itself, and a factory with errors starts nothing.
    for (const name of ["watcher", "delivery"])
      expect(
        rtl.within(getByTestId(`blueprint-card-${name}`)).queryByTestId("factory-start"),
      ).toBeNull()
    rtl.fireEvent.click(getByRole("button", { name: "hotfix" }))
    expect(opened).toEqual(["ql/hotfix"])
  })

  const own = (projectId: string, id: string, over: Partial<FactoryDiscoveryEntry> = {}) =>
    ({
      ...builtinEntries[1],
      id,
      name: id,
      builtIn: false,
      projectId,
      ...over,
    }) as FactoryDiscoveryEntry
  const repositories = [
    { id: "w", name: "shop/web" },
    { id: "a", name: "shop/api" },
    { id: "c", name: "shop/cli" },
  ]

  function directory(over: Partial<Parameters<typeof FactoryDirectory>[0]> = {}) {
    const calls: unknown[] = []
    rtl.render(
      <FactoryDirectory
        scope="all"
        projects={repositories}
        builtins={builtinEntries}
        repoFactories={[
          own("w", "release"),
          own("w", "nightly", { kind: "automation" }),
          own("a", "release", { valid: false, errorCount: 2 }),
        ]}
        defaultFor={(id) => (id === "w" ? "release" : id === "a" ? "ql/hotfix" : "ql/standard")}
        loading={false}
        error={null}
        onScope={() => {}}
        onOpen={(...args) => calls.push(["open", ...args])}
        onNewFactory={(...args) => calls.push(["new", ...args])}
        onNewTask={(factory) => calls.push(["start", factory.id, factory.projectId])}
        onCopy={() => {}}
        onAsk={(entry) => calls.push(["refine", entry.id, entry.projectId])}
        onRetry={() => {}}
        {...over}
      />,
    )
    return calls
  }
  const search = (value: string) =>
    rtl.fireEvent.change(rtl.screen.getByLabelText("Find a factory or repository"), {
      target: { value },
    })

  test("a repository's own factories are cards above the built-in ones, repository by repository", async () => {
    const calls = directory()
    const { getByRole, getByTestId, getAllByRole } = rtl.screen
    expect(getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "StandardRecommended",
      "Your factories",
      "For one kind of work",
    ])
    const grid = getByTestId("own-factories")
    expect(
      [...grid.querySelectorAll("article")].map((card) => card.getAttribute("data-testid")),
    ).toEqual(["own-card-a-release", "own-card-w-release", "own-card-w-nightly"])
    expect(grid.textContent).not.toContain("stage")
    expect(grid.textContent).not.toContain("Git")

    // The same name in two repositories: each control says which one it is.
    rtl.fireEvent.click(getByRole("button", { name: "release in shop/web" }))
    rtl.fireEvent.click(getByRole("button", { name: "New task with release in shop/web" }))
    // One with errors says so, still opens and starts nothing; an automation starts itself.
    const broken = rtl.within(getByTestId("own-card-a-release"))
    expect(broken.getByText("2 errors")).toBeTruthy()
    expect(broken.queryByTestId("factory-start")).toBeNull()
    expect(rtl.within(getByTestId("own-card-w-nightly")).queryByTestId("factory-start")).toBeNull()

    const menu = "Actions for release in shop/web"
    rtl.fireEvent.click(getByRole("button", { name: menu }))
    rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Refine with agent" }))
    rtl.fireEvent.click(getByRole("button", { name: menu }))
    rtl.fireEvent.click(
      await rtl.screen.findByRole("menuitem", { name: "New factory in shop/web" }),
    )
    expect(calls).toEqual([
      ["open", "release", "w"],
      ["start", "release", "w"],
      ["refine", "release", "w"],
      ["new", "w"],
    ])
  })

  test("a factory in two checkouts of one repository is one card", () => {
    directory({
      repoFactories: [
        own("w", "release", { checkoutId: "first" }),
        own("w", "release", { checkoutId: "second" }),
        own("a", "release"),
      ],
    })
    expect(rtl.screen.getByTestId("own-factories").querySelectorAll("article")).toHaveLength(2)
  })

  test("the built-in ones alone wait for no repository", () => {
    directory({ scope: "builtin", repoFactories: [], loading: true })
    expect(rtl.screen.getByTestId("blueprint-gallery")).toBeTruthy()
    expect(rtl.screen.queryByRole("status")).toBeNull()
  })

  test("the factory new tasks use says so on its own card, built-in or not", () => {
    directory()
    const { getByTestId } = rtl.screen
    expect(getByTestId("own-card-w-release").textContent).toContain("Default in shop/web")
    expect(getByTestId("own-card-a-release").textContent).not.toContain("Default")
    expect(getByTestId("blueprint-card-hotfix").textContent).toContain("Default in shop/api")
    expect(getByTestId("directory-standard").textContent).toContain("Default in shop/cli")
    rtl.cleanup()
    directory({ defaultFor: () => "ql/standard" })
    expect(getByTestId("directory-standard").textContent).toContain("Default in 3 repositories")
    rtl.cleanup()
    directory({ defaultFor: () => "ql/hotfix" })
    expect(getByTestId("directory-standard").textContent).not.toContain("Default")
  })

  test("search finds by repository, also one without a factory of its own", () => {
    directory()
    const { getByTestId, queryByTestId, getByText } = rtl.screen
    search("shop/web")
    expect(getByTestId("own-factories").querySelectorAll("article")).toHaveLength(2)
    expect(queryByTestId("blueprint-gallery")).toBeNull()
    search("shop/cli")
    expect(queryByTestId("own-factories")).toBeNull()
    expect(getByTestId("no-own-factory").textContent).toContain(
      "New tasks in shop/cli use Standard",
    )
    search("nothing like it")
    expect(queryByTestId("no-own-factory")).toBeNull()
    expect(getByText("No factory matches")).toBeTruthy()
  })

  test("without a factory of its own the page says what is used and offers to make one", () => {
    const { getByRole, getByTestId, queryByTestId } = rtl.screen
    let calls = directory({ scope: "a", repoFactories: [] })
    expect(getByTestId("no-own-factory").textContent).toContain("New tasks in shop/api use hotfix")
    rtl.fireEvent.click(getByRole("button", { name: "New factory in shop/api" }))
    expect(calls).toEqual([["new", "a"]])
    rtl.cleanup()

    calls = directory({ repoFactories: [] })
    const none = getByTestId("no-own-factory")
    expect(none.textContent).toContain("None yet")
    rtl.fireEvent.click(rtl.within(none).getByRole("button", { name: "New factory" }))
    expect(calls).toEqual([["new", undefined]])
    rtl.cleanup()

    // Neither while the repositories are still read nor when that failed.
    directory({ repoFactories: [], loading: true })
    expect(queryByTestId("no-own-factory")).toBeNull()
    expect(queryByTestId("blueprint-gallery")).toBeNull()
    rtl.cleanup()
    directory({ repoFactories: [], error: "Could not list factories." })
    expect(queryByTestId("no-own-factory")).toBeNull()
    expect(getByTestId("blueprint-gallery")).toBeTruthy()
  })

  test("a copy name that already exists is refused before anything is written", () => {
    expect(nameProblem("delivery", new Set(["delivery"]))).toContain("Already exists")
    expect(nameProblem("Bad Name", new Set())).toContain("lowercase")
    expect(nameProblem("delivery-v2", new Set(["delivery"]))).toBeNull()
  })
})

describe("factories route", () => {
  test("keeps tab and scope across a reload", () => {
    const hash = routeHash({
      view: "factories",
      factoryId: "ql/watcher",
      project: "p1",
      tab: "automations",
    })
    expect(hash).toBe("#/factories/ql%2Fwatcher?project=p1&tab=automations")
    expect(parseRoute(hash)).toEqual({
      view: "factories",
      factoryId: "ql/watcher",
      project: "p1",
      tab: "automations",
    })
    expect(parseRoute(routeHash({ view: "factories", scope: "builtin" }))).toEqual({
      view: "factories",
      scope: "builtin",
    })
  })
})

function fakeFactoryApi(opts: { delay?: (id: string) => number } = {}) {
  const files: Record<string, string> = {
    "ql/standard": "name: Standard\n",
    team: "name: Team\nblueprint: {}\n",
  }
  const specs: Record<string, FactorySpec> = {
    "ql/standard": standardSpec(),
    "ql/delivery": { ...standardSpec(), id: "ql/delivery", name: "Delivery" },
    team: {
      ...standardSpec(),
      id: "team",
      name: "Team",
      builtIn: false,
      relDir: ".qualitylayer/factories/team",
    } as FactorySpec,
  }
  const readiness = {
    bindings: [],
    gitVisibility: { overall: "committed", files: [] },
    unconsentedItems: [],
    requiredTools: [],
    unsupportedCapabilities: [],
    validDefinition: true,
    readyOnThisMachine: true,
  } as unknown as FactoryTeammateReadiness
  const requested: string[] = []
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const api = {
    list: async (projectId: string) =>
      projectId === "builtin"
        ? { checkoutId: "", factories: builtinEntries, defaultFactory: "ql/standard" }
        : {
            checkoutId: "c1",
            factories: [
              ...builtinEntries.slice(0, 1),
              {
                ...builtinEntries[1],
                id: "team",
                name: "Team",
                builtIn: false,
                relDir: ".qualitylayer/factories/team",
                projectId: "p1",
              } as FactoryDiscoveryEntry,
            ],
            defaultFactory: "ql/standard",
          },
    get: async (ref: { factoryId: string }) => {
      requested.push(ref.factoryId)
      await wait(opts.delay?.(ref.factoryId) ?? 0)
      const spec = specs[ref.factoryId]
      if (!spec) throw new Error("missing")
      return { spec, readiness, treeDigest: `t-${ref.factoryId}` }
    },
    runs: async () => ({ runs: [] }),
    automations: async () => ({ items: [] }),
    sharedPages: async () => [],
    components: {
      list: async () => ({ components: [], catalogDigest: "" }),
      grants: async () => ({ grants: [], epoch: 0 }),
    },
    readFile: async (ref: { factoryId: string }) => ({
      content: files[ref.factoryId] ?? "",
      digest: "d",
      files: ["factory.yaml"],
    }),
    validateDraft: async () => ({ valid: true, diagnostics: [] }),
    commitDraft: async () => ({ conflict: true, conflicts: [] }),
  } as unknown as FactoryBrowserApi
  return { api, requested }
}

describe("Factory Studio", () => {
  test("Let Git see it uses the displayed digest and refreshes after a conflict", async () => {
    const { api } = fakeFactoryApi()
    const get = api.get
    const sent: (string | null)[] = []
    api.get = async (ref) => {
      const detail = await get(ref)
      detail.readiness.gitVisibility = {
        overall: "ignored",
        files: [],
        runtimeFilesStillIgnored: true,
        suggestedGitignorePatch: "patch",
        gitignoreDigest: sent.length ? "changed" : "original",
      }
      return detail
    }
    api.applyGitignorePatch = async (_, digest) => {
      sent.push(digest)
      throw new Error(".gitignore changed on disk.")
    }
    rtl.render(<FactoryPage projectId="p1" initialFactoryId="team" api={api} />)
    const apply = async () => rtl.fireEvent.click(await rtl.screen.findByText("Let Git see it"))
    await apply()
    await rtl.screen.findByText(".gitignore changed on disk.")
    await apply()
    expect(sent).toEqual(["original", "changed"])
  })

  test("Definition labels both the tree and selected file with the blueprint id", async () => {
    const { api } = fakeFactoryApi()
    rtl.render(<FactoryPage projectId="" initialFactoryId="ql/delivery" api={api} />)
    rtl.fireEvent.click(await rtl.screen.findByText("Definition"))
    expect(await rtl.screen.findByText("ql/delivery/")).toBeTruthy()
    expect(await rtl.screen.findByText("ql/delivery/factory.yaml")).toBeTruthy()
  })

  test("a slow response never switches the page back to Standard", async () => {
    const { api, requested } = fakeFactoryApi({ delay: (id) => (id === "ql/standard" ? 40 : 5) })
    const navigations: string[] = []
    function Host() {
      const [factoryId, setFactoryId] = useState("ql/standard")
      return (
        <FactoryPage
          projectId="p1"
          initialFactoryId={factoryId}
          api={api}
          onNavigate={(next) => {
            navigations.push(next.factoryId ?? "")
            if (next.factoryId) setFactoryId(next.factoryId)
          }}
        />
      )
    }
    rtl.render(<Host />)
    rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: /^Switch factory/ }))
    rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: /^Team/ }))
    await new Promise((r) => setTimeout(r, 80))
    expect(navigations).toEqual(["team"])
    expect(rtl.screen.getByRole("heading", { level: 1 }).textContent).toBe("Team")
    expect(requested.at(-1)).toBe("team")
  })

  test("a factory just copied is looked up again before it is called missing", async () => {
    const { api } = fakeFactoryApi()
    const read = api.list
    let copied = false
    api.list = async (projectId, checkout) => {
      const listed = await read(projectId, checkout)
      if (projectId === "builtin" || copied) await new Promise((r) => setTimeout(r, 30))
      return copied || projectId === "builtin"
        ? listed
        : { ...listed, factories: listed.factories.filter(({ id }) => id !== "team") }
    }
    const page = (projectId: string, factoryId: string) => (
      <FactoryPage
        projectId={projectId}
        initialFactoryId={factoryId}
        api={api}
        onNavigate={() => {}}
      />
    )
    const opened = async (name: string) => {
      await rtl.screen.findByRole("heading", { level: 1, name })
      await rtl.screen.findByRole("button", { name: "YAML" })
    }
    // From the built-in one alone, and from the repository the copy goes into.
    for (const from of ["", "p1"]) {
      copied = false
      const view = rtl.render(page(from, "ql/delivery"))
      await opened("Delivery")
      copied = true
      view.rerender(page("p1", "team"))
      expect(rtl.screen.getByRole("status").textContent).toBe("Loading factory…")
      expect(rtl.screen.queryByTestId("factory-not-found")).toBeNull()
      await opened("Team")
      view.rerender(page("p1", "gone"))
      expect(rtl.screen.queryByTestId("factory-not-found")).toBeNull()
      expect((await rtl.screen.findByTestId("factory-not-found")).textContent).toContain("gone")
      view.unmount()
    }
  })

  test("an unsaved YAML draft survives leaving Factories and returns with its Unsaved mark", async () => {
    const { api } = fakeFactoryApi()
    const first = rtl.render(<FactoryPage projectId="p1" initialFactoryId="team" api={api} />)
    rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "YAML" }))
    const editor = (await rtl.screen.findByLabelText("factory.yaml editor")) as HTMLTextAreaElement
    await rtl.waitFor(() => expect(editor.value).toContain("name: Team"))
    rtl.fireEvent.change(editor, { target: { value: "# Audit draft\nname: Team\n" } })
    first.unmount()

    rtl.render(<FactoryPage projectId="p1" initialFactoryId="team" api={api} />)
    rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "YAML" }))
    const again = (await rtl.screen.findByLabelText("factory.yaml editor")) as HTMLTextAreaElement
    await rtl.waitFor(() => expect(again.value).toContain("# Audit draft"))
    expect(rtl.screen.getByTestId("yaml-unsaved")).toBeTruthy()
    rtl.fireEvent.click(rtl.screen.getByRole("button", { name: /^Switch factory/ }))
    const option = await rtl.screen.findByRole("menuitem", { name: /^Team/ })
    expect(option.textContent).toContain("Unsaved changes")
  })
})
