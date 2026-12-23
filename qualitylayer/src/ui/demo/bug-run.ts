// The Bugfix run behind the export bug, on the real definition of the built-in factory. Loaded with the open
// task: the list needs only the factory's name.

import type {
  ComponentCheckRecord,
  FactorySpec,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { BUG_STAGE, bugStateOf } from "./bug-task.ts"
import catalog from "./factory-builtins.json" with { type: "json" }

const MIN = 60_000
const SPEC = (catalog as unknown as { factories: Record<string, { spec: FactorySpec }> }).factories[
  "ql/bugfix"
]?.spec as FactorySpec

/** How long each stage took, in minutes. */
const TOOK: Record<string, number> = { reproduce: 9, "root-cause": 12, fix: 8, verify: 11 }

const record = (
  stepId: string,
  point: ComponentCheckRecord["point"],
  outcome: ComponentCheckRecord["outcome"],
  summary: string,
): ComponentCheckRecord => ({
  stepId,
  component: null,
  componentDigest: null,
  point,
  resultFormat: "ql-check-result/v1",
  outcome,
  exitCode: outcome === "passed" ? 0 : null,
  summary,
  durationMs: 9_000,
  findings: [],
  findingsDropped: 0,
  notChecked: [],
  candidateDigest: "demo",
})

const CHECKS: ComponentCheckRecord[] = [
  record("regression-test", "suite", "passed", "Red before the fix, green after it"),
  record("project-checks", "suite", "passed", "214 tests, types and lint"),
  record("betterleaks", "suite", "passed", "No secrets in 3 files"),
  record("opengrep", "suite", "passed", "No risky code in 3 files"),
  record("code", "review", "passed", "The fix is the approved one."),
  record("sql", "review", "passed", "One question for each block; the index is used."),
]

function attemptOf(
  stage: FactoryStageDef,
  at: { now: boolean; ended: number },
): StageAttemptRecord {
  const busy = at.now && stage.id === "fix"
  const ms = (TOOK[stage.id] ?? 5) * MIN
  return {
    attemptId: `att-${stage.id}`,
    scopeFrameId: "root",
    stageId: stage.id,
    stageLabel: stage.displayName,
    surface: stage.surface,
    visit: 1,
    status: busy ? "running" : at.now ? "waiting-human" : "passed",
    workerId: stage.worker,
    resolvedAgent: "codex",
    resolvedModel: "gpt-6.3-astra",
    sessionId: null,
    sessionMode: "reused-live",
    startedAt: at.ended - ms,
    endedAt: at.now ? null : at.ended,
    durationMs: at.now ? null : ms,
    candidate: null,
    gates: stage.gateOrder.slice(0, 1).map((gateId) => ({
      gateId,
      kind: stage.gates[gateId]?.kind ?? "approve",
      state: at.now ? "pending" : "approved",
      revisionDigest: "demo",
      ...(at.now ? {} : { decidedAt: at.ended, decidedBy: "app" as const }),
    })),
    telemetry: {
      inputTokens: 0,
      outputTokens: 0,
      estimatedUsd: null,
      checkOutcomes: {},
      memoryLessonHits: [],
      unambiguousFindings: 0,
      ambiguousFindings: 0,
    },
    evidenceRefs: [],
    ...(stage.id === "verify" ? { checkRecords: CHECKS } : {}),
  }
}

export function withBugRun(task: TaskDetail): TaskDetail {
  const state = bugStateOf(task)
  const { stages, stageOrder } = SPEC.blueprint
  const here = stageOrder.indexOf(BUG_STAGE[state])
  const now = Date.now()
  // Approved: the last stage is over too, and the run with it.
  const over = task.stage === "shipped"
  const attempts = stageOrder.slice(0, here + 1).map((id, at) =>
    attemptOf(stages[id] as FactoryStageDef, {
      now: at === here && !over,
      ended: now - (here - at) * 14 * MIN,
    }),
  )
  const run: ResolvedFactoryRun = {
    reducerVersion: 1,
    pinFormat: 2,
    runId: "demo-run-bugfix",
    projectId: task.project,
    checkoutId: "/demo/acme/web",
    taskSlug: task.slug,
    factoryId: "ql/bugfix",
    factoryName: "Bugfix",
    definitionDigest: "demo",
    gitHeadAtStart: null,
    dirtyFactoryFiles: [],
    trigger: { kind: "manual", by: "app" },
    parameters: {},
    bindings: {},
    pinnedSpec: SPEC,
    scopeStack: [],
    revision: here + 1,
    executingStageId: BUG_STAGE[state],
    executingAttemptId: `att-${BUG_STAGE[state]}`,
    returnBudgetsUsed: {},
    budgetEpoch: 0,
    status: over ? "completed" : state === "bug-fix" ? "running" : "waiting-human",
    attempts,
    createdAt: now - 60 * MIN,
    updatedAt: now - MIN,
  }
  return { ...task, factoryRun: run }
}
