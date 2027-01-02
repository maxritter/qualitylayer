import type { FlowStepId } from "../core/flow.ts"
import type {
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
  StageAttemptStatus,
  StageSurface,
} from "../factory-contracts.ts"
import type { TaskDetail } from "./api.ts"
import { fileOf } from "./model-core.ts"
import type { StageTab, TabTone } from "./model-tabs.ts"
import { makeStageTab } from "./model-tabs-helpers.ts"

const SURFACE_STEPS: Record<StageSurface, FlowStepId> = {
  plan: "plan",
  build: "implement",
  verify: "verify",
  checks: "verify",
  reviews: "verify",
  stage: "verify",
}

/**
 * The document a stage's page stands on: the Plan, the build or Verify for the stages those pages
 * run, whatever the stage is called; none for a factory's own stage, whose page is its route alone.
 */
export function factoryStageDoc(task: TaskDetail, stage: FactoryStageDef): string | null {
  if (stage.surface === "plan") return fileOf(task, "plan") || null
  if (stage.surface === "build") return "checkpoint"
  if (stage.surface === "verify") return "verify"
  return null
}

function factoryStageViewKey(task: TaskDetail, stage: FactoryStageDef): string {
  if (stage.surface === "plan") return fileOf(task, "plan") || `stage:${stage.id}`
  if (stage.surface === "build" && stage.id === "implement") return "checkpoint"
  if (stage.surface === "verify" && stage.id === "verify") return "verify"
  return `stage:${stage.id}`
}

type AttemptTone = { tone: TabTone; state: string; skipped?: boolean }

const ATTEMPT_TONES: Record<StageAttemptStatus, AttemptTone> = {
  passed: { tone: "done", state: "" },
  // The stage is over; a check that could not run is told apart on its page.
  incomplete: { tone: "done", state: "a check not run" },
  "waiting-human": { tone: "you", state: "your review" },
  running: { tone: "live", state: "running" },
  queued: { tone: "live", state: "queued" },
  failed: { tone: "bad", state: "failed" },
  "blocked-recovery": { tone: "you", state: "your decision" },
  cancelled: { tone: "bad", state: "cancelled" },
  "not-needed": { tone: "todo", state: "skipped", skipped: true },
  skipped: { tone: "todo", state: "skipped", skipped: true },
}

function attemptTone(
  attempt: StageAttemptRecord | undefined,
  executing: boolean,
  { kind }: Pick<ResolvedFactoryRun["pinnedSpec"], "kind">,
): AttemptTone {
  // A pull request review that found something did its work: the drafts carry what it found.
  if (kind === "review" && attempt?.status === "failed" && attempt.transitionTaken)
    return { tone: "done", state: "found something" }
  if (attempt) return ATTEMPT_TONES[attempt.status]
  return executing ? { tone: "live", state: "running" } : { tone: "todo", state: "" }
}

/** How each stage stands: passed by on a shorter way, to be done again after one was sent back, or as it ended. */
function tonesOf(run: ResolvedFactoryRun): (stageId: string) => AttemptTone {
  const { stageOrder } = run.pinnedSpec.blueprint
  const latest = new Map(run.attempts.map((attempt) => [attempt.stageId, attempt]))
  const furthest = stageOrder.findLastIndex((stageId) => latest.has(stageId))
  const now = stageOrder.indexOf(run.executingStageId ?? "")
  return (stageId) => {
    const at = stageOrder.indexOf(stageId)
    const attempt = latest.get(stageId)
    if (attempt === undefined && at !== now && at < furthest) return ATTEMPT_TONES.skipped
    // Sent back, the work comes through here once more: an earlier round's result is no result yet.
    const again = now !== -1 && at > now
    return attemptTone(again ? undefined : attempt, at === now, run.pinnedSpec)
  }
}

export function buildFactoryStageTabs(task: TaskDetail, run: ResolvedFactoryRun): StageTab[] {
  const { stages, stageOrder } = run.pinnedSpec.blueprint
  const toneOf = tonesOf(run)
  return stageOrder.flatMap((stageId): StageTab[] => {
    const stage = stages[stageId]
    if (!stage) return []
    const latest = run.attempts.findLast((a) => a.stageId === stageId)
    const executing = run.executingStageId === stageId
    const { tone, state, skipped } = toneOf(stageId)
    const hasHumanGate = stage.gateOrder.length > 0
    const round = latest?.visit ?? 1
    return [
      {
        ...makeStageTab({
          step: stage.stepProjection ?? SURFACE_STEPS[stage.surface],
          key: factoryStageViewKey(task, stage),
          label: stage.displayName,
          state,
          tone,
          enabled: latest !== undefined || executing || stage.surface === "plan",
          title: stage.description ?? stage.displayName,
        }),
        stageId,
        ...(latest ? { attemptId: latest.attemptId } : {}),
        // A step that waits for its next run is in no round yet.
        ...(round > 1 && tone !== "todo" ? { round } : {}),
        ...(executing ? { executing: true } : {}),
        ...(hasHumanGate ? { hasHumanGate: true } : {}),
        ...(skipped ? { skipped: true } : {}),
      },
    ]
  })
}

/** The kind of stage an address without a stage names by its document; null for any other file. */
function surfaceNamed(task: TaskDetail, doc: string | null): StageSurface | null {
  if (doc === null) return task.action === "implement" ? "plan" : null
  if (doc === "verify") return "verify"
  if (doc === "checkpoint" || doc === "implement") return "build"
  return doc === fileOf(task, "plan") ? "plan" : null
}

/**
 * The stage whose page the route shows: the one it names, by id or by its document, else the one that
 * runs. Once a Plan is approved and nothing builds yet the task still opens on that Plan, so the
 * track marks its stage. A finished build read while Verify runs is the build's page, not Verify's.
 */
export function viewedFactoryStage(
  task: TaskDetail,
  { stageId, doc }: { stageId?: string; doc: string | null },
): string | undefined {
  const run = task.factoryRun
  if (stageId !== undefined || !run) return stageId
  const { stages: byId } = run.pinnedSpec.blueprint
  const stages = Object.values(byId)
  const running = run.executingStageId ? byId[run.executingStageId] : undefined
  const shown = surfaceNamed(task, doc)
  const named = running?.surface === shown ? running : stages.find((s) => s.surface === shown)
  const found = named?.id ?? run.executingStageId
  if (found) return found
  // A factory without a Verify stage (a pull request review) ends on the page of its last one.
  const verifies = stages.some((stage) => stage.surface === "verify")
  const rests = doc === null || doc === "verify"
  return verifies || !rests ? undefined : run.attempts.at(-1)?.stageId
}
