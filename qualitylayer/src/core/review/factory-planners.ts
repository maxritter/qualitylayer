// Who a task's factory names to read its Plan: the second opinions of the Plan's stage that say so
// themselves (`points: { plan: always }`). They read it as the extra planners a person names for one
// task do (planners.ts), so with two of them each answers the other's findings once.

import type { Ctx } from "../../ctx.ts"
import type {
  FactoryReviewDef,
  LocalRoleBinding,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { isNativeAgent, type NativeAgent, validModelId } from "../agents/ids.ts"
import { AGENT_OWN } from "../agents/model-values.ts"
import { type Config, readConfig, SESSION_MODEL } from "../config.ts"
import { resolveFallbackBinding } from "../factory/worker-binding.ts"
import { modeOf } from "../factory-runtime/stage-reviews.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import type { Task } from "../task/store.ts"
import { type ExtraPlanner, plannerEfforts, plannersSet, readPlanners } from "./planners.ts"
import { installedAgents, signedOutAgents } from "./vendors.ts"

/** The model the worker is bound to, or the agent's second-opinion model where that names none. */
export function boundModel(config: Config, by: NativeAgent, bound: string): string {
  const named = bound !== AGENT_OWN && bound !== SESSION_MODEL && validModelId(by, bound)
  return named ? bound : config.secondOpinion.models[by]
}

/** Who the factory lets take a review in place of the agents that could not run it; null for nobody. */
export async function standIn(
  ctx: Ctx,
  run: ResolvedFactoryRun,
  review: FactoryReviewDef,
  unable: Iterable<NativeAgent>,
): Promise<LocalRoleBinding | null> {
  const worker = run.pinnedSpec.workers[review.worker ?? ""]
  const binding = run.bindings[review.worker ?? ""]
  if (!worker?.fallback || !binding) return null
  const out = new Set([...unable, ...(await signedOutAgents(ctx))])
  return resolveFallbackBinding({
    config: await readConfig(ctx),
    available: new Set((await installedAgents(ctx)).filter((agent) => !out.has(agent))),
    worker,
    builderFamily: run.bindings[run.pinnedSpec.blueprint.foreman]?.modelFamily ?? null,
    needsDifferentFamily: review.familyConstraint === "different-family",
    ceiling: binding.permissionCeiling,
    requiresPerRunBypassConfirm: binding.requiresPerRunBypassConfirm,
  })
}

/** The reviews that name the Plan, with the run they are pinned in; null for a factory without one. */
export async function planReviewsNamed(
  ctx: Ctx,
  task: Task,
): Promise<{ run: ResolvedFactoryRun; reviews: FactoryReviewDef[] } | null> {
  const run = await pinnedRunOf(ctx, task)
  if (run === null) return null
  const { blueprint, reviews } = run.pinnedSpec
  const stage = Object.values(blueprint.stages).find(({ surface }) => surface === "plan")
  const named = (stage?.parallel ?? [])
    .flatMap((id) => reviews[id] ?? [])
    .filter(
      (review) =>
        review.kind === "second-opinion" &&
        (review.points?.plan ?? "off") !== "off" &&
        modeOf(run, review) !== "off",
    )
  return named.length > 0 ? { run, reviews: named } : null
}

/** One reader as its worker is staffed: the model named there, and the effort where the agent takes one. */
export function readerOf(
  config: Config,
  agent: NativeAgent,
  { resolvedModel, resolvedEffort }: LocalRoleBinding,
): ExtraPlanner {
  const effort = String(resolvedEffort)
  return {
    agent,
    model: boundModel(config, agent, resolvedModel),
    ...(plannerEfforts(agent).includes(effort) ? { effort } : {}),
  }
}

/** Who the factory lets read the Plan in place of a reader it names that could not. */
export async function planStandIn(
  ctx: Ctx,
  task: Task,
  unable: NativeAgent,
): Promise<ExtraPlanner | null> {
  const named = (await plannersSet(ctx, task)) ? null : await planReviewsNamed(ctx, task)
  const review = named?.reviews.find(
    ({ worker }) => named.run.bindings[worker ?? ""]?.resolvedAgent === unable,
  )
  if (!named || !review) return null
  const binding = await standIn(ctx, named.run, review, [unable])
  return binding?.resolvedAgent
    ? readerOf(await readConfig(ctx), binding.resolvedAgent, binding)
    : null
}

/** `insteadOf`: the agent the factory names, whose place this one took when the task started. */
export type PlanReader = ExtraPlanner & { insteadOf?: NativeAgent }

/** Everyone who reads this Plan by name: the person's own choice for the task, else its factory's. */
export async function planReaders(
  ctx: Ctx,
  task: Task,
  risky: () => Promise<boolean>,
): Promise<PlanReader[]> {
  if (await plannersSet(ctx, task)) return readPlanners(ctx, task)
  const named = await planReviewsNamed(ctx, task)
  if (named === null) return []
  const config = await readConfig(ctx)
  const readers = new Map<NativeAgent, PlanReader>()
  for (const { points, worker } of named.reviews) {
    const binding = named.run.bindings[worker ?? ""]
    // The one the factory names, also where it is not set up here: the Plan then says so.
    const agent = binding?.standsInFor ?? binding?.resolvedAgent ?? binding?.pin?.agent
    if (!binding || !isNativeAgent(agent) || readers.has(agent)) continue
    if (points?.plan !== "always" && !(await risky())) continue
    const pinned = binding.pin?.agent
    const took = binding.status === "fallback-applied" && pinned !== undefined && pinned !== agent
    readers.set(agent, {
      ...readerOf(config, agent, binding),
      ...(took ? { insteadOf: pinned } : {}),
    })
  }
  return [...readers.values()]
}
