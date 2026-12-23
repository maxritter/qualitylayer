import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { Project } from "../../src/ui/api.ts"
import type { ProductDesignClient, ProductWorkspaceResponse } from "../../src/ui/api-product.ts"
import { parseRoute, routeHash } from "../../src/ui/hooks.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { pressMenu } from "../helpers/pressMenu.ts"

const rtl: Rtl = await mountDom()
const { ProductPage } = await import("../../src/ui/product/ProductPage.tsx")
const { SidebarTopChrome } = await import("../../src/ui/sidebar-status-groups.tsx")
const { TaskRail } = await import("../../src/ui/sidebar/TaskRail.tsx")
const { renderDockAgentEmpty } = await import("../../src/ui/app-dock-empty.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const PROJECTS: Project[] = [
  { id: "stays-web", name: "stays-web", paths: ["/tmp/stays-web"], lastSeen: 1 },
  { id: "empty-repo", name: "empty-repo", paths: ["/tmp/empty-repo"], lastSeen: 1 },
]

function initializedData(stale = false): Extract<ProductWorkspaceResponse, { initialized: true }> {
  return {
    initialized: true,
    projectId: "stays-web",
    projectName: "stays-web",
    revision: "rev_1",
    product: {
      v: 1,
      id: "prd_stays",
      name: "Stays",
      brief: "Transparent short-stay marketplace.",
      goals: [{ id: "g1", goal: "Easy booking", measure: "< 10 min" }],
      productPrinciples: "",
      designRules: "## 2. Shaded sheet\n- Applies to: Sheet\n- Check: dim is on\n",
      targetUsers: "## Guests\nFamilies planning trips.",
      personas: [
        {
          id: "per_guests",
          name: "Guests",
          context: "Families planning trips.",
          goals: [],
          needs: ["Upfront total price"],
          painPoints: [],
        },
      ],
      defaultDesignArtifact: "stays-app",
    },
    principles: [
      {
        number: 1,
        id: "pri_1",
        rule: "Show total price",
        why: "Trust",
        check: "Every price is total",
      },
    ],
    principlesMd: "# Principles\n",
    initiatives: [],
    prd: {
      v: 1,
      fingerprint: "fp1",
      epics: [
        { id: "epc_1", name: "Search for a stay", summary: "Search", storyIds: ["S1", "S2"] },
      ],
      stories: [
        {
          id: "S1",
          epicId: "epc_1",
          title: "Search listings",
          summary: "Results screen",
          acceptanceCriteria: ["Shows cards"],
          screenIds: ["scr_res"],
          ruleRefs: ["Principle 1"],
          linkedTask: { slug: "t1", id: "stays-web~t1", stage: "verify", title: "Search" },
        },
        {
          id: "S2",
          epicId: "epc_1",
          title: "Show total price upfront",
          summary: "Detail + breakdown sheet",
          acceptanceCriteria: ["Total price visible"],
          screenIds: ["scr_det"],
          ruleRefs: ["Principle 1"],
          linkedTask: null,
        },
      ],
    },
    agentDocs: {
      stale,
      manifest: null,
      brief: "# Agent Brief: Stays",
      principles: "# Agent Principles\n- P1: Show total price",
      designRules: "# Agent Design Rules\n- R2: dim=true",
      personas: "# Agent Personas\n- Guests",
    },
  }
}

describe("Product route, peer sidebar item, and ProductPage", () => {
  test("parses and serializes #/product/:projectId/:tab routes", () => {
    expect(parseRoute("#/product")).toEqual({ view: "product" })
    expect(parseRoute("#/product/stays-web/brief")).toEqual({
      view: "product",
      project: "stays-web",
      tab: "brief",
    })
    expect(routeHash({ view: "product" })).toBe("#/product")
    expect(routeHash({ view: "product", project: "stays-web", tab: "personas" })).toBe(
      "#/product/stays-web/personas",
    )
  })

  test("SidebarTopChrome places Product between Home and Artifacts", () => {
    const onProduct = mock(() => {})
    const view = rtl.render(
      <SidebarTopChrome
        machines={null}
        onHome={() => {}}
        onHide={() => {}}
        onOpenSearch={() => {}}
        route={{ view: "product" }}
        homeWaiting={2}
        onProduct={onProduct}
        onArtifacts={() => {}}
      />,
    )
    const prodBtn = view.getByTestId("product-place")
    expect(prodBtn.getAttribute("aria-current")).toBe("page")
    rtl.fireEvent.click(prodBtn)
    expect(onProduct).toHaveBeenCalled()

    rtl.cleanup()
    const railProduct = mock(() => {})
    const railView = rtl.render(
      <TaskRail
        you={[]}
        running={[]}
        idle={[]}
        open={null}
        route={{ view: "product" }}
        go={() => {}}
        now={1}
        interaction={false}
        projectOf={() => ({ letters: "ST", color: "teal", label: "Stays" })}
        homeWaiting={0}
        onHome={() => {}}
        onProduct={railProduct}
        onArtifacts={() => {}}
        onExpand={() => {}}
        updateReady={false}
      />,
    )
    const railProdBtn = railView.getByTestId("rail-product")
    expect(railProdBtn.getAttribute("aria-current")).toBe("page")
    rtl.fireEvent.click(railProdBtn)
    expect(railProduct).toHaveBeenCalled()
  })

  test("ProductPage renders uninitialized empty state and initializes on click", async () => {
    const initProduct = mock(async () => ({}))
    const client = {
      getProduct: async () => ({
        initialized: false as const,
        projectId: "empty-repo",
        projectName: "empty-repo",
      }),
      initProduct,
    } as unknown as ProductDesignClient

    const view = rtl.render(
      <ProductPage
        projects={PROJECTS}
        routeProject="empty-repo"
        go={() => {}}
        client={client}
        initialData={{
          initialized: false,
          projectId: "empty-repo",
          projectName: "empty-repo",
        }}
      />,
    )
    expect(view.getByTestId("product-empty-state")).toBeTruthy()
    rtl.fireEvent.click(view.getByTestId("product-init-btn"))
    expect(initProduct).toHaveBeenCalledWith("empty-repo", { name: "empty-repo" })
  })

  test("ProductPage shows PRD stories, starts task from S2, edits Brief, and toggles Human/Agent views", async () => {
    const startStoryTask = mock(async () => ({
      already: false,
      task: "t-s2",
      id: "stays-web~t-s2",
      title: "S2",
      stage: "plan",
      from: "product:story:S2",
    }))
    const go = mock(() => {})
    const client = {
      getProduct: async () => initializedData(true),
      startStoryTask,
      syncAgentDocs: async () => ({}),
      updateProductDoc: async () => ({}),
      syncPrd: async () => initializedData().prd,
      checkProduct: async () => ({
        ok: true,
        findings: [],
        checkedScreens: 2,
        checkedFlows: 1,
        passedRules: 4,
      }),
    } as unknown as ProductDesignClient

    const view = rtl.render(
      <ProductPage
        projects={PROJECTS}
        routeProject="stays-web"
        routeTab="prd"
        go={go}
        client={client}
        initialData={initializedData(false)}
      />,
    )
    expect(view.getByTestId("story-row-S1")).toBeTruthy()
    expect(view.getByTestId("artifact-side")).toBeTruthy()
    expect(view.getByTestId("product-sidebar-files")).toBeTruthy()
    rtl.fireEvent.click(view.getByTestId("start-story-S2"))
    expect(startStoryTask).toHaveBeenCalledWith("stays-web", "S2")

    // Render Brief tab with stale Agent docs, toggle Human/Agent, and verify mutation error surfaces cleanly
    rtl.cleanup()
    const failingClient = {
      ...client,
      syncAgentDocs: async () => {
        throw new Error("stale revision conflict")
      },
    } as unknown as ProductDesignClient
    const briefView = rtl.render(
      <ProductPage
        projects={PROJECTS}
        routeProject="stays-web"
        routeTab="brief"
        go={go}
        client={failingClient}
        initialData={initializedData(true)}
      />,
    )
    expect(briefView.getByTestId("agent-docs-stale-banner")).toBeTruthy()
    expect(briefView.getByTestId("brief-content").textContent).toContain("Transparent short-stay")
    rtl.fireEvent.click(briefView.getByRole("radio", { name: "For agents" }))
    expect(briefView.getByTestId("brief-content").textContent).toContain("# Agent Brief: Stays")
    rtl.fireEvent.click(briefView.getByRole("button", { name: "Update it" }))
    await new Promise((r) => setTimeout(r, 10))
    expect(briefView.getByTestId("product-error").textContent).toContain("stale revision conflict")
  })

  test("Product map keeps distinct outcomes and routes empty Personas and Design to their next steps", () => {
    const data = initializedData()
    data.principles = []
    data.product.personas = []
    data.product.defaultDesignArtifact = undefined
    data.product.goals.push({ id: "g2", goal: "Keep costs low", measure: "Total price shown" })
    data.initiatives = [
      {
        id: "i1",
        name: "Easy booking",
        problem: "Booking takes too long",
        impact: "Fewer abandoned bookings",
        personaIds: [],
        epicIds: ["epc_1"],
      },
    ]
    const epic = data.prd.epics[0]
    if (epic) epic.initiativeId = "i1"
    const go = mock()
    const client = { compareMakekit: mock() } as unknown as ProductDesignClient
    const props = { projects: PROJECTS, routeProject: "stays-web", go, client, initialData: data }
    const view = rtl.render(<ProductPage {...props} routeTab="prd" />)
    expect(view.getByRole("heading", { level: 1, name: "Product" })).toBeTruthy()
    expect(view.getAllByText("Easy booking")).toHaveLength(1)
    expect(view.getByText("Measure: < 10 min")).toBeTruthy()
    expect(view.getByText("Keep costs low")).toBeTruthy()
    expect(view.queryByText("0 principles")).toBeNull()
    // In the order a product grows: say it, design it, plan it; importing comes last.
    const tabs = view.getByRole("tablist", { name: "Product sections" })
    expect(
      rtl
        .within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent?.replace(/\d+$/, "")),
    ).toEqual(["Brief & principles", "Design", "Product map", "Personas", "Research", "MakeKit"])
    view.rerender(<ProductPage {...props} routeTab="personas" />)
    rtl.fireEvent.click(view.getByRole("button", { name: "Open product brief" }))
    expect(go).toHaveBeenLastCalledWith({ view: "product", project: "stays-web", tab: "brief" })
    view.rerender(<ProductPage {...props} routeTab="research" />)
    rtl.fireEvent.click(view.getByRole("button", { name: "Import from MakeKit" }))
    expect(go).toHaveBeenLastCalledWith({ view: "product", project: "stays-web", tab: "makekit" })
    view.rerender(<ProductPage {...props} routeTab="design" />)
    rtl.fireEvent.click(view.getByRole("button", { name: "Open Artifacts" }))
    expect(go).toHaveBeenLastCalledWith({ view: "artifacts" })
  })

  test("a new product opens on its brief, takes a design of the project and never passes an empty check", async () => {
    const data = initializedData()
    data.product.defaultDesignArtifact = undefined
    data.product.brief = ""
    data.prd = { v: 1, fingerprint: "", epics: [], stories: [] }
    const calls: unknown[] = []
    const client = {
      getProduct: async () => data,
      listDesigns: async () => [{ name: "flow", title: "Checkout flow" }],
      checkProduct: async () => ({ checkedScreens: 0, findings: [] }),
      updateProductDoc: async (...args: unknown[]) => calls.push(["doc", ...args]),
      syncPrd: async (...args: unknown[]) => calls.push(["sync", ...args]),
    } as unknown as ProductDesignClient
    const go = mock()
    const props = { projects: PROJECTS, routeProject: "stays-web", go, client }
    const view = rtl.render(<ProductPage {...props} />)
    expect(await view.findByRole("button", { name: "Write brief" })).toBeTruthy()

    await pressMenu(rtl, "Product actions", "Check design")
    const notice = await view.findByTestId("product-notice")
    expect(notice.textContent).toBe(
      "Nothing to check yet. Choose a design on the Design tab first.",
    )
    expect(notice.classList.contains("pass")).toBe(false)

    view.rerender(<ProductPage {...props} routeTab="prd" />)
    expect(view.queryByRole("button", { name: "Sync from flows" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Choose a design" }))
    expect(go).toHaveBeenLastCalledWith({ view: "product", project: "stays-web", tab: "design" })

    view.rerender(<ProductPage {...props} routeTab="design" />)
    rtl.fireEvent.click(await view.findByRole("button", { name: "Use this design" }))
    await view.findByText("This product now uses Checkout flow.")
    expect(calls).toEqual([
      ["doc", "stays-web", { defaultDesignArtifact: "flow", ifMatch: "rev_1" }],
      ["sync", "stays-web"],
    ])
  })

  test("ProductPage binds productAgent without defaultDesignArtifact and renderDockAgentEmpty returns launcher on #/product", () => {
    const bound: { projectId: string; file: string; title: string }[] = []
    const noDesign = initializedData(false)
    delete noDesign.product.defaultDesignArtifact
    rtl.render(
      <ProductPage
        projects={PROJECTS}
        routeProject="stays-web"
        routeTab="prd"
        go={() => {}}
        initialData={noDesign}
        productAgent={(target) => {
          bound.push(target)
          return <div data-testid="bound-product-agent" />
        }}
      />,
    )
    expect(bound).toEqual([
      {
        projectId: "stays-web",
        file: ".qualitylayer/product/product.json",
        title: "Stays",
      },
    ])

    const empty = renderDockAgentEmpty({
      route: { view: "product", project: "stays-web", tab: "prd" },
      workspaceMode: "agent",
      workspaceKey: "product:stays-web",
      artifactDetail: true,
      artifactAddress: {
        scope: "project",
        id: "stays-web",
        file: ".qualitylayer/product/product.json",
      },
      standaloneArtifactAddress: {
        scope: "project",
        id: "stays-web",
        file: ".qualitylayer/product/product.json",
      },
      artifactBinding: {
        route: "product:stays-web",
        address: {
          scope: "project",
          id: "stays-web",
          file: ".qualitylayer/product/product.json",
        },
        title: "Stays",
      },
      subagents: [],
      config: null,
      outside: false,
      showOutside: () => {},
      plainTerminal: { open: () => {} },
    } as never)
    expect(empty).toBeDefined()
  })

  test("ProductPage groups stories by epic, hides raw screen ULIDs, uses calm Start buttons, and renders standard SidebarButton", () => {
    const data = initializedData(false)
    data.screenNames = { scr_res: "Search results" }
    const [firstStory, secondStory] = data.prd.stories
    if (firstStory) firstStory.title = "Search for a stay: Search listings"
    if (secondStory) secondStory.screenIds = ["scr_01M7QR5HBXJRNW1F7KWCA87C32"]

    const view = rtl.render(
      <ProductPage
        projects={PROJECTS}
        routeProject="stays-web"
        routeTab="prd"
        go={() => {}}
        initialData={data}
      />,
    )

    // Standard right sidebar icon button (no custom "Sidebar" blue button)
    expect(view.getByTestId("sidebar-button")).toBeTruthy()
    expect(view.queryByTestId("product-sidebar-toggle")).toBeNull()

    // Epic group renders & strips redundant epic prefix from story title
    const epic = view.getByTestId("epic-group-epc_1")
    expect(epic.textContent).toContain("Search for a stay")
    expect(view.getByTestId("story-row-S1").textContent).toContain("Search listings")
    expect(view.getByTestId("story-row-S1").textContent).not.toContain(
      "Search for a stay: Search listings",
    )

    // Human screen name shown; raw ULID never shown
    expect(view.getByTestId("story-row-S1").textContent).toContain("Search results")
    expect(view.getByTestId("story-row-S2").textContent).not.toContain(
      "scr_01M7QR5HBXJRNW1F7KWCA87C32",
    )
    expect(view.getByTestId("story-row-S2").textContent).toContain("1 screen")

    // Start button is calm secondary (not primary)
    const startBtn = view.getByTestId("start-story-S2")
    expect(startBtn.className).not.toContain("primary")

    // Collapsing epic hides story rows
    rtl.fireEvent.click(epic.querySelector("button") as HTMLButtonElement)
    expect(view.queryByTestId("story-row-S1")).toBeNull()
  })
})

test("an open brief saves against the revision from Edit, even after a refresh", async () => {
  const updateProductDoc = mock(async () => ({}))
  const client = {
    updateProductDoc,
    syncAgentDocs: async () => ({}),
  } as unknown as ProductDesignClient
  const props = {
    projects: PROJECTS,
    routeProject: "stays-web",
    routeTab: "brief" as const,
    go: mock(),
    client,
  }
  const view = rtl.render(<ProductPage {...props} initialData={initializedData()} />)
  rtl.fireEvent.click(await view.findByText("Edit brief"))
  rtl.fireEvent.change(view.getByLabelText("Brief Markdown"), { target: { value: "Window A" } })
  const newer = initializedData()
  newer.revision = "rev_2"
  newer.product.brief = "Window B"
  view.rerender(<ProductPage {...props} initialData={newer} />)
  rtl.fireEvent.click(view.getByText("Save brief"))
  expect(updateProductDoc).toHaveBeenCalledWith("stays-web", {
    brief: "Window A",
    ifMatch: "rev_1",
  })
})

test("reading the product again after a save keeps what the person typed on another tab", async () => {
  let reads = 0
  let answer = () => {}
  const client = {
    getProduct: () => {
      reads++
      if (reads === 1) return Promise.resolve(initializedData())
      return new Promise((resolve) => {
        answer = () => resolve(initializedData())
      })
    },
    updateProductDoc: async () => ({}),
    syncAgentDocs: async () => ({}),
    compareMakekit: mock(),
  } as unknown as ProductDesignClient
  const props = { projects: PROJECTS, routeProject: "stays-web", go: mock(), client }
  const view = rtl.render(<ProductPage {...props} routeTab="brief" />)
  rtl.fireEvent.click(await view.findByText("Edit brief"))
  rtl.fireEvent.click(view.getByText("Save brief"))
  await rtl.waitFor(() => expect(reads).toBe(2))
  view.rerender(<ProductPage {...props} routeTab="makekit" />)
  const folder = () => view.getByLabelText("MakeKit folder path") as HTMLInputElement
  rtl.fireEvent.change(folder(), { target: { value: "/tmp/booking" } })
  await rtl.act(async () => answer())
  expect(folder().value).toBe("/tmp/booking")
})

test("a failed brief write keeps the text available to retry", async () => {
  const client = {
    updateProductDoc: async () => {
      throw new Error("Offline")
    },
  } as unknown as ProductDesignClient
  const view = rtl.render(
    <ProductPage
      projects={PROJECTS}
      routeProject="stays-web"
      routeTab="brief"
      go={mock()}
      client={client}
      initialData={initializedData()}
    />,
  )
  rtl.fireEvent.click(await view.findByText("Edit brief"))
  rtl.fireEvent.change(view.getByLabelText("Brief Markdown"), { target: { value: "Keep me" } })
  rtl.fireEvent.click(view.getByText("Save brief"))
  await view.findByText("Offline")
  expect((view.getByLabelText("Brief Markdown") as HTMLTextAreaElement).value).toBe("Keep me")
})

test("a failed Save brief replaces the previous check result", async () => {
  const client = {
    checkProduct: async () => ({ checkedScreens: 1, findings: [] }),
    updateProductDoc: async () => {
      throw new Error("Offline")
    },
  } as unknown as ProductDesignClient
  const view = rtl.render(
    <ProductPage
      projects={PROJECTS}
      routeProject="stays-web"
      routeTab="brief"
      go={mock()}
      client={client}
      initialData={initializedData()}
    />,
  )
  await pressMenu(rtl, "Product actions", "Check design")
  await view.findByTestId("product-notice")
  rtl.fireEvent.click(view.getByText("Edit brief"))
  rtl.fireEvent.click(view.getByText("Save brief"))
  await view.findByText("Offline")
  expect(view.queryByTestId("product-notice")).toBeNull()
})

test("a clean design report describes only built-in checks", async () => {
  const client = {
    checkProduct: async () => ({ checkedScreens: 2, findings: [] }),
  } as unknown as ProductDesignClient
  const view = rtl.render(
    <ProductPage
      projects={PROJECTS}
      routeProject="stays-web"
      routeTab="brief"
      go={mock()}
      client={client}
      initialData={initializedData()}
    />,
  )
  await pressMenu(rtl, "Product actions", "Check design")
  expect((await view.findByTestId("product-notice")).textContent).toContain(
    "Built-in checks passed on 2 screens",
  )
})
