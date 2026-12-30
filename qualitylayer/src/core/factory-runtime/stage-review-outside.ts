// A stage's review by another agent than the one at work, when the review's worker is staffed with one
// on this computer. It runs as Standard's second opinion does (review/cross-runs.ts): detached,
// headless and read-only. stage-review-worker.ts turns its answer into the review's record.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryReviewAssignment,
  FactoryReviewDef,
  FactoryRoleId,
  FactoryWorkerDef,
  LocalRoleBinding,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { AGENT_NAMES, type NativeAgent } from "../agents/ids.ts"
import { modelMaker } from "../agents/model-maker.ts"
import { type Config, readConfig } from "../config.ts"
import { GATE_WAIT, waitWords } from "../gate/outside-wait.ts"
import { type ReviewRun, readRun, startReview } from "../review/cross-runs.ts"
import { type StageReviewPoint, workingAgentOf } from "../review/cross-step.ts"
import { readerOf, standIn } from "../review/factory-planners.ts"
import { buildingModel, installedAgents, signedOutAgents } from "../review/vendors.ts"
import type { Task } from "../task/store.ts"
import { ownStageRunning } from "./stage-hold.ts"
import { type ReviewStanding, reviewLabel } from "./stage-reviews.ts"
import { pinnedRunOf } from "./stage-text.ts"

/** `why`: what kept the agent it reads in place of from reading. */
export type OutsideReviewer = { by: NativeAgent; model: string; effort?: string; why?: string }

const pointOf = (assignment: FactoryReviewAssignment): StageReviewPoint => `stage-${assignment.id}`

export const outsideFile = (task: Pick<Task, "runtimeDir">, point: StageReviewPoint): string =>
  join(task.runtimeDir, `${point}.md`)

async function whyNotHere(ctx: Ctx, by: NativeAgent): Promise<string | null> {
  if (!(await installedAgents(ctx)).includes(by)) return "is not set up here"
  return (await signedOutAgents(ctx)).includes(by) ? "is signed out" : null
}

/** Why the model does not meet a review that insists on another family; an unknown maker never does. */
async function whySameFamily(
  ctx: Ctx,
  task: Task,
  review: FactoryReviewDef,
  working: string,
  model: string,
): Promise<string | null> {
  if (review.familyConstraint !== "different-family") return null
  const maker = modelMaker(model)
  return maker === null || maker === modelMaker(await buildingModel(ctx, working, task))
    ? `on ${model} is not known to be another model family`
    : null
}

/**
 * Whether anyone chose this agent: the factory by name, or the person for the worker or its role. One
 * that only happens to be installed never gets the change by itself.
 */
function chosenBy(
  { source, role, resolvedAgent }: LocalRoleBinding,
  { fallback = [] }: Partial<FactoryWorkerDef>,
  config: Config,
): boolean {
  const hasRole = (id: FactoryRoleId | undefined) =>
    id !== undefined && config.factoryRoles?.[id]?.agent === resolvedAgent
  if (source === "fallback")
    return fallback.some((each) =>
      "uses" in each ? hasRole(each.uses) : each.agent === resolvedAgent,
    )
  return source === "pin" || source === "local-override" || hasRole(role)
}

type Taken = OutsideReviewer | { why: string; off?: true } | null

/** Whether the agent this binding names can run the review now. */
async function takenBy(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  review: FactoryReviewDef,
  binding: LocalRoleBinding,
): Promise<Taken> {
  const by = binding.resolvedAgent
  const working = await workingAgentOf(ctx, task)
  const builder = run.bindings[run.pinnedSpec.blueprint.foreman]?.resolvedAgent
  if (!by || by === (working === "unknown" ? builder : working)) return null
  const config = await readConfig(ctx)
  const chosen = chosenBy(binding, run.pinnedSpec.workers[binding.workerId] ?? {}, config)
  if (!chosen && review.familyConstraint !== "different-family") return null
  if (!chosen && !config.secondOpinion.enabled)
    return { why: "second opinions are off in Settings", off: true }
  const { agent: _agent, ...on } = readerOf(config, by, binding)
  const why =
    (await whyNotHere(ctx, by)) ?? (await whySameFamily(ctx, task, review, working, on.model))
  return why === null ? { by, ...on } : { why: `${AGENT_NAMES[by]} ${why}` }
}

/**
 * The other agent this review runs on, or why none can run it now: the one its worker names, then the
 * worker's own fallbacks in their order. `failed` tried it on this code and gave no verdict. Null when
 * the worker is the agent at work, one nobody chose, or none.
 */
async function outsideReviewer(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  review: FactoryReviewDef,
  failed?: { agents: readonly NativeAgent[]; why: string },
): Promise<OutsideReviewer | { why: string } | null> {
  const unable = new Set(failed?.agents)
  let why = failed?.why
  let binding = failed ? await standIn(ctx, run, review, unable) : run.bindings[review.worker ?? ""]
  while (binding?.resolvedAgent) {
    const taken = await takenBy(ctx, task, run, review, binding)
    if (taken === null) break
    if ("by" in taken) return { ...taken, ...(why ? { why } : {}) }
    why ??= taken.why
    if (taken.off) break
    unable.add(binding.resolvedAgent)
    binding = await standIn(ctx, run, review, unable)
  }
  return why ? { why } : null
}

/** Start the reviewer in the background; its brief is in the assignment's file. */
export const startOutside = (
  ctx: Ctx,
  task: Task,
  assignment: FactoryReviewAssignment,
  reviewer: OutsideReviewer,
): Promise<ReviewRun> => {
  const point = pointOf(assignment)
  const name = AGENT_NAMES[reviewer.by]
  return startReview(ctx, task, { ...reviewer, point, name, file: outsideFile(task, point) })
}

/** Where the other agent's review stands; null for a review the agent's own helper has. */
export const outsideRun = async (
  ctx: Ctx,
  task: Task,
  assignment: FactoryReviewAssignment | undefined,
): Promise<ReviewRun | null> =>
  assignment?.by === undefined ? null : readRun(ctx, task, pointOf(assignment))

/** Why a review by another agent has no verdict, once it ended. */
export const whyEnded = ({ state, name, reason }: ReviewRun): string =>
  state === "timed_out" ? `${name} ran out of time` : (reason ?? `${name} recorded no verdict`)

/**
 * The other agent that reads next: after one that gave no verdict on this code, the next the worker
 * names. One that ran out of time did run, so nobody stands in for it.
 */
export async function nextOutside(
  ctx: Ctx,
  task: Task,
  { run, attempt }: { run: ResolvedFactoryRun; attempt: StageAttemptRecord },
  { review, assignment }: Pick<ReviewStanding, "review" | "assignment">,
  ended: ReviewRun | null,
): Promise<OutsideReviewer | { why: string } | null> {
  // What a factory adds to Verify is read by helpers only.
  if (attempt.surface === "verify") return null
  if (ended === null) return outsideReviewer(ctx, task, run, review)
  const why = whyEnded(ended)
  if (ended.state === "timed_out") return { why }
  const agents = (attempt.reviewAssignments ?? []).flatMap(({ by, reviewId, candidateDigest }) =>
    by && reviewId === review.id && candidateDigest === assignment?.candidateDigest ? [by] : [],
  )
  return outsideReviewer(ctx, task, run, review, { agents, why })
}

/** What holds a review another agent runs, and the way on; null for a review of a helper. */
export async function outsideOpen(ctx: Ctx, task: Task, each: ReviewStanding) {
  const run = await outsideRun(ctx, task, each.assignment)
  if (run === null) return null
  const label = reviewLabel(each.review)
  return run.state === "running"
    ? { what: `${label}: ${run.name} is reading the change`, move: outsideWait(ctx) }
    : { what: `${label}: ${whyEnded(run)}`, move: "qualitylayer done" }
}

/** How the agent waits for the other agent's review, as the end of a sentence. */
export const outsideWait = (ctx: Ctx): string =>
  waitWords(ctx, `${GATE_WAIT} --json`, "the review is in")

/**
 * `gate wait` in a stage another agent reviews: `waiting` until every such review ended, then the
 * reply that says so. Null when no other agent reviews the stage at work.
 */
export async function outsideReviews(
  ctx: Ctx,
  task: Task,
): Promise<{ waiting: string } | (Record<string, string> & { waiting?: never }) | null> {
  const own = ownStageRunning(await pinnedRunOf(ctx, task))
  const given = own?.attempt.reviewAssignments?.filter((each) => each.by !== undefined) ?? []
  if (!own || given.length === 0) return null
  const runs = await Promise.all(given.map((each) => outsideRun(ctx, task, each)))
  return runs.some((run) => run?.state === "running")
    ? { waiting: own.stage.id }
    : { decision: "review-ready", target: own.stage.id, then_do: "qualitylayer done" }
}
