// Which stage a task's page shows, and which of the two bodies stands on it: the list of what agents
// do, or what the person reads at a stop. One rule for Standard, every factory and a review, read from
// the stage's place in the run and its records, never from what it is called. Pure: no DOM, no fetch.

import { type StageGateHold, stageGateHold } from "../../core/factory-runtime/stage-hold.ts"
import type { FlowStepId } from "../../core/flow.ts"
import { REVIEW_STOP } from "../../core/stop/names.ts"
import type { StopView } from "../../core/stop/types.ts"
import type {
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
  StageSurface,
} from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { inReview, reviewGate, viewedStep } from "../model-core.ts"

/** What the body of a stage's page is. */
export type StageBody = "list" | "page" | "document"

export type StageView = {
  /** The stage's id in its factory; the step's name without a factory run; `review` for a review. */
  key: string
  /** Where its document and records live. */
  step: FlowStepId
  surface: StageSurface | "review"
  stage: FactoryStageDef | null
  run: ResolvedFactoryRun | null
  attempt: StageAttemptRecord | undefined
  attempts: StageAttemptRecord[]
  /** What the server says about the stop: its page, facts and proof. */
  stop: StopView | null
  body: StageBody
  /** The person's decision this stage waits on, when the header takes it here. */
  hold: StageGateHold | null
}

const STEP_SURFACE: Record<FlowStepId, StageSurface> = {
  plan: "plan",
  implement: "build",
  verify: "verify",
}

const SURFACE_STEP: Partial<Record<StageSurface, FlowStepId>> = {
  plan: "plan",
  build: "implement",
  verify: "verify",
}

/** The stage of the run this address shows: the one it names, else the one behind the step's page. */
export function stageOf(
  run: ResolvedFactoryRun,
  view: string,
  stageId: string | undefined,
): FactoryStageDef | null {
  const { stages } = run.pinnedSpec.blueprint
  const named = stageId ?? (view.startsWith("stage:") ? view.slice("stage:".length) : undefined)
  if (named !== undefined) return stages[named] ?? null
  const step = viewedStep(view)
  const surface = step === null ? null : STEP_SURFACE[step]
  const behind = Object.values(stages).find((stage) => stage.surface === surface)
  return behind ?? (run.executingStageId ? (stages[run.executingStageId] ?? null) : null)
}

const atWork = (attempt: StageAttemptRecord | undefined) =>
  attempt?.status === "running" || attempt?.status === "queued"

/** The person was asked at this stop, whether or not they answered yet. */
const wasAsked = (stop: StopView | null): boolean =>
  stop?.state === "open" || stop?.state === "decided"

/** The Plan is whole: the person was asked about it, or a second opinion reads it already. */
const planStopped = (task: TaskDetail, stop: StopView | null): boolean => {
  const secondOpinion = task.helpers.some(({ id }) => id === "review-plan")
  return secondOpinion || wasAsked(stop) || reviewGate(task) !== null || task.stage !== "plan"
}

/** Stages whose own records make a list: what they did stays readable there when no page was drawn. */
const LISTED: ReadonlySet<StageView["surface"]> = new Set(["build", "checks", "reviews"])

function bodyOf(
  task: TaskDetail,
  surface: StageView["surface"],
  attempt: StageAttemptRecord | undefined,
  stop: StopView | null,
): StageBody {
  const page = stop?.page != null
  if (surface === "review") return task.reviewOnly?.record || page ? drawn(page) : "list"
  // Verify turns to the person as a whole: until then its page would show a result still being checked.
  if (surface === "verify") return inReview(task) || stop?.state === "open" ? drawn(page) : "list"
  if (LISTED.has(surface)) return page && !atWork(attempt) ? "page" : "list"
  if (surface === "plan") return page || planStopped(task, stop) ? drawn(page) : "list"
  // A new round after a request for changes shows what agents do, as Verify does.
  return attempt !== undefined && !atWork(attempt) ? drawn(page) : "list"
}

const drawn = (page: boolean): StageBody => (page ? "page" : "document")

export function stageView(
  task: TaskDetail,
  view: string,
  address: { stageId?: string | undefined; attemptId?: string | undefined } = {},
): StageView | null {
  const run = task.factoryRun ?? null
  if (task.type === "review") {
    const stop = task.stops?.[REVIEW_STOP] ?? null
    return {
      key: REVIEW_STOP,
      step: "verify",
      surface: "review",
      stage: null,
      run,
      attempt: undefined,
      attempts: [],
      stop,
      body: bodyOf(task, "review", undefined, stop),
      hold: null,
    }
  }
  const stage = run === null ? null : stageOf(run, view, address.stageId)
  const step = stage === null ? viewedStep(view) : (SURFACE_STEP[stage.surface] ?? "verify")
  if (step === null) return null
  const surface = stage?.surface ?? STEP_SURFACE[step]
  const attempts = run?.attempts.filter((each) => each.stageId === stage?.id) ?? []
  const attempt = attempts.find((each) => each.attemptId === address.attemptId) ?? attempts.at(-1)
  const key = stage?.id ?? step
  const now = task.stops?.[key] ?? null
  // A stage has one page, drawn again each round: an earlier round shows what it wrote, never the newer page.
  const stop = now && attempt !== attempts.at(-1) ? { ...now, page: null } : now
  const hold = stageGateHold(run)
  return {
    key,
    step: stage?.stepProjection ?? step,
    surface,
    stage,
    run,
    attempt,
    attempts,
    stop,
    body: bodyOf(task, surface, attempt, stop),
    hold: hold !== null && hold.stage.id === stage?.id ? hold : null,
  }
}
