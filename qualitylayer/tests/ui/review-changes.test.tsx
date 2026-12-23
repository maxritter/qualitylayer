// The bar over a waiting task: its button always ends in something the person sees, also when the page
// already shows the stage that waits. On Verify it opens the diff, on a factory's own stage it goes to
// the decision; the focus follows.
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { stoppedSentence } from "../../src/core/run/contracts.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"
import { pendingGate } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { StageGateCard } = await import("../../src/ui/steps/factory/StageGateCard.tsx")

afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

/** A run that waits for the person at `surface`'s gate. */
function waiting(surface: "plan" | "verify" | "stage", gateId: string): TaskDetail["factoryRun"] {
  const gate = { id: gateId, kind: "approve", final: surface === "verify", prompt: "Decide." }
  return {
    runId: "run-1",
    projectId: "proj",
    checkoutId: "c",
    factoryId: surface === "stage" ? "team" : "ql/standard",
    revision: 1,
    status: "waiting-human",
    executingStageId: surface,
    executingAttemptId: "att-1",
    bindings: {},
    parameters: {},
    pinnedSpec: {
      suites: {},
      reviews: {},
      blueprint: {
        stageOrder: [surface],
        stages: {
          [surface]: {
            id: surface,
            displayName: surface === "stage" ? "Reproduce" : surface,
            surface,
            stepProjection: surface === "stage" ? "implement" : surface,
            gates: { [gateId]: gate },
            gateOrder: [gateId],
            to: [],
          },
        },
      },
    },
    attempts: [
      {
        attemptId: "att-1",
        stageId: surface,
        stageLabel: surface === "stage" ? "Reproduce" : surface,
        surface,
        visit: 1,
        status: "waiting-human",
        candidate: null,
        gates: [{ gateId, kind: "approve", state: "pending", revisionDigest: "r" }],
        telemetry: { memoryLessonHits: [], checkOutcomes: {} },
        evidenceRefs: [],
      },
    ],
  } as unknown as TaskDetail["factoryRun"]
}

function show(step: "plan" | "verify", patch: Partial<TaskDetail>, doc?: string) {
  const world = stepPageApi(step, (task) => ({ ...task, question: null, batch: null, ...patch }))
  const go = mock()
  const view = rtl.render(
    <TaskView
      task={world.task()}
      doc={doc ?? (step === "plan" ? "01-plan.md" : "verify")}
      version={1}
      theme="light"
      api={{ ...world.api, currentTurnLayout: true }}
      go={go}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={false}
      onRail={() => {}}
    />,
  )
  return { view, go }
}

test("Review changes on Verify opens the diff and takes the focus there", async () => {
  const { view } = show("verify", {
    stage: "verify",
    action: "final",
    verifyMode: "yours",
    gate: { ...pendingGate("final"), id: "g1" } as TaskDetail["gate"],
    factoryRun: waiting("verify", "final"),
  })
  const banner = await view.findByTestId("attention-banner")
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Review changes" }))
  const diff = await view.findByTestId("review-workspace")
  await rtl.waitFor(() => expect(diff.contains(document.activeElement)).toBe(true))
})

test("a Plan that waits for its approval offers no change to review; another page leads to it", async () => {
  const patch: Partial<TaskDetail> = {
    stage: "plan",
    action: "review",
    gate: { ...pendingGate("01-plan.md"), id: "g1" } as TaskDetail["gate"],
    factoryRun: waiting("plan", "approve-plan"),
  }
  const { view } = show("plan", patch)
  expect(await view.findByRole("button", { name: "Approve Plan" })).toBeTruthy()
  expect(view.queryByTestId("attention-banner")).toBeNull()
  view.unmount()
  const other = show("plan", patch, "implement")
  const banner = await other.view.findByTestId("attention-banner")
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Review the Plan" }))
  expect(other.go).toHaveBeenLastCalledWith(expect.objectContaining({ doc: "01-plan.md" }))
})

test("the bar of a factory's own stage takes the person to the decision already on the page", async () => {
  const factoryRun = waiting("stage", "check-in")
  const { view } = show("verify", {
    stage: "implement",
    action: null,
    gate: null,
    factoryRun,
  })
  rtl.render(
    <StageGateCard
      task={{ id: "p~t", files: [] } as unknown as TaskDetail}
      run={factoryRun as NonNullable<typeof factoryRun>}
      attemptId="att-1"
    />,
  )
  const banner = await view.findByTestId("attention-banner")
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Review Reproduce" }))
  await rtl.waitFor(() =>
    expect(document.activeElement?.getAttribute("data-testid")).toBe("factory-stage-gate"),
  )
})

const STOPPED = stoppedSentence("claude-code", { kind: "asked" })

test("a build that stopped early says why on the page, with one click to write to its agent", async () => {
  const world = stepPageApi("implement", (task) => ({
    ...task,
    stage: "implement",
    action: null,
    question: null,
    batch: null,
    gate: null,
    needs: [],
    live: undefined,
    slices: [],
    timeline: null,
    pages: task.pages?.map((page) =>
      page.step === "implement"
        ? { ...page, body: "", markers: [], blocks: [], problems: [] }
        : page,
    ),
  }))
  const task = world.task()
  const intent: RunWindow["intent"] = {
    version: 1,
    target: "human-review",
    driver: "hook",
    task: task.id,
    nativeSession: "native",
    armedAt: "2026-12-22T09:00:00Z",
    state: "waiting",
    reason: STOPPED,
  }
  const run = {
    id: "build",
    generation: 1,
    agent: "claude-code",
    title: task.title,
    status: "running",
    startedAt: "2026-12-22T09:00:00Z",
    updatedAt: "2026-12-22T09:10:00Z",
    firstPromptAt: "2026-12-22T09:00:01Z",
    nativeSession: "native",
    task: task.id,
    purpose: { kind: "task", task: task.id },
    intent,
  } as unknown as RunWindow
  const onRail = mock()
  const view = rtl.render(
    <RunProvider adapter={{ ...createDemoRunAdapter(), list: async () => [run] }}>
      <TaskView
        task={task}
        doc="implement"
        version={1}
        theme="light"
        api={{ ...world.api, currentTurnLayout: true }}
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={false}
        onRail={onRail}
      />
    </RunProvider>,
  )
  const banner = await view.findByTestId("attention-banner")
  expect(banner.textContent).toContain(STOPPED)
  expect(banner.getAttribute("data-tone")).toBe("neutral")
  expect(await view.findByRole("heading", { name: "The build stopped" })).toBeTruthy()
  expect(view.queryByText("Generating slices and tasks")).toBeNull()
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Send a message" }))
  expect(onRail).toHaveBeenLastCalledWith(true)
})
