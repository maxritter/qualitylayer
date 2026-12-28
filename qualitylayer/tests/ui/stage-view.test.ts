// One rule says what stands on a stage's page, for every stage of every shipped factory: what agents do
// while they work, and at a stop the drawn page or, without one, the document.

import { describe, expect, test } from "bun:test"
import type { StopView } from "../../src/core/stop/types.ts"
import type { ResolvedFactoryRun, StageAttemptRecord } from "../../src/factory-contracts.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import catalog from "../../src/ui/demo/factory-builtins.json" with { type: "json" }
import { stageView } from "../../src/ui/steps/stage-view.ts"
import { standsWords } from "../../src/ui/steps/stop/stop-meta.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

type Spec = ResolvedFactoryRun["pinnedSpec"]
type Status = StageAttemptRecord["status"]

const FACTORIES = Object.entries(catalog.factories).map(
  ([name, { spec }]) => [name, spec as unknown as Spec] as const,
)

function runAt(spec: Spec, stageId: string, status: Status): ResolvedFactoryRun {
  const stage = spec.blueprint.stages[stageId]
  const gates = Object.values(stage?.gates ?? {}).map(({ id }) => ({
    gateId: id,
    kind: "approve",
    state: "pending",
    revisionDigest: "r",
  }))
  return {
    runId: "run",
    revision: 1,
    status: status === "waiting-human" ? "waiting-human" : "running",
    executingStageId: stageId,
    executingAttemptId: "a1",
    pinnedSpec: spec,
    attempts: [
      {
        attemptId: "a1",
        stageId,
        surface: stage?.surface,
        visit: 1,
        status,
        gates,
        candidate: null,
      },
    ],
  } as unknown as ResolvedFactoryRun
}

const PAGE = {
  name: "page",
  file: "artifacts/page.html",
  revision: "r1",
  drawnAt: 1,
  older: null,
  changedSinceApproval: false,
  compare: false,
}
const stopOf = (state: StopView["state"], page = true): StopView => ({
  stop: "x",
  gate: "g",
  ask: null,
  state,
  page: page ? PAGE : null,
  facts: null,
  proof: [],
})

function bodyAt(spec: Spec, stageId: string, status: Status, stop: StopView | null) {
  const surface = spec.blueprint.stages[stageId]?.surface
  const task = detail({
    stage: surface === "plan" ? "plan" : surface === "verify" ? "verify" : "implement",
    verifyMode: surface === "verify" && status === "waiting-human" ? "yours" : null,
    action: null,
    gate: null,
    factoryRun: runAt(spec, stageId, status),
    ...(stop ? { stops: { [stageId]: stop } } : {}),
  } as Partial<TaskDetail>)
  return stageView(task, `stage:${stageId}`, { stageId })?.body
}

describe("every stage of every shipped factory", () => {
  for (const [name, spec] of FACTORIES)
    test(name, () => {
      for (const [id, stage] of Object.entries(spec.blueprint.stages)) {
        expect([id, bodyAt(spec, id, "running", stopOf("working", false))]).toEqual([id, "list"])
        if (Object.keys(stage.gates).length === 0) continue
        expect([id, bodyAt(spec, id, "waiting-human", stopOf("open"))]).toEqual([id, "page"])
        const without = bodyAt(spec, id, "waiting-human", stopOf("open", false))
        // A stop on a stage that only runs checks or reviews has those as what there is to read.
        const listed = ["build", "checks", "reviews"].includes(stage.surface)
        expect([id, without]).toEqual([id, listed ? "list" : "document"])
      }
    })
})

describe("a task without a factory run", () => {
  const at = (patch: Partial<TaskDetail>, view: string) =>
    stageView(detail({ action: null, gate: null, ...patch } as Partial<TaskDetail>), view)

  test("the Plan is a list until it is asked about, readable while a second opinion reads it", () => {
    expect(at({ stage: "plan" }, "01-plan.md")?.body).toBe("list")
    const reviewing = { id: "review-plan", state: "running" } as TaskDetail["helpers"][number]
    expect(at({ stage: "plan", helpers: [reviewing] }, "01-plan.md")?.body).toBe("document")
    expect(at({ stage: "plan", gate: pendingGate("01-plan.md") }, "01-plan.md")?.body).toBe(
      "document",
    )
    expect(at({ stage: "plan", stops: { plan: stopOf("open") } }, "01-plan.md")?.body).toBe("page")
  })

  test("an old task keeps its Plan and its result readable as documents", () => {
    expect(at({ stage: "shipped" }, "01-plan.md")).toMatchObject({ key: "plan", body: "document" })
    expect(at({ stage: "shipped" }, "verify")).toMatchObject({ key: "verify", body: "document" })
  })

  test("Verify is a list until it turns to the person, though a page is drawn already", () => {
    const stops = { verify: stopOf("working") }
    expect(at({ stage: "verify", verifyMode: "checking", stops }, "verify")?.body).toBe("list")
    expect(at({ stage: "verify", verifyMode: "yours", stops }, "verify")?.body).toBe("page")
  })

  test("where Approve stands in the row, the row does not say as well that it waits for the person", () => {
    const says = (patch: Partial<TaskDetail>, view: string) => {
      const task = detail({ action: null, gate: null, ...patch } as Partial<TaskDetail>)
      const stage = stageView(task, view)
      if (stage === null) throw new Error("no stage")
      return standsWords(task, stage, { callsLeft: 0, idle: true })
    }
    const yours = { stage: "verify", verifyMode: "yours" } as const
    // Plain text and a drawn page alike.
    expect(says({ ...yours, gate: pendingGate("final") }, "verify")).toBeUndefined()
    expect(says({ ...yours, stops: { verify: stopOf("open") } }, "verify")).toBeUndefined()
    expect(says({ ...yours, gate: pendingGate("final"), archived: true }, "verify")).toBe(
      "ready for your review",
    )
    expect(says({ stage: "plan", gate: pendingGate("01-plan.md") }, "01-plan.md")).toBeUndefined()
  })

  test("a review has one stage of its own", () => {
    expect(at({ type: "review", stage: "chat" }, "verify")).toMatchObject({
      key: "review",
      surface: "review",
      body: "list",
    })
    expect(
      at({ type: "review", stage: "chat", stops: { review: stopOf("open") } }, "verify")?.body,
    ).toBe("page")
  })
})
