// A task reads the same on the factory pages as on Home: Needs you, Running or No agent by its question,
// gate and live agent, in the words, the counts and the filters of a factory's runs.
import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { FactoryRunRow, FactorySpec } from "../../src/factory-contracts.ts"
import type { TaskSummary } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { runStandings } = await import("../../src/ui/run-standing.ts")
const { countWaiting, shownRuns, shownWord } = await import("../../src/ui/factory/run-status.ts")
const { FactoryRunsTab } = await import("../../src/ui/factory/FactoryRunsTab.tsx")
const { runAttention } = await import("../../src/ui/run-attention.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const now = Date.now()
const task = (name: string, over: Partial<TaskSummary> = {}) =>
  summary({
    id: `p~${name}`,
    project: "p",
    title: name,
    runId: `run-${name}`,
    stage: "implement",
    action: null,
    session: null,
    ...over,
  })
const session = {
  agent: "claude-code",
  phase: "implement",
  state: "busy",
  heartbeat: now,
  since: now - 1000,
  checkout: "/repo",
} as const

const asking = task("asking", { openItems: 1, stage: "plan" })
const working = task("working", { session })
const alone = task("alone")
const shipped = task("shipped", { stage: "shipped" })
const dropped = task("dropped", { stage: "abandoned" })
const tasks = [asking, working, alone, shipped, dropped]

const run = (name: string, status: FactoryRunRow["status"] = "running", over = {}) =>
  ({
    runId: `run-${name}`,
    taskId: `p~${name}`,
    title: name,
    projectId: "p",
    factoryId: "ql/standard",
    status,
    waitingOnHuman: status === "waiting-human",
    attempts: [],
    returnBudgetsUsed: {},
    createdAt: now,
    updatedAt: now,
    ...over,
  }) as unknown as FactoryRunRow

const shown = (rows: FactoryRunRow[]) => shownRuns(rows, runStandings(tasks, [], now))
const words = (rows: FactoryRunRow[]) => shown(rows).map(shownWord)

describe("a run's status is its task's place on Home", () => {
  test("a question, a live agent and nobody read as they do on Home", () => {
    const home = runAttention({ tasks, project: "", agent: "", now }, [])
    expect(home.items.map((item) => item.own.task.id)).toEqual(["p~asking"])
    expect(home.shell.running.map((t) => t.id)).toEqual(["p~working"])
    expect(home.shell.idle.map((t) => t.id)).toEqual(["p~alone"])
    expect(words([run("asking"), run("working"), run("alone")])).toEqual([
      "Needs you",
      "Running",
      "No agent",
    ])
  })

  test("a gate that was answered reads as running although the engine still waits", () => {
    expect(words([run("working", "waiting-human")])).toEqual(["Running"])
  })

  test("a finished or closed task is not running", () => {
    expect(words([run("shipped"), run("dropped")])).toEqual(["Done", "Closed"])
  })

  test("the engine's state stands for a stop, an ended run, an earlier run and an unknown task", () => {
    expect(words([run("alone", "blocked-recovery"), run("alone", "failed")])).toEqual([
      "Blocked",
      "Failed",
    ])
    expect(words([run("asking", "cancelled", { runId: "run-before" })])).toEqual(["Cancelled"])
    expect(words([run("elsewhere"), run("elsewhere", "waiting-human")])).toEqual([
      "Running",
      "Needs you",
    ])
  })
})

test("a stage counts the tasks that wait for the person, as Home does", () => {
  const rows = shown([run("asking"), run("working"), run("alone"), run("shipped")])
  expect(countWaiting(rows)).toBe(1)
})

test("Runs filters by the status it shows", () => {
  const spec = {
    blueprint: { stageOrder: [], stages: {} },
  } as unknown as FactorySpec
  const view = rtl.render(
    <FactoryRunsTab
      spec={spec}
      runs={shown([run("asking"), run("working"), run("alone")])}
      onStage={() => {}}
      onOpenTask={() => {}}
    />,
  )
  const pick = (name: string) => {
    rtl.fireEvent.click(view.getByRole("combobox", { name: "Filter runs by status" }))
    chooseOption(rtl, rtl.within(document.body).getByRole("option", { name }))
  }
  const listed = () =>
    view
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.textContent)
  pick("Needs you")
  expect(listed()).toEqual([expect.stringContaining("asking")])
  pick("Running")
  expect(listed()).toEqual([expect.stringContaining("working")])
  pick("No agent")
  expect(listed()).toEqual([expect.stringContaining("alone")])
})

test("Runs says what each stage usually takes, and a stage lists its own runs", () => {
  const stage = (id: string, displayName: string) => ({ id, displayName, surface: "stage" })
  const spec = {
    blueprint: {
      stageOrder: ["plan", "checks"],
      stages: { plan: stage("plan", "Plan"), checks: stage("checks", "Checks") },
    },
  } as unknown as FactorySpec
  const usage = (plan: number, tokens: number) => ({
    stageUsage: { plan: { ms: plan * 60_000, tokens }, checks: { ms: 60_000, tokens: 0 } },
  })
  const picked: (string | null)[] = []
  const view = rtl.render(
    <FactoryRunsTab
      spec={spec}
      runs={shown([
        run("shipped", "completed", usage(4, 200_000)),
        run("dropped", "completed", usage(8, 400_000)),
        run("working"),
      ])}
      onStage={(id) => picked.push(id)}
    />,
  )
  const cells = [...view.getByTestId("stage-usage").querySelectorAll("li")]
  expect(cells.map((cell) => cell.textContent)).toEqual(["Plan6m300K tokens", "Checks1m"])
  rtl.fireEvent.click(rtl.within(cells[0] as HTMLElement).getByRole("button"))
  expect(picked).toEqual(["plan"])
})

test("only runs with pages offer Open report and a missing page leaves its summary", async () => {
  const spec = { blueprint: { stageOrder: [], stages: {} } } as unknown as FactorySpec
  const row = (name: string, hasPage: boolean) =>
    run(name, "completed", {
      taskId: null,
      automationRun: {
        runId: name,
        projectId: "p",
        automationId: "report",
        title: name,
        prs: [],
        escalations: [],
        updatedAt: now,
        hasPage,
      },
    })
  const view = rtl.render(
    <FactoryRunsTab
      spec={spec}
      runs={shown([row("Lines only", false), row("Needs attention", true)])}
      onStage={() => {}}
    />,
  )
  const open = view.getByRole("button", { name: "Open report" })
  const original = globalThis.fetch
  try {
    globalThis.fetch = (async () =>
      Response.json({ ok: false }, { status: 404 })) as unknown as typeof fetch
    rtl.fireEvent.click(open)
    expect((await view.findByRole("alert")).textContent).toContain("summary")
    expect(view.getByText("Needs attention")).toBeTruthy()
    expect(view.getByText("Lines only")).toBeTruthy()
  } finally {
    globalThis.fetch = original
  }
})
