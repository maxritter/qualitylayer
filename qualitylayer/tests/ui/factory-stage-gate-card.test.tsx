// The decision a factory's own stage waits on, as its page draws it: on every kind of stage page, with
// what the stage recorded, and only for the round and the gate that wait.
import { afterAll, afterEach, expect, test } from "bun:test"
import type { ResolvedFactoryRun, StageSurface } from "../../src/factory-contracts.ts"
import type { Api, TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { FactoryStageRouter } = await import("../../src/ui/steps/factory/FactoryStageRouter.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

type Kind = "approve" | "publish"

function runAt(id: string, surface: StageSurface, kind: Kind = "approve", waits = true) {
  const gate = {
    id: "check-in",
    prompt: "Review the reproduction and its red output.",
    outputs: "Confirm it, or correct it.",
    kind,
    final: false,
    ...(kind === "publish" ? { action: "pr.create" } : {}),
  }
  const stage = {
    id,
    displayName: "Reproduce",
    outputs: "The exact command and its red output.",
    gates: { "check-in": gate },
    gateOrder: ["check-in"],
    to: [],
    surface,
    stepProjection: "implement",
  }
  const plan = {
    ...stage,
    id: "root-cause",
    gates: {},
    gateOrder: [],
    surface: "plan",
    planSections: [{ op: "add", id: "reproduction", title: "Reproduction", as: "text" }],
  }
  return {
    runId: "run-1",
    projectId: "p",
    checkoutId: "c",
    factoryId: "team",
    revision: 3,
    status: waits ? "waiting-human" : "running",
    executingStageId: id,
    executingAttemptId: "att-1",
    bindings: {},
    parameters: {},
    pinnedSpec: {
      suites: {},
      reviews: {},
      blueprint: { stages: { [id]: stage, "root-cause": plan }, stageOrder: [id, "root-cause"] },
    },
    attempts: [
      {
        attemptId: "att-1",
        stageId: id,
        stageLabel: "Reproduce",
        surface,
        visit: 1,
        status: waits ? "waiting-human" : "running",
        resolvedModel: "",
        candidate: null,
        gates: [{ gateId: "check-in", kind, state: "pending", revisionDigest: "rev-1" }],
        telemetry: { memoryLessonHits: [], checkOutcomes: {} },
        evidenceRefs: [],
      },
    ],
  } as unknown as ResolvedFactoryRun
}

function show(run: ResolvedFactoryRun, api: Partial<Record<keyof Api, unknown>>) {
  const task = {
    id: "p~clock",
    slug: "clock",
    title: "Clock",
    project: "p",
    stage: "implement",
    me: { name: "Test", email: "t@example.com" },
    helpers: [],
    files: [{ name: "01-plan.md", role: "plan", exists: true }],
    factoryRun: run,
  } as unknown as TaskDetail
  return rtl.render(
    <FactoryStageRouter
      task={task}
      run={run}
      stageId={run.executingStageId ?? ""}
      api={api as unknown as Api}
    />,
  )
}

const recorded = async () => ({
  sections: [
    { title: "Reproduction", markdown: "## Reproduction\n\nexpected 14:05, received 12:05\n" },
    { title: "Summary", markdown: "## Summary\n\nNot part of this decision.\n" },
  ],
})

test("every kind of own stage page takes the decision, and a correction needs words", async () => {
  const pages: [string, StageSurface][] = [
    ["reproduce", "stage"],
    ["pre-pr", "checks"],
    ["reviews", "reviews"],
    ["simplify", "stage"],
    ["fix", "build"],
  ]
  for (const [id, surface] of pages) {
    const sent: Record<string, unknown>[] = []
    const factoryGate = async (_id: string, input: Record<string, unknown>) => sent.push(input)
    const view = show(runAt(id, surface), { factoryGate, sections: recorded })
    await view.findByText("expected 14:05, received 12:05")
    expect(view.queryByText("Not part of this decision.")).toBeNull()

    rtl.fireEvent.click(view.getByTestId("stage-gate-changes"))
    const send = view.getByTestId("stage-gate-send") as HTMLButtonElement
    expect(send.disabled).toBe(true)
    rtl.fireEvent.change(view.getByLabelText("What should change"), {
      target: { value: "Use the winter date." },
    })
    rtl.fireEvent.click(send)
    await rtl.waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      expectedRevision: 3,
      decision: "changes-requested",
      remark: "Use the winter date.",
      gateKey: { attemptId: "att-1", gateId: "check-in", revisionDigest: "rev-1" },
    })
    rtl.fireEvent.click(await view.findByTestId("stage-gate-approve"))
    await rtl.waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toMatchObject({ decision: "approved" })
    rtl.cleanup()
  }
})

test("a refused decision says why and keeps the controls", async () => {
  const factoryGate = async () => {
    throw new Error("Gate revision digest is stale; reload before deciding.")
  }
  const view = show(runAt("reproduce", "stage"), { factoryGate })
  rtl.fireEvent.click(view.getByTestId("stage-gate-approve"))
  expect((await view.findByRole("alert")).textContent).toContain("reload before deciding")
  expect((view.getByTestId("stage-gate-approve") as HTMLButtonElement).disabled).toBe(false)
})

test("a staged pull request can be created or left", async () => {
  const sent: Record<string, unknown>[] = []
  const factoryPublish = async (_id: string, input: Record<string, unknown>) => sent.push(input)
  const view = show(runAt("staged-pr", "stage", "publish"), { factoryPublish })
  expect(view.getByTestId("stage-gate-pr")).toBeTruthy()
  expect(view.queryByTestId("stage-gate-approve")).toBeNull()
  rtl.fireEvent.click(view.getByTestId("stage-gate-leave"))
  await rtl.waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]).toMatchObject({ gateId: "check-in", outcome: "declined" })
})

test("a stage still at work asks for nothing", () => {
  const view = show(runAt("reproduce", "stage", "approve", false), {})
  expect(view.queryByTestId("factory-stage-gate")).toBeNull()
  expect(view.queryByText("pending")).toBeNull()
})
