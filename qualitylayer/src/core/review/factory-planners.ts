// Who a task's factory names to read its Plan: the second opinions of the Plan's stage that say so
// themselves (`points: { plan: always }`). They read it as the extra planners a person names for one
// task do (planners.ts), so with two of them each answers the other's findings once.

import type { Ctx } from "../../ctx.ts"
import type { FactoryReviewDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { isNativeAgent, type NativeAgent, validModelId } from "../agents/ids.ts"
import { AGENT_OWN } from "../agents/model-values.ts"
import { type Config, readConfig, SESSION_MODEL } from "../config.ts"
import { modeOf } from "../factory-runtime/stage-reviews.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import type { Task } from "../task/store.ts"
import { type ExtraPlanner, plannerEfforts, plannersSet, readPlanners } from "./planners.ts"

/** The model the worker is bound to, or the agent's second-opinion model where that names none. */
export function boundModel(config: Config, by: NativeAgent, bound: string): string {
  const named = bound !== AGENT_OWN && bound !== SESSION_MODEL && validModelId(by, bound)
  return named ? bound : config.secondOpinion.models[by]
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

/** Everyone who reads this Plan by name: the person's own choice for the task, else its factory's. */
export async function planReaders(
  ctx: Ctx,
  task: Task,
  risky: () => Promise<boolean>,
): Promise<ExtraPlanner[]> {
  if (await plannersSet(ctx, task)) return readPlanners(ctx, task)
  const named = await planReviewsNamed(ctx, task)
  if (named === null) return []
  const config = await readConfig(ctx)
  const readers = new Map<NativeAgent, ExtraPlanner>()
  for (const { points, worker } of named.reviews) {
    const binding = named.run.bindings[worker ?? ""]
    // The one the factory names, also where it is not set up here: the Plan then says so.
    const agent = binding?.standsInFor ?? binding?.resolvedAgent ?? binding?.pin?.agent
    if (!binding || !isNativeAgent(agent) || readers.has(agent)) continue
    if (points?.plan !== "always" && !(await risky())) continue
    const effort = String(binding.resolvedEffort)
    readers.set(agent, {
      agent,
      model: boundModel(config, agent, binding.resolvedModel),
      ...(plannerEfforts(agent).includes(effort) ? { effort } : {}),
    })
  }
  return [...readers.values()]
}
