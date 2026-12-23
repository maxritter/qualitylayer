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

/** The same run in a factory whose Plan comes after that stage, as Bugfix's does. */
function beforeThePlan(run: TaskDetail["factoryRun"]): TaskDetail["factoryRun"] {
  if (!run) return run
  const { blueprint } = run.pinnedSpec
  const plan = waiting("plan", "approve-plan")?.pinnedSpec.blueprint.stages ?? {}
  return {
    ...run,
    pinnedSpec: {
      ...run.pinnedSpec,
      blueprint: { ...blueprint, stages: { ...blueprint.stages, ...plan } },
    },
  }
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

test("on Verify's own page the header decides and no bar repeats it; another page's bar opens the diff", async () => {
  const patch: Partial<TaskDetail> = {
    stage: "verify",
    action: "final",
    verifyMode: "yours",
    gate: { ...pendingGate("final"), id: "g1" } as TaskDetail["gate"],
    factoryRun: waiting("verify", "final"),
  }
  const own = show("verify", patch)
  expect(await own.view.findByTestId("review-approval-actions")).toBeTruthy()
  expect(own.view.queryByTestId("attention-banner")).toBeNull()
  own.view.unmount()
  const { view } = show("verify", patch, "implement")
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

test("a factory's own stage is decided in the header; the bar leads there from another page only", async () => {
  const patch: Partial<TaskDetail> = {
    stage: "implement",
    action: null,
    gate: null,
    factoryRun: beforeThePlan(waiting("stage", "check-in")),
  }
  const own = show("verify", patch, "stage:stage")
  expect(await own.view.findByTestId("factory-stage-gate")).toBeTruthy()
  expect(own.view.queryByTestId("attention-banner")).toBeNull()
  own.view.unmount()
  const other = show("verify", patch, "01-plan.md")
  const banner = await other.view.findByTestId("attention-banner")
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Review Reproduce" }))
  expect(other.go).toHaveBeenCalled()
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
  expect(view.getByTestId("step-page").getAttribute("data-step")).toBe("implement")
  rtl.fireEvent.click(rtl.within(banner).getByRole("button", { name: "Send a message" }))
  expect(onRail).toHaveBeenLastCalledWith(true)
})
