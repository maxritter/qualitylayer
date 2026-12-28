import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import type { Route } from "../../src/ui/hooks-route.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { pickField } from "../helpers/fieldSelect.ts"
import { pressMenu } from "../helpers/pressMenu.ts"

const rtl = await mountDom()
const { Overview } = await import("../../src/ui/board/Overview.tsx")
const { BoardHeader } = await import("../../src/ui/board/BoardHeader.tsx")
const { CardDialog } = await import("../../src/ui/board/CardDialog.tsx")
const { InboxView } = await import("../../src/ui/board/BoardLists.tsx")
const { linksTo } = await import("../../src/ui/board/BoardLinks.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const idea: BoardCard = {
  id: "B-1",
  title: "Export receipts",
  priority: "high",
  agent: "claude-code",
  state: "idea",
  updated: 1,
  context: [
    { kind: "feedback", text: "Batch invoice copies", source: "Beta user" },
    {
      kind: "plan",
      text: "Export plan",
      ref: "checkout~chat-export",
      section: "chat-plan.md",
      revision: "r1",
    },
    {
      kind: "artifact",
      text: "Receipt design",
      ref: ".qualitylayer/artifacts/checkout/receipt.html",
      section: "receipt-summary",
    },
    { kind: "story", text: "Download receipts", ref: "product:story:PAY-41" },
    { kind: "research", text: "Finance interview", ref: "product:research:finance" },
  ],
}
const active: BoardCard = {
  ...idea,
  id: "B-3",
  title: "Review queue migration",
  state: "needs-you",
  stage: "plan",
  status: "Review the Plan",
  task: "checkout~queue",
  context: [],
}
const board: BoardState = {
  revision: 3,
  paused: false,
  agents: ["codex", "claude-code"],
  cards: [
    idea,
    {
      ...idea,
      id: "B-2",
      title: "Batch updates",
      state: "scheduled",
      context: [],
      dependsOn: "B-3",
    },
    active,
  ],
  inbox: [{ id: "R-1", text: "Export every month", source: "Beta" }],
  activity: [],
}

test("renders four columns and keeps upcoming starts out of the running count", () => {
  const open = mock()
  const go = mock<(route: Route) => void>()
  const renders = rtl.render(
    <Overview
      go={go}
      board={board}
      search=""
      filter="all"
      add={mock()}
      open={open}
      history={mock()}
      mutate={mock(async () => true)}
      busy={false}
    />,
  )
  for (const title of ["Ideas", "With agents", "Needs you", "Shipped"]) {
    expect(renders.getByRole("region", { name: title })).toBeDefined()
  }
  const agents = rtl.within(renders.getByRole("region", { name: "With agents" }))
  expect(agents.getByRole("heading", { name: "With agents 0" })).toBeDefined()
  expect(agents.getByText("Up next · 1")).toBeDefined()
  expect(agents.getByText("Waiting for B-3")).toBeDefined()
  // A card waiting for the person opens its task, as Home's rows do; an idea opens its dialog.
  rtl.fireEvent.click(renders.getByText("Review queue migration"))
  expect(go).toHaveBeenCalledWith({ view: "task", id: "checkout~queue", doc: null })
  expect(open).not.toHaveBeenCalled()
  rtl.fireEvent.click(renders.getByText("Export receipts"))
  expect(open).toHaveBeenCalledWith("B-1")
})

test("shows five newest shipments and searches evidence in Ideas", () => {
  const shipments: BoardCard[] = Array.from({ length: 6 }, (_, index) => ({
    ...idea,
    id: `B-${index + 5}`,
    title: `Shipment ${index}`,
    state: "shipped",
    shipped: `2026-12-0${index + 1}`,
    updated: 6 - index,
  }))
  const props = {
    add: mock(),
    open: mock(),
    history: mock(),
    mutate: mock(async () => true),
    busy: false,
  }
  const model = { ...board, cards: [...board.cards, ...shipments] }
  const renders = rtl.render(
    <Overview {...props} go={mock()} board={model} search="" filter="all" />,
  )
  expect(renders.queryByText("Shipment 0")).toBeNull()
  expect(renders.getByText("Shipment 5")).toBeDefined()
  renders.rerender(
    <Overview
      {...props}
      go={mock()}
      board={model}
      search="batch invoice copies"
      filter="product"
    />,
  )
  expect(renders.getByText("Export receipts")).toBeDefined()
  expect(renders.queryByText("Batch updates")).toBeNull()
})

test("shows planning timing, sends an atomic revisioned start, and leaves assigned planner alone when opening evidence", async () => {
  const go = mock<(route: Route) => void>()
  const mutate = mock(async () => true)
  const close = mock()
  const renders = rtl.render(
    <CardDialog
      card={idea}
      board={{ ...board, paused: true }}
      project="checkout"
      reports={board.inbox}
      go={go}
      close={close}
      mutate={mutate}
      busy={false}
      error=""
    />,
  )
  rtl.fireEvent.click(renders.getByRole("button", { name: "Export plan" }))
  expect(go).toHaveBeenLastCalledWith({
    view: "task",
    id: "checkout~chat-export",
    doc: "chat-plan.md",
  })
  rtl.fireEvent.click(renders.getByRole("button", { name: "Receipt design" }))
  expect(go).toHaveBeenLastCalledWith({
    view: "artifact",
    project: "checkout",
    file: ".qualitylayer/artifacts/checkout/receipt.html",
    at: "receipt-summary",
  })
  rtl.fireEvent.click(renders.getByRole("button", { name: "Download receipts" }))
  expect(go).toHaveBeenLastCalledWith({
    view: "product",
    project: "checkout",
    tab: "prd",
    record: "PAY-41",
  })
  rtl.fireEvent.click(renders.getByRole("button", { name: "Finance interview" }))
  expect(go).toHaveBeenLastCalledWith({
    view: "product",
    project: "checkout",
    tab: "research",
    record: "finance",
  })
  rtl.fireEvent.click(renders.getByRole("button", { name: "Start when available" }))
  await rtl.waitFor(() => expect(close).toHaveBeenCalled())
  expect(mutate).toHaveBeenCalledWith(
    expect.objectContaining({
      op: "start",
      revision: 3,
      agent: "claude-code",
      reports: ["R-1"],
      context: idea.context,
    }),
  )
})

test("provides keyboard-accessible ordering without starting agents and locks linked workflow cards", async () => {
  const go = mock<(route: Route) => void>()
  const mutate = mock(async () => true)
  const props = {
    project: "checkout",
    reports: [],
    go,
    close: mock(),
    mutate,
    busy: false,
    error: "",
  }
  const model = { ...board, cards: [idea, { ...idea, id: "B-4" }, active] }
  const renders = rtl.render(<CardDialog key="idea" {...props} board={model} card={idea} />)
  await pressMenu(rtl, "Card actions", "Move down")
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ op: "reorder", id: idea.id, index: 1 }),
    ),
  )
  renders.rerender(<CardDialog key="workflow" {...props} board={model} card={active} />)
  expect(renders.queryByRole("button", { name: "Card actions" })).toBeNull()
  rtl.fireEvent.click(renders.getByRole("button", { name: "Review the Plan" }))
  expect(go).toHaveBeenLastCalledWith({ view: "task", id: "checkout~queue", doc: null })
})

test.each([
  ["Answer a question", null, "plan"],
  ["Start the build", "implement", undefined],
  ["Review the change", "verify", undefined],
  ["Continue task", null, undefined],
] as const)("opens the task destination for %s", (status, doc, focus) => {
  const go = mock()
  const view = rtl.render(
    <CardDialog
      card={{ ...active, status }}
      board={board}
      project="checkout"
      reports={[]}
      go={go}
      close={mock()}
      busy={false}
      mutate={mock(async () => true)}
      error=""
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: status }))
  expect(go).toHaveBeenCalledWith({
    view: "task",
    id: active.task,
    doc,
    ...(focus ? { focus } : {}),
  })
})

test("captures feedback without linking it and preserves the user's selection until grouping", async () => {
  const mutate = mock(async () => true)
  const select = mock()
  const group = mock()
  const renders = rtl.render(
    <InboxView
      reports={board.inbox}
      selected={[]}
      select={select}
      group={group}
      mutate={mutate}
      busy={false}
    />,
  )
  rtl.fireEvent.change(renders.getByRole("textbox", { name: "Source" }), {
    target: { value: "Support" },
  })
  rtl.fireEvent.change(renders.getByRole("textbox", { name: "Feedback" }), {
    target: { value: "Please add receipts" },
  })
  rtl.fireEvent.click(renders.getByRole("button", { name: "Capture" }))
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith({
      op: "capture",
      source: "Support",
      text: "Please add receipts",
    }),
  )
  rtl.fireEvent.click(renders.getByRole("checkbox"))
  expect(select).toHaveBeenCalledWith(["R-1"])
  expect(group).not.toHaveBeenCalled()
})

test("keeps artifact associations scoped to exact files and sections", () => {
  const file = ".qualitylayer/artifacts/checkout/receipt.html"
  expect(linksTo(idea, { file, section: "receipt-summary" })).toBe(true)
  expect(linksTo(idea, { file })).toBe(true)
  expect(linksTo(idea, { file, section: "other-section" })).toBe(false)
  expect(linksTo(idea, { file: "receipt.html" })).toBe(false)
  expect(linksTo(active, { task: "checkout~queue" })).toBe(true)
  expect(linksTo(active, { task: "other~queue" })).toBe(false)
})

test("links selected reports through the project Board endpoint and isolates another project", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const adapter = createDemoBoard({
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "local-demo",
  })
  const originalFetch = globalThis.fetch
  const answer = demoAnswers("", adapter)
  globalThis.fetch = mock(
    async (input, init) => (await answer(input, init)) ?? new Response("", { status: 404 }),
  ) as unknown as typeof fetch
  const projects = [
    { id: "pay", name: "Payments", paths: ["/demo/pay"], lastSeen: 1 },
    { id: "web", name: "Website", paths: ["/demo/web"], lastSeen: 1 },
  ]
  const go = mock<(route: Route) => void>()
  try {
    const rendered = rtl.render(<BoardPage projects={projects} project="pay" go={go} />)
    await rendered.findByText("Export a month of invoices at once")
    rtl.fireEvent.click(rendered.getByRole("button", { name: /Inbox/ }))
    const reports = rendered.getAllByRole("checkbox")
    rtl.fireEvent.click(reports[0] as HTMLElement)
    rtl.fireEvent.click(reports[1] as HTMLElement)
    rtl.fireEvent.click(rendered.getByRole("button", { name: "Link to idea" }))
    rtl.fireEvent.click(rendered.getByRole("button", { name: /B-24 · Export/ }))
    expect(go).toHaveBeenLastCalledWith({ view: "board", project: "pay", card: "B-24" })
    rendered.rerender(<BoardPage projects={projects} project="pay" card="B-24" go={go} />)
    rtl.fireEvent.click(rendered.getByRole("button", { name: "Save" }))
    await rtl.waitFor(() => {
      expect(go).toHaveBeenLastCalledWith({ view: "board", project: "pay" }, true)
      expect(adapter.read("pay").inbox.map(({ id }) => id)).toEqual(["R-3"])
      expect(
        adapter.read("pay").cards[0]?.context.filter(({ kind }) => kind === "feedback"),
      ).toHaveLength(4)
    })
    rendered.rerender(<BoardPage projects={projects} project="web" go={go} />)
    await rendered.findByText("Save an idea to get started.")
    expect(rendered.queryByText("Export a month of invoices at once")).toBeNull()
  } finally {
    globalThis.fetch = originalFetch
  }
})

test.each([false, true])(
  "hands an idea off on drop when the planning slot is busy=%p",
  (busySlot) => {
    const mutate = mock(async () => true)
    const open = mock()
    const cards = busySlot
      ? [...board.cards, { ...active, id: "B-4", state: "active" as const, status: "Planning" }]
      : board.cards
    const rendered = rtl.render(
      <Overview
        go={mock()}
        board={{ ...board, cards }}
        search=""
        filter="all"
        add={mock()}
        open={open}
        history={mock()}
        mutate={mutate}
        busy={false}
      />,
    )
    const tile = rendered.getByRole("button", { name: /B-1.*Export receipts/ })
    const lane = rendered.getByRole("region", { name: "With agents" })
    const dataTransfer = { setData: mock(), effectAllowed: "", dropEffect: "" }
    rtl.fireEvent.dragStart(tile, { dataTransfer })
    rtl.fireEvent.dragOver(lane, { dataTransfer })
    expect(
      rtl
        .within(lane)
        .getByText(busySlot ? "Schedule Claude Code" : "Start planning with Claude Code"),
    ).toBeDefined()
    rtl.fireEvent.drop(lane, { dataTransfer })
    expect(mutate).toHaveBeenCalledWith({ op: "start", id: "B-1", revision: 3 })
    expect(open).not.toHaveBeenCalled()
  },
)

test("an idea can reselect a changed Product story in place", async () => {
  const source = {
    kind: "story" as const,
    text: "Revised receipt",
    ref: "product:story:PAY-41",
    revision: "v2",
  }
  const save = mock(async (_a: unknown) => true)
  const dialog = rtl.render(
    <CardDialog
      project="checkout"
      board={{ ...board, sources: [source] }}
      card={idea}
      reports={[]}
      go={mock()}
      close={mock()}
      mutate={save}
      busy={false}
      error=""
    />,
  )
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Remove product story" }))
  rtl.fireEvent.click(dialog.getByText("Add context"))
  rtl.fireEvent.change(dialog.getByLabelText("Context type"), { target: { value: "story" } })
  rtl.fireEvent.change(dialog.getByLabelText("Source"), { target: { value: "1" } })
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Save" }))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ id: idea.id, context: expect.arrayContaining([source]) }),
  )
})

test("the combined board starts an idea with its own project and revision", () => {
  const groups = ["store", "payments"].map((project, i) => ({
    project,
    name: project,
    board: { ...board, revision: i + 10, cards: [{ ...idea, title: `${project} work` }] },
  }))
  const open = mock()
  const mutate = mock(async () => true)
  const rendered = rtl.render(
    <Overview
      go={mock()}
      groups={groups}
      search=""
      filter="all"
      add={mock()}
      open={open}
      history={mock()}
      mutate={mutate}
      busy={false}
    />,
  )
  rtl.fireEvent.click(rendered.getByText("store work"))
  expect(open).toHaveBeenCalledWith("B-1", "store")
  const tile = rendered.getByRole("button", { name: /payments work/ })
  const lane = rendered.getByRole("region", { name: "With agents" })
  const dataTransfer = { setData: mock(), effectAllowed: "", dropEffect: "" }
  rtl.fireEvent.dragStart(tile, { dataTransfer })
  rtl.fireEvent.dragOver(lane, { dataTransfer })
  rtl.fireEvent.drop(lane, { dataTransfer })
  expect(mutate).toHaveBeenCalledWith({ op: "start", id: "B-1", revision: 11 }, "payments")
})

test("the interactive tour cannot fall through to local project boards", async () => {
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const response = await demoAnswers("", undefined, { base: "http://localhost/" })("/api/boards")
  expect(await response?.json()).toMatchObject({ ok: true, boards: [] })
})

test("Board starts across projects, then filters and scopes new ideas and agent questions", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const projects = ["pay", "web"].map((id) => ({
    id,
    name: id === "pay" ? "Payments" : "Website",
    paths: [`/demo/${id}`],
    lastSeen: 1,
  }))
  const adapter = createDemoBoard({
    projects: () => projects,
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "task",
  })
  const original = globalThis.fetch
  const answer = demoAnswers("", adapter)
  globalThis.fetch = mock(
    async (input, init) => (await answer(input, init)) ?? new Response("", { status: 404 }),
  ) as unknown as typeof fetch
  const go = mock<(route: Route) => void>()
  try {
    const view = rtl.render(<BoardPage projects={projects} go={go} />)
    await view.findByText("Show rate limits in the docs")
    expect(view.getByText("Export a month of invoices at once")).toBeTruthy()
    const search = view.getByRole("searchbox", { name: "Find ideas" }) as HTMLInputElement
    const cards = view.getByRole("combobox", { name: "Filter cards" }) as HTMLSelectElement
    rtl.fireEvent.change(search, { target: { value: "missing example" } })
    expect(view.getByRole("heading", { name: "No cards match “missing example”" })).toBeTruthy()
    expect(view.getByText("0 results")).toBeTruthy()
    expect(view.queryByRole("region", { name: "Needs you" })).toBeNull()
    rtl.fireEvent.change(cards, { target: { value: "high" } })
    rtl.fireEvent.click(view.getByRole("button", { name: "Clear search" }))
    expect(search.value).toBe("")
    expect(cards.value).toBe("high")
    rtl.fireEvent.change(search, { target: { value: "missing example" } })
    rtl.fireEvent.click(view.getByRole("button", { name: "Reset filters" }))
    expect(search.value).toBe("")
    expect(cards.value).toBe("all")
    expect(view.getByRole("combobox", { name: "Project" }).textContent).toBe("All projects")
    await pickField(rtl, "Project", "Website")
    expect(go).toHaveBeenLastCalledWith({ view: "board", project: "web" })
    rtl.fireEvent.click(view.getByRole("button", { name: "New idea" }))
    const picker = await view.findByRole("dialog", { name: "New idea" })
    rtl.fireEvent.click(rtl.within(picker).getByRole("option", { name: /Website/ }))
    const input = await view.findByLabelText("Outcome")
    rtl.fireEvent.change(input, { target: { value: "Add a pricing page" } })
    rtl.fireEvent.keyDown(input, { key: "Enter" })
    await view.findByText("Add a pricing page")
    expect(adapter.read("web").cards.some((c) => c.title === "Add a pricing page")).toBe(true)
    expect(adapter.read("pay").cards.some((c) => c.title === "Add a pricing page")).toBe(false)
    rtl.fireEvent.click(view.getByRole("button", { name: "Ask agent" }))
    const ask = await view.findByRole("dialog", { name: "Ask agent" })
    rtl.fireEvent.click(rtl.within(ask).getByRole("option", { name: /Payments/ }))
    expect(await view.findByLabelText("Request")).toBeTruthy()
    // The request names the project as the sidebar does, not its checkout folder ("pay").
    expect(await view.findByText("Payments · Board")).toBeTruthy()
    view.rerender(<BoardPage projects={projects} project="web" go={go} />)
    await view.findByText("Show rate limits in the docs")
    rtl.fireEvent.click(view.getByRole("button", { name: "New idea" }))
    const ideaDialog = rtl.within(view.getByRole("dialog", { name: "New idea" }))
    rtl.fireEvent.change(ideaDialog.getByLabelText("Outcome"), { target: { value: "A new page" } })
    expect(ideaDialog.getByText("Website").querySelector("[data-testid=project-tile]")).toBeTruthy()
  } finally {
    globalThis.fetch = original
  }
})

test("the Board names projects with the sidebar's tile and label, only when it shows several", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { ProjectLooksContext } = await import("../../src/ui/sidebar/look-context.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const projects = [
    { id: "pay", name: "payments-service", paths: ["/demo/pay"], lastSeen: 1 },
    { id: "web", name: "acme/web", paths: ["/demo/web"], lastSeen: 1 },
  ]
  const adapter = createDemoBoard({
    projects: () => projects,
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "task",
  })
  const original = globalThis.fetch
  const answer = demoAnswers("", adapter)
  globalThis.fetch = mock(
    async (input, init) => (await answer(input, init)) ?? new Response("", { status: 404 }),
  ) as unknown as typeof fetch
  try {
    const looks = {
      order: [],
      projects: { pay: { label: "Payments", color: "teal" as const }, web: { label: "Website" } },
    }
    const view = rtl.render(
      <ProjectLooksContext.Provider value={looks}>
        <BoardPage projects={projects} go={mock()} />
      </ProjectLooksContext.Provider>,
    )
    await view.findByText("Export a month of invoices at once")
    const card = view.getByText("Export a month of invoices at once").closest("button")
    const tile = card?.querySelector<HTMLElement>("[data-testid=project-tile]")
    expect(tile?.getAttribute("aria-label")).toBe("Payments")
    expect(tile?.textContent).toBe("PA")
    expect(tile?.dataset.color).toBe("teal")
    // The tile sits on the ID row; the card has no project line above its title.
    expect(tile?.parentElement?.classList.contains("bb-id")).toBe(true)
    const web = view.getByText("Show rate limits in the docs").closest("button")
    expect(web?.querySelector("[data-testid=project-tile]")?.getAttribute("aria-label")).toBe(
      "Website",
    )
    expect(view.queryByText("payments-service")).toBeNull()
    const picker = view.getByRole("combobox", { name: "Project" })
    rtl.fireEvent.keyDown(picker, { key: "ArrowDown" })
    const option = await view.findByRole("option", { name: "Payments" })
    expect(option.querySelector("[data-testid=project-tile]")?.textContent).toBe("PA")
    rtl.fireEvent.keyDown(option, { key: "Escape" })
    // One project's Board: the tile would only repeat the picker.
    view.rerender(
      <ProjectLooksContext.Provider value={looks}>
        <BoardPage projects={projects} project="pay" go={mock()} />
      </ProjectLooksContext.Provider>,
    )
    await view.findByRole("main", { name: "Project board" })
    await view.findByText("Export a month of invoices at once")
    expect(view.container.querySelector("[data-card] [data-testid=project-tile]")).toBeNull()
  } finally {
    globalThis.fetch = original
  }
})

test("a card opened over All projects lives in the route and closes back to All projects", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const projects = [{ id: "pay", name: "Payments", paths: ["/demo/pay"], lastSeen: 1 }]
  const adapter = createDemoBoard({
    projects: () => projects,
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "task",
  })
  const original = globalThis.fetch
  const answer = demoAnswers("", adapter)
  globalThis.fetch = mock(
    async (input, init) => (await answer(input, init)) ?? new Response("", { status: 404 }),
  ) as unknown as typeof fetch
  const go = mock<(route: Route) => void>()
  try {
    const title = "Export a month of invoices at once"
    const id = adapter.read("pay").cards.find((c) => c.title === title)?.id ?? ""
    const view = rtl.render(<BoardPage projects={projects} go={go} />)
    const tile = (await view.findByText(title)).closest("button") as HTMLButtonElement
    tile.focus()
    rtl.fireEvent.click(tile)
    expect(go).toHaveBeenLastCalledWith({ view: "board", project: "pay", card: id, all: true })
    view.rerender(<BoardPage projects={projects} project="pay" card={id} all go={go} />)
    const dialog = await view.findByRole("dialog", { name: new RegExp(id) })
    expect(view.getByRole("main", { name: "All project boards" })).toBeTruthy()
    // Opened here, closing goes Back, so Back afterwards never reopens the card.
    const back = mock(() => {})
    const realBack = window.history.back
    window.history.back = back
    try {
      rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Close card" }))
    } finally {
      window.history.back = realBack
    }
    expect(back).toHaveBeenCalledTimes(1)
    // Closing hands keyboard focus back to the card that opened it.
    view.rerender(<BoardPage projects={projects} go={go} />)
    await rtl.waitFor(() => expect(document.activeElement).toBe(tile))
    // A card that arrived by link closes by replacing its entry with All projects.
    view.rerender(<BoardPage projects={projects} project="pay" card={id} all go={go} />)
    const linked = await view.findByRole("dialog", { name: new RegExp(id) })
    rtl.fireEvent.click(rtl.within(linked).getByRole("button", { name: "Close card" }))
    expect(go).toHaveBeenLastCalledWith({ view: "board" }, true)
    // A link to a project this Mac does not have says so instead of opening a picker.
    view.rerender(<BoardPage projects={projects} project="gone" card="B-1" all go={go} />)
    expect(await view.findByText(/Open the project checkout/)).toBeTruthy()
  } finally {
    globalThis.fetch = original
  }
})

test("Back from the Inbox address shows Overview again, on a project and on All projects", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const projects = [{ id: "pay", name: "Payments", paths: ["/demo/pay"], lastSeen: 1 }]
  const adapter = createDemoBoard({
    projects: () => projects,
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "task",
  })
  const original = globalThis.fetch
  const answer = demoAnswers("", adapter)
  globalThis.fetch = mock(
    async (input, init) => (await answer(input, init)) ?? new Response("", { status: 404 }),
  ) as unknown as typeof fetch
  const pressed = (view: ReturnType<typeof rtl.render>) =>
    rtl
      .within(view.getByRole("navigation", { name: "Board views" }))
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-pressed") === "true")
      ?.textContent?.replace(/\d+$/, "")
  try {
    for (const project of ["pay", undefined]) {
      const view = rtl.render(<BoardPage projects={projects} project={project} inbox go={mock()} />)
      await rtl.waitFor(() => expect(pressed(view)).toBe("Inbox"))
      view.rerender(<BoardPage projects={projects} project={project} go={mock()} />)
      await rtl.waitFor(() => expect(pressed(view)).toBe("Overview"))
      view.unmount()
    }
  } finally {
    globalThis.fetch = original
  }
})

test("All projects preserves each project's Up next order even when the last idea was edited most recently", () => {
  const cards: BoardCard[] = [
    { ...idea, state: "scheduled", title: "First in line", updated: 1 },
    { ...idea, id: "B-2", state: "scheduled", title: "Changed more recently", updated: 2 },
  ]
  const groups = [{ name: "Payments", project: "pay", board: { ...board, cards } }]
  const view = rtl.render(
    <Overview
      go={mock()}
      groups={groups}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mock(async () => true)}
      busy={false}
    />,
  )
  const waiting = view.container.querySelectorAll(".bb-next-card")
  expect(waiting[0]?.textContent).toContain("First in line")
  expect(waiting[1]?.textContent).toContain("Changed more recently")
})

test("task and idea deletion require separate confirmations, and a missing link offers recovery", async () => {
  const mutate = mock(async () => true)
  const props = {
    board,
    project: "checkout",
    reports: [],
    go: mock(),
    close: mock(),
    busy: false,
    error: "",
    mutate,
  }
  const view = rtl.render(<CardDialog {...props} card={active} />)
  const click = (name: string) => rtl.fireEvent.click(view.getByRole("button", { name }))
  click("Archive task")
  expect(view.getByText("Archive this task?")).toBeTruthy()
  click("Cancel")
  click("Delete task…")
  click("Cancel")
  expect(mutate).not.toHaveBeenCalled()
  click("Delete task…")
  click("Delete task")
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ op: "delete-task", id: "B-3", ref: active.task, confirm: "B-3" }),
    ),
  )
  view.rerender(<CardDialog key="archive" {...props} card={{ ...idea, state: "archived" }} />)
  click("Delete idea…")
  expect(view.getByText("Delete this idea?")).toBeTruthy()
  click("Delete idea")
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ op: "delete-idea", confirm: "B-1" }),
    ),
  )
  view.rerender(
    <CardDialog key="missing" {...props} card={{ ...active, status: "Workflow unavailable" }} />,
  )
  expect(view.queryByRole("button", { name: /Open workflow task/ })).toBeNull()
  click("Return to Ideas")
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ op: "recover", id: "B-3" })),
  )
})

test("project search keeps recent projects unique and resolves duplicate names by checkout path", async () => {
  const { ProjectPicker } = await import("../../src/ui/board/ProjectPicker.tsx")
  const projects = ["App", "App", "Billing", "Docs", "Data", "Web", "Mail", "Console"].map(
    (name, i) => ({
      id: String(i),
      name,
      paths: [`/src/${i}`, `/branches/${i}`],
      lastSeen: i,
    }),
  )
  const pick = mock()
  const view = rtl.render(
    <ProjectPicker title="New idea" projects={projects} pick={pick} close={mock()} />,
  )
  const search = view.getByRole("combobox")
  const filter = (value: string) => rtl.fireEvent.change(search, { target: { value } })
  const press = (key: string) => rtl.fireEvent.keyDown(search, { key })
  expect(view.getAllByRole("option").map((el) => el.title)).toEqual(
    [7, 6, 5, 0, 1, 2, 4, 3].map((i) => `/src/${i}`),
  )
  filter(" app ")
  expect(view.getAllByRole("option")).toHaveLength(2)
  press("ArrowDown")
  press("Enter")
  expect(pick).toHaveBeenLastCalledWith(projects[1])
  filter("missing")
  press("Enter")
  expect(pick).toHaveBeenCalledTimes(1)
  rtl.fireEvent.click(view.getByRole("button", { name: "Show all projects" }))
  expect(view.getAllByRole("option")).toHaveLength(8)
  filter("BRANCHES/0")
  expect(view.getByRole("option").title).toBe("/branches/0")
  press("Enter")
  expect(pick).toHaveBeenLastCalledWith(projects[0])
  rtl.fireEvent.click(view.getByRole("button", { name: "Clear search" }))
  expect(document.activeElement).toBe(search)
})

test("CardDialog makes Save primary and Start planning / Return to Ideas secondary (#291)", async () => {
  const mutate = mock(async () => true)
  const close = mock()
  const baseProps = {
    board,
    project: "checkout",
    reports: [],
    go: mock(),
    close,
    mutate,
    busy: false,
    error: "",
  }
  const normalIdea: BoardCard = { ...idea, priority: "normal" }
  const view = rtl.render(<CardDialog {...baseProps} card={normalIdea} />)
  const saveBtn = view.getByRole("button", { name: "Save" }) as HTMLButtonElement
  const startBtn = view.getByRole("button", { name: /Start/ }) as HTMLButtonElement
  expect(saveBtn.className).toContain("primary")
  expect(saveBtn.disabled).toBe(true)
  expect(startBtn.className).not.toContain("primary")

  rtl.fireEvent.change(view.getByLabelText("Priority"), { target: { value: "high" } })
  expect(saveBtn.disabled).toBe(false)
  rtl.fireEvent.click(saveBtn)
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ op: "edit", id: normalIdea.id, priority: "high" }),
    ),
  )

  const scheduledCard = board.cards[1] as BoardCard
  view.rerender(<CardDialog key="sched" {...baseProps} card={scheduledCard} />)
  const returnBtn = view.getByRole("button", { name: "Return to Ideas" })
  const schedSave = view.getByRole("button", { name: "Save" })
  expect(returnBtn.className).not.toContain("primary")
  expect(schedSave.className).toContain("primary")
})

test("Ideas sort by priority tiers (High → Normal → Low) and editing to Low never teleports to top (#291)", () => {
  const cards: BoardCard[] = [
    { ...idea, id: "B-1", title: "Normal one", priority: "normal", updated: 10 },
    { ...idea, id: "B-2", title: "Low recently edited", priority: "low", updated: 999 },
    { ...idea, id: "B-3", title: "High priority", priority: "high", updated: 1 },
    { ...idea, id: "B-4", title: "Normal two", priority: "normal", updated: 5 },
  ]
  const groups = [{ name: "Payments", project: "pay", board: { ...board, cards } }]
  const view = rtl.render(
    <Overview
      go={mock()}
      groups={groups}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mock(async () => true)}
      busy={false}
    />,
  )
  const ideasLane = rtl.within(view.getByRole("region", { name: "Ideas" }))
  const titles = ideasLane
    .getAllByRole("button")
    .filter((el) => el.hasAttribute("data-card"))
    .map((el) => el.querySelector("strong")?.textContent)
  expect(titles).toEqual(["High priority", "Normal one", "Normal two", "Low recently edited"])
  expect(ideasLane.getByText("High", { selector: ".bb-tier-sep" })).toBeTruthy()
  expect(ideasLane.getByText("Normal", { selector: ".bb-tier-sep" })).toBeTruthy()
  expect(ideasLane.getByText("Low", { selector: ".bb-tier-sep" })).toBeTruthy()
})

test("Failed card with linked task exposes Open workflow task, Archive, Delete and Retry start", async () => {
  const mutate = mock(async () => true)
  const go = mock()
  const failedWithTask: BoardCard = {
    ...active,
    state: "failed",
    error: "Open the existing task and choose both approvals before starting a planner.",
  }
  const view = rtl.render(
    <CardDialog
      card={failedWithTask}
      board={board}
      project="checkout"
      reports={[]}
      go={go}
      close={mock()}
      mutate={mutate}
      busy={false}
      error=""
    />,
  )
  expect(view.getByRole("button", { name: "Archive task" })).toBeTruthy()
  expect(view.getByRole("button", { name: "Delete task…" })).toBeTruthy()
  expect(view.getByRole("button", { name: "Retry start" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open workflow task" }))
  expect(go).toHaveBeenCalledWith({ view: "task", id: active.task, doc: null })
  rtl.fireEvent.click(view.getByRole("button", { name: "Retry start" }))
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ op: "retry", id: failedWithTask.id }),
    ),
  )
})

test("CardDialog syncs background revision for unrelated updates, keeps Move open, hides reorder on All projects, and guards unsaved edits", async () => {
  const mutate = mock(async () => true)
  const close = mock()
  const pair: BoardCard[] = [
    idea,
    { ...idea, id: "B-4", title: "Second high idea" },
    { ...active, id: "B-5", state: "shipped", title: "Already shipped" },
  ]
  const model = { ...board, revision: 3, cards: pair }
  const view = rtl.render(
    <CardDialog
      card={idea}
      board={model}
      project="checkout"
      reports={[]}
      go={mock()}
      close={close}
      mutate={mutate}
      busy={false}
      error=""
    />,
  )
  // Shipped cards excluded from Depends on
  const depSelect = view.getByLabelText("Depends on") as HTMLSelectElement
  expect(Array.from(depSelect.options).map((o) => o.value)).not.toContain("B-5")

  // Move down stays open (does not call close)
  await pressMenu(rtl, "Card actions", "Move down")
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ op: "reorder", index: 1 })),
  )
  expect(close).not.toHaveBeenCalled()

  // Unrelated board revision increment auto-syncs so Save uses revision 4
  rtl.fireEvent.change(view.getByLabelText("Priority"), { target: { value: "low" } })
  view.rerender(
    <CardDialog
      card={idea}
      board={{ ...model, revision: 4 }}
      project="checkout"
      reports={[]}
      go={mock()}
      close={close}
      mutate={mutate}
      busy={false}
      error=""
    />,
  )
  // Closing with unsaved edits asks confirmation first
  rtl.fireEvent.click(view.getByRole("button", { name: "Close card" }))
  expect(view.getByText("Discard unsaved changes?")).toBeTruthy()
  expect(close).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Keep editing" }))

  rtl.fireEvent.click(view.getByRole("button", { name: "Save" }))
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ op: "edit", revision: 4, priority: "low" }),
    ),
  )

  // All projects hides Move up / Move down
  view.rerender(
    <CardDialog
      key="all"
      card={idea}
      board={model}
      project="checkout"
      reports={[]}
      go={mock()}
      close={close}
      mutate={mutate}
      busy={false}
      error=""
      canReorder={false}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Card actions" }))
  expect(await view.findByRole("menuitem", { name: "Archive" })).toBeTruthy()
  expect(view.queryByRole("menuitem", { name: "Move down" })).toBeNull()
})

test("Up next shows paused/offline reasons, drops onto active card to rank #1, Shipped shows total count, and Inbox dismiss works", async () => {
  const mutate = mock(async () => true)
  const shipments: BoardCard[] = Array.from({ length: 6 }, (_, i) => ({
    ...idea,
    id: `B-${10 + i}`,
    title: `Shipped ${i}`,
    state: "shipped",
    shipped: `2026-12-0${i + 1}`,
    updated: i + 1,
  }))
  const model: BoardState = {
    ...board,
    paused: true,
    agents: ["codex"],
    cards: [
      { ...active, id: "B-9", state: "active", status: "Building", title: "Running build" },
      { ...idea, id: "B-2", state: "scheduled", agent: "codex", title: "Paused next" },
      { ...idea, id: "B-3", state: "scheduled", agent: "claude-code", title: "Offline next" },
      ...shipments,
    ],
  }
  const view = rtl.render(
    <Overview
      go={mock()}
      board={model}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mutate}
      busy={false}
    />,
  )
  const agents = rtl.within(view.getByRole("region", { name: "With agents" }))
  expect(agents.getByText("Paused")).toBeTruthy()
  expect(agents.getByText("Claude Code not installed")).toBeTruthy()

  // Dragging 2nd scheduled card onto active card moves it to rank #1 (index 0)
  const dataTransfer = { setData: mock(), effectAllowed: "", dropEffect: "" }
  rtl.fireEvent.dragStart(agents.getByRole("button", { name: /Offline next/ }), { dataTransfer })
  rtl.fireEvent.drop(agents.getByRole("button", { name: /Running build/ }), { dataTransfer })
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenCalledWith({ op: "reorder", id: "B-3", index: 0 }),
  )

  // Shipped header shows total count (6), not truncated slice (5)
  const shipped = rtl.within(view.getByRole("region", { name: "Shipped" }))
  expect(shipped.getByRole("heading", { name: /Shipped 6/ })).toBeTruthy()
  expect(shipped.getByText(/Showing 5 newest of 6/)).toBeTruthy()

  // Inbox dismiss button sends op: "dismiss"
  const inboxView = rtl.render(
    <InboxView
      reports={board.inbox}
      selected={["R-1"]}
      select={mock()}
      group={mock()}
      mutate={mutate}
      busy={false}
    />,
  )
  rtl.fireEvent.click(inboxView.getByRole("button", { name: "Dismiss feedback" }))
  expect(mutate).toHaveBeenCalledWith({ op: "dismiss", id: "R-1" })
})

test("dragging an idea down or up lands where the drop line showed", async () => {
  const mutate = mock(async () => true)
  const ideas: BoardCard[] = ["First", "Second", "Third"].map((title, i) => ({
    ...idea,
    id: `B-${i + 1}`,
    title,
    priority: "normal",
    context: [],
  }))
  const view = rtl.render(
    <Overview
      go={mock()}
      board={{ ...board, cards: ideas }}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mutate}
      busy={false}
    />,
  )
  const lane = rtl.within(view.getByRole("region", { name: "Ideas" }))
  const dataTransfer = { setData: mock(), effectAllowed: "", dropEffect: "" }
  const drag = (from: RegExp, to?: RegExp) => {
    rtl.fireEvent.dragStart(lane.getByRole("button", { name: from }), { dataTransfer })
    rtl.fireEvent.drop(
      to ? lane.getByRole("button", { name: to }) : view.getByRole("region", { name: "Ideas" }),
      { dataTransfer },
    )
  }
  // Down: the line shows above Third, so First lands between Second and Third.
  drag(/First/, /Third/)
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith({ op: "reorder", id: "B-1", index: 1 }),
  )
  // Up: Third onto First lands at the top.
  drag(/Third/, /First/)
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith({ op: "reorder", id: "B-3", index: 0 }),
  )
  // Onto the lane's empty space: the end of the list.
  drag(/First/)
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith({ op: "reorder", id: "B-1", index: 2 }),
  )
  // Onto the lane's head, which stays in view while the Board scrolls: the top of the list.
  rtl.fireEvent.dragStart(lane.getByRole("button", { name: /Third/ }), { dataTransfer })
  rtl.fireEvent.drop(lane.getByRole("heading", { name: /Ideas/ }), { dataTransfer })
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith({ op: "reorder", id: "B-3", index: 0 }),
  )
  // No move: Second onto Third keeps it where it is, and the last card onto empty space stays.
  mutate.mockClear()
  drag(/Second/, /Third/)
  drag(/Third/)
  drag(/Second/, /Second/)
  await Promise.resolve()
  expect(mutate).not.toHaveBeenCalled()
})

test("a drop follows the order on screen: tiers first, so a stored order in between writes nothing", async () => {
  const mutate = mock(async () => true)
  // Stored order: A (normal), X (high), B (normal); on screen X, then A and B.
  const ideas: BoardCard[] = [
    ["B-1", "Alpha", "normal"],
    ["B-2", "Express", "high"],
    ["B-3", "Bravo", "normal"],
  ].map(([id, title, priority]) => ({
    ...idea,
    id: id as string,
    title: title as string,
    priority: priority as BoardCard["priority"],
    context: [],
  }))
  const view = rtl.render(
    <Overview
      go={mock()}
      board={{ ...board, cards: ideas }}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mutate}
      busy={false}
    />,
  )
  const lane = rtl.within(view.getByRole("region", { name: "Ideas" }))
  const dataTransfer = { setData: mock(), effectAllowed: "", dropEffect: "" }
  // Alpha already sits right above Bravo on screen: no write, and no line while hovering.
  rtl.fireEvent.dragStart(lane.getByRole("button", { name: /Alpha/ }), { dataTransfer })
  rtl.fireEvent.dragOver(lane.getByRole("button", { name: /Bravo/ }), { dataTransfer })
  expect(view.container.querySelector(".bb-drop-line")).toBeNull()
  rtl.fireEvent.drop(lane.getByRole("button", { name: /Bravo/ }), { dataTransfer })
  await Promise.resolve()
  expect(mutate).not.toHaveBeenCalled()
  // The High card dropped on the lane's empty end takes the last idea's tier.
  rtl.fireEvent.dragStart(lane.getByRole("button", { name: /Express/ }), { dataTransfer })
  rtl.fireEvent.dragOver(view.getByRole("region", { name: "Ideas" }), { dataTransfer })
  expect(view.container.querySelector(".bb-drop-end")).not.toBeNull()
  rtl.fireEvent.drop(view.getByRole("region", { name: "Ideas" }), { dataTransfer })
  await rtl.waitFor(() =>
    expect(mutate).toHaveBeenLastCalledWith({
      op: "reorder",
      id: "B-2",
      index: 2,
      priority: "normal",
    }),
  )
})

test("the last idea, alone in its tier, dropped on the lane's end below itself stays in its tier", async () => {
  const mutate = mock(async () => true)
  const ideas: BoardCard[] = [
    ["B-1", "Alpha", "normal"],
    ["B-2", "Zulu", "low"],
  ].map(([id, title, priority]) => ({
    ...idea,
    id: id as string,
    title: title as string,
    priority: priority as BoardCard["priority"],
    context: [],
  }))
  const view = rtl.render(
    <Overview
      go={mock()}
      board={{ ...board, cards: ideas }}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mutate}
      busy={false}
    />,
  )
  const lane = view.getByRole("region", { name: "Ideas" })
  const dataTransfer = { setData: mock(), effectAllowed: "", dropEffect: "" }
  rtl.fireEvent.dragStart(rtl.within(lane).getByRole("button", { name: /Zulu/ }), { dataTransfer })
  rtl.fireEvent.dragOver(lane, { dataTransfer })
  expect(view.container.querySelector(".bb-drop-end")).toBeNull()
  rtl.fireEvent.drop(lane, { dataTransfer })
  await Promise.resolve()
  expect(mutate).not.toHaveBeenCalled()
})

test("a failed start reads as a failure and its dialog offers Retry start, not reordering", async () => {
  const failed: BoardCard = {
    ...idea,
    id: "B-9",
    title: "Broken start",
    state: "failed",
    error: "No agent",
    context: [],
  }
  const view = rtl.render(
    <Overview
      go={mock()}
      board={{ ...board, cards: [failed] }}
      search=""
      filter="all"
      add={mock()}
      open={mock()}
      history={mock()}
      mutate={mock(async () => true)}
      busy={false}
    />,
  )
  const status = view.getByText("Could not start").closest(".bb-card-status")
  expect(status?.className).toContain("bb-danger")
  expect(status?.className).not.toContain("bb-attention")
  view.unmount()
  const dialog = rtl.render(
    <CardDialog
      board={{ ...board, cards: [failed] }}
      card={failed}
      project="checkout"
      reports={[]}
      go={mock()}
      close={mock()}
      busy={false}
      error=""
      mutate={mock(async () => true)}
    />,
  )
  expect(dialog.getByRole("button", { name: "Retry start" })).toBeTruthy()
  rtl.fireEvent.click(dialog.getByRole("button", { name: "Card actions" }))
  expect(await dialog.findByRole("menuitem", { name: "Archive" })).toBeTruthy()
  expect(dialog.queryByRole("menuitem", { name: "Move up" })).toBeNull()
  // Its hint speaks of Retry start, not of Start planning or Ideas.
  expect(dialog.getByText(/Retry start gives it to/)).toBeTruthy()
  expect(dialog.queryByRole("button", { name: /Start planning|Start when available/ })).toBeNull()
})

test("Single-project Activity tab renders newest events first", async () => {
  const { BoardPage } = await import("../../src/ui/board/BoardPage.tsx")
  const { createDemoBoard } = await import("../../src/ui/demo/board.ts")
  const { demoAnswers } = await import("../../src/ui/demo/fetch.ts")
  const adapter = createDemoBoard({
    tasks: () => [],
    location: (id) => `/demo/${id}`,
    start: () => "local-demo",
  })
  const originalFetch = globalThis.fetch
  const answer = demoAnswers("", adapter)
  globalThis.fetch = mock(
    async (input, init) => (await answer(input, init)) ?? new Response("", { status: 404 }),
  ) as unknown as typeof fetch
  const projects = [{ id: "pay", name: "Payments", paths: ["/demo/pay"], lastSeen: 1 }]
  try {
    const view = rtl.render(<BoardPage projects={projects} project="pay" go={mock()} />)
    await view.findByText("Export a month of invoices at once")
    rtl.fireEvent.click(view.getByRole("button", { name: "Activity" }))
    const rows = rtl.within(view.getByRole("region", { name: "Activity" })).getAllByRole("button")
    expect(rows[0]?.textContent).toContain("Moved B-20 to the top of Up next")
    expect(rows[1]?.textContent).toContain("Attached Payment to B-19")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("the From Product filter appears only when Product is installed", async () => {
  const { BoardFilter } = await import("../../src/ui/board/BoardHeader.tsx")
  const { refreshMakekitAvailability } = await import("../../src/ui/makekit-availability.ts")
  const originalFetch = globalThis.fetch
  const answer = (installed: boolean) => {
    globalThis.fetch = mock(
      async () => new Response(JSON.stringify({ ok: true, installed })),
    ) as unknown as typeof fetch
    return refreshMakekitAvailability()
  }
  const props = { setFilter: mock(), cards: [] }
  try {
    await answer(false)
    const view = rtl.render(<BoardFilter {...props} filter="all" />)
    expect(view.queryByRole("option", { name: "From Product" })).toBeNull()
    // A filter already set to Product stays visible, so the select never shows a blank.
    view.rerender(<BoardFilter {...props} filter="product" />)
    expect(view.getByRole("option", { name: "From Product" })).toBeTruthy()
    view.rerender(<BoardFilter {...props} filter="all" />)
    await rtl.act(() => answer(true))
    expect(view.getByRole("option", { name: "From Product" })).toBeTruthy()
  } finally {
    await rtl.act(() => answer(false))
    globalThis.fetch = originalFetch
  }
})

test("a card whose task waits or runs opens the task; other cards keep their dialog", () => {
  const task = (id: string, extra: Partial<BoardCard>): BoardCard => ({
    ...idea,
    id,
    title: `Card ${id}`,
    context: [],
    task: `checkout~${id}`,
    state: "needs-you",
    stage: "implement",
    ...extra,
  })
  const remote = (id: string, machine: string) => ({
    machine,
    task: `remote-${id}`,
    repoId: "r",
    checkout: "/c",
    branch: "main",
  })
  const cards = [
    task("B-10", { status: "Start the build" }),
    task("B-11", { status: "Review the change", stage: "verify" }),
    task("B-12", { status: "Answer a question", stage: "plan" }),
    task("B-13", { state: "active", status: "Building" }),
    task("B-14", { status: "Review the change", remote: remote("B-14", "mini") }),
    task("B-15", { status: "Start the build", remote: remote("B-15", "studio") }),
    task("B-16", { state: "failed" }),
    task("B-17", { status: "Workflow unavailable" }),
    task("B-18", { state: "shipped", shipped: "Today" }),
    task("B-19", { status: "Start the build", remote: remote("B-19", "removed") }),
  ]
  const go = mock<(route: Route) => void>()
  const open = mock()
  const view = rtl.render(
    <Overview
      board={{ ...board, cards }}
      search=""
      filter="all"
      add={mock()}
      open={open}
      go={go}
      history={mock()}
      mutate={mock(async () => true)}
      busy={false}
      machines={[
        { id: "mini", name: "Mac mini", connected: true },
        { id: "studio", name: "Studio", connected: false },
      ]}
    />,
  )
  const click = (id: string) =>
    rtl.fireEvent.click(view.container.querySelector(`[data-card="${id}"]`) as Element)
  click("B-10")
  expect(go).toHaveBeenLastCalledWith({ view: "task", id: "checkout~B-10", doc: "implement" })
  click("B-11")
  expect(go).toHaveBeenLastCalledWith({ view: "task", id: "checkout~B-11", doc: "verify" })
  click("B-12")
  expect(go).toHaveBeenLastCalledWith({
    view: "task",
    id: "checkout~B-12",
    doc: null,
    focus: "plan",
  })
  click("B-13")
  expect(go).toHaveBeenLastCalledWith({ view: "task", id: "checkout~B-13", doc: null })
  click("B-14")
  expect(window.location.hash).toBe("#/machine/mini/task/remote-B-14/verify")
  expect(go).toHaveBeenCalledTimes(4)
  // An offline or removed machine, a failed start, an unavailable workflow and a shipment open
  // the dialog.
  const kept = ["B-15", "B-16", "B-17", "B-18", "B-19"]
  for (const id of kept) click(id)
  expect(open.mock.calls.map(([id]) => id)).toEqual(kept)
  expect(go).toHaveBeenCalledTimes(4)
  window.location.hash = ""
})

test("cards show priority once and the toolbar keeps one status and the filters in use", () => {
  const cards: BoardCard[] = [
    { ...idea, id: "B-1", priority: "high", context: [] },
    { ...idea, id: "B-2", title: "Low one", priority: "low", agent: "cursor", context: [] },
    { ...idea, id: "B-3", title: "Next", state: "scheduled", machine: "mini", context: [] },
  ]
  const props = {
    search: "",
    filter: "all",
    add: mock(),
    open: mock(),
    go: mock(),
    history: mock(),
    mutate: mock(async () => true),
    busy: false,
    machines: [
      { id: "mini", name: "Mac mini", connected: true },
      { id: "unused", name: "Unused", connected: true },
    ],
  }
  const status = (
    <small className="bb-attention" role="status">
      New starts paused
    </small>
  )
  const header = (filter: string) => {
    const filters = {
      search: "",
      setSearch: mock(),
      filter,
      setFilter: mock(),
      field: { current: null },
    }
    const owners = [{ board: { ...board, cards } }]
    return (
      <BoardHeader
        projects={[]}
        go={mock()}
        ask={null}
        add={mock()}
        disabled={false}
        tab="Overview"
        onTab={mock()}
        view={{ filters, owners, machines: props.machines, status }}
      />
    )
  }
  const lanes = rtl.render(<Overview {...props} board={{ ...board, cards }} />)
  // Priority: bars under the High / Low dividers, no chip, and no bars on Up next.
  expect(lanes.container.querySelector(".bb-prio-tag")).toBeNull()
  expect(lanes.getByText("High")).toBeTruthy()
  expect(lanes.getByText("Low")).toBeTruthy()
  expect(lanes.container.querySelectorAll(".bb-id .bb-priority")).toHaveLength(2)
  expect(lanes.container.querySelector(".bb-next-card .bb-priority")).toBeNull()
  lanes.unmount()
  const view = rtl.render(header("all"))
  // One status: the stop when nothing is filtered, the result count while filtering.
  expect(view.getAllByRole("status").map((el) => el.textContent)).toEqual(["New starts paused"])
  view.rerender(header("high"))
  expect(view.getAllByRole("status").map((el) => el.textContent)).toEqual(["2 results"])
  // The filter offers only the agents and machines some card uses.
  const filter = view.getByRole("combobox", { name: "Filter cards" }) as HTMLSelectElement
  const options = [...filter.options].map((o) => o.textContent)
  expect(options).toContain("Claude Code")
  expect(options).toContain("Cursor")
  expect(options).not.toContain("Codex")
  expect(options).toContain("This Mac")
  expect(options).toContain("Mac mini")
  expect(options).not.toContain("Unused")
  // A chosen machine that is no longer paired stays listed by its id, so the select never blanks.
  view.rerender(header("machine:gone"))
  const chosen = view.getByRole("combobox", { name: "Filter cards" }) as HTMLSelectElement
  expect(chosen.value).toBe("machine:gone")
  expect([...chosen.options].map((o) => o.textContent)).toContain("gone")
})
