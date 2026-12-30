// Selecting which reviewer or panel runs for a review point, and its retry fallback.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Reviewer } from "../agents/binary.ts"
import { detectAgent } from "../agents/detect.ts"
import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import { modelMaker } from "../agents/model-maker.ts"
import { modelName } from "../agents/model-values.ts"
import { freshSessionWhy, PANEL_SEATS } from "../agents/reviewer-pick.ts"
import { type CrossReviewPoint, readConfig } from "../config.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { changeIsRisky } from "../done/risk.ts"
import { readSession, type Task } from "../task/store.ts"
import { planIsRisky, taskFlow } from "../task-flow.ts"
import { namesOf } from "./cross-flags.ts"
import { type PlanReader, planReaders, planStandIn } from "./factory-planners.ts"
import type { PanelSeat } from "./panel.ts"
import type { ExtraPlanner } from "./planners.ts"
import { installedAgents, type SelectedReviewer, selectedReviewer } from "./vendors.ts"

const NAMES = AGENT_NAMES

/** What a review reads: the Plan (`plan`), the built change (`verify`) or a factory's own stage. */
export type ReviewPoint = CrossReviewPoint | StageReviewPoint

/** One review of a factory's own stage, by its assignment (factory-runtime/stage-review-outside.ts). */
export type StageReviewPoint = `stage-${string}`

export const isStagePoint = (point: ReviewPoint): point is StageReviewPoint =>
  point.startsWith("stage-")

/**
 * `sonnet`: no second vendor can run, so a fresh reviewer of the working agent's own vendor reads the
 * Plan. `same-family`: another agent reviews, but its model is of the builder's maker.
 */
export type ReviewKind = "sonnet" | "same-family"

/** A seat of a Plan's review panel: an agent this computer can run, on its reviewing model. */
export type ReviewSeat = PanelSeat & { by: Reviewer }

export type CrossReviewStep = {
  point: ReviewPoint
  by: Reviewer
  name: string
  model: string
  /** The effort it reads at: an extra planner's or a chosen reviewer's own; every other review's is `REVIEW_EFFORT`. */
  effort?: string
  file: string
  kind?: ReviewKind
  /** Why this reviewer: "Codex (GPT) checks Claude's work." */
  why?: string
  /** Who was named to read the Plan too and did not, each with the reason in one sentence's words. */
  without?: string[]
  /** A Plan's review panel (the task's extra planners): two or three seats. */
  panel?: ReviewSeat[]
  /** A stage's review: its own brief, in place of the point's. */
  brief?: string
  /** A stage's review: record the answer, before the run counts as done; why it cannot, or null. */
  take?: (answer: string) => Promise<string | null>
}

export type GateStep = CrossReviewStep & { point: CrossReviewPoint }

export function reviewFile(task: Pick<Task, "dir">, point: ReviewPoint): string {
  return join(task.dir, REVIEWS_DIR, `${point}.md`)
}

function panelStep(task: Task, seats: ReviewSeat[]): CrossReviewStep {
  const first = seats[0] as ReviewSeat
  return {
    point: "plan",
    by: first.by,
    name: namesOf(seats),
    model: first.model,
    file: reviewFile(task, "plan"),
    why: `A panel reads the Plan: ${namesOf(seats)}.`,
    panel: seats,
  }
}

export const seatOf = ({ agent, model, effort }: ExtraPlanner): ReviewSeat => ({
  by: agent,
  name: NAMES[agent],
  model,
  ...(effort !== undefined ? { effort } : {}),
})

function stepOf(point: ReviewPoint, task: Task, pick: SelectedReviewer): CrossReviewStep {
  return {
    point,
    by: pick.agent,
    name: NAMES[pick.agent],
    model: pick.model,
    ...(pick.effort !== undefined ? { effort: pick.effort } : {}),
    file: reviewFile(task, point),
    why: pick.why,
    ...(pick.sameFamily ? { kind: "same-family" as const } : {}),
  }
}

function namedStep(task: Task, { agent, model, effort }: ExtraPlanner): CrossReviewStep {
  return {
    point: "plan",
    by: agent,
    name: NAMES[agent],
    model,
    ...(effort !== undefined ? { effort } : {}),
    file: reviewFile(task, "plan"),
    why: `${NAMES[agent]} was named to read this Plan.`,
  }
}

function sameVendorStep(
  task: Task,
  config: Awaited<ReturnType<typeof readConfig>>,
  working: string,
  installed: Reviewer[],
): CrossReviewStep | null {
  if (!isNativeAgent(working) || !installed.includes(working)) return null
  const model = config.secondOpinion.models[working]
  return {
    point: "plan",
    by: working,
    name: modelName(working, model),
    model,
    file: reviewFile(task, "plan"),
    kind: "sonnet",
    why: freshSessionWhy(working, modelMaker(model)),
  }
}

/** The agent of the task's session, or the one this command runs under. */
export async function workingAgentOf(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<string> {
  const recorded = (await readSession(ctx, task))?.agent
  if (recorded !== undefined && recorded !== "" && recorded !== "unknown") return recorded
  return detectAgent(ctx.env)
}

async function planReviewStep(ctx: Ctx, task: Task): Promise<CrossReviewStep | null> {
  if (!(await taskFlow(ctx, task)).planReview) return null
  const step = await planReviewerStep(ctx, task)
  return step !== null && (await planIsRisky(ctx, task))
    ? { ...step, why: `The Plan names a trust boundary, so it is reviewed. ${step.why}` }
    : step
}

/** Who is named to read the Plan and does not, each with the reason in one sentence's words. */
function notReading(
  named: readonly PlanReader[],
  reading: readonly PlanReader[],
  { working, installed }: { working: string; installed: readonly string[] },
): string[] {
  return named.flatMap((reader) => {
    const { agent, insteadOf } = reader
    if (reading.includes(reader)) {
      if (insteadOf === undefined) return []
      const why = installed.includes(insteadOf)
        ? "is too close to the agent that wrote this Plan"
        : "is not set up here"
      return [`${NAMES[insteadOf]} ${why}, so ${NAMES[agent]} read it instead`]
    }
    const why =
      agent === working
        ? " wrote this Plan and does not review its own"
        : installed.includes(agent)
          ? `: ${PANEL_SEATS} others read it, the most a Plan gets`
          : " is not set up here"
    return [`${NAMES[agent]}${why}`]
  })
}

async function planReviewerStep(ctx: Ctx, task: Task): Promise<CrossReviewStep | null> {
  const config = await readConfig(ctx)
  const working = await workingAgentOf(ctx, task)
  const installed = await installedAgents(ctx)
  // The agent that planned never reads its own Plan as an extra planner (it may have been picked
  // after `task start --planners`); the others still do, or the second opinion does.
  const named = await planReaders(ctx, task, () => planIsRisky(ctx, task))
  const able = named.filter((p) => p.agent !== working && installed.includes(p.agent))
  const extra = able.slice(0, PANEL_SEATS)
  const unread = notReading(named, extra, { working, installed })
  const without = unread.length > 0 ? { without: unread } : {}
  if (extra.length >= 2) return { ...panelStep(task, extra.map(seatOf)), ...without }
  const only = extra[0]
  if (only !== undefined) return { ...without, ...namedStep(task, only) }
  const other = await selectedReviewer(ctx, working, task)
  const usual =
    other !== null && installed.includes(other.agent)
      ? stepOf("plan", task, other)
      : sameVendorStep(task, config, working, installed)
  return usual && { ...usual, ...without }
}

/**
 * What runs when a review could not (D19): the Plan's other-vendor review falls back to the agent its
 * factory names for that, else to a fresh reviewer of the working agent's own vendor (D18); anything
 * else is tried once more as it was.
 */
export async function retryStep(
  ctx: Ctx,
  task: Task,
  failed: CrossReviewStep,
): Promise<CrossReviewStep> {
  if (failed.point === "plan" && failed.kind !== "sonnet") {
    const working = await workingAgentOf(ctx, task)
    const named = await planStandIn(ctx, task, failed.by)
    if (named !== null && named.agent !== working) return namedStep(task, named)
    const fallback = sameVendorStep(
      task,
      await readConfig(ctx),
      working,
      await installedAgents(ctx),
    )
    if (fallback !== null) return fallback
  }
  return failed
}

/** The review this point asks for, or null when it is off or no other agent can run it. */
export function crossReviewStep(
  ctx: Ctx,
  task: Task,
  point: CrossReviewPoint,
): Promise<GateStep | null>
export function crossReviewStep(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
): Promise<CrossReviewStep | null>
export async function crossReviewStep(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
): Promise<CrossReviewStep | null> {
  if (point === "plan") return planReviewStep(ctx, task)
  if (!(await taskFlow(ctx, task, () => changeIsRisky(ctx, task))).changeSecondOpinion) return null
  const pick = await selectedReviewer(ctx, await workingAgentOf(ctx, task), task)
  if (pick === null) return null
  if (!(await installedAgents(ctx)).includes(pick.agent)) return null
  return stepOf(point, task, pick)
}

/** What stood in the way of a review, in a few words: the facts `crossReviewStep` weighs. */
export async function whyNoReview(ctx: Ctx, task: Task, point: ReviewPoint): Promise<string> {
  try {
    const flow = await taskFlow(ctx, task)
    const agent = (await readSession(ctx, task))?.agent ?? "none"
    const installed = (await installedAgents(ctx)).join(", ") || "none"
    const asked = point === "plan" ? flow.planReview : flow.changeSecondOpinion
    return `the task's flow asks for it: ${String(asked)}; session agent: ${agent}; agents set up and on PATH: ${installed}`
  } catch (cause) {
    return `could not read why: ${cause instanceof Error ? cause.message : String(cause)}`
  }
}
