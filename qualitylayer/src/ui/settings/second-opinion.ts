// Who gives each agent's second opinion, for Settings › Models and Settings › Workflow › Reviews: the
// agent and model the person named for it (secondOpinion.reviewers), else the pure automatic pick
// QualityLayer itself uses (`pickReviewer`): the first agent here from another model family, on its
// own second-opinion model. The review (`selectedReviewer`) reads the same setting the same way.

import type { NativeAgent } from "../../core/agents/ids.ts"
import { buildingOn } from "../../core/agents/model-values.ts"
import { pickReviewer } from "../../core/agents/reviewer-pick.ts"
import { modelSummary } from "../antigravity-variants.ts"
import type { Config } from "../api.ts"

type Held = Pick<Config, "implement" | "secondOpinion">

export type SecondOpinionOf = {
  /** The agent that reads `of`'s work. */
  agent: NativeAgent
  /** The model id it reads on. */
  model: string
  /** The model as a person names it. */
  label: string
  /** The automatic pick for `of`: what Reset to recommended gives back. */
  auto: NativeAgent | null
  /** The person named this agent or a model other than its own second-opinion model. */
  changed: boolean
}

/** The automatic reviewer of `of`'s work among the agents here: another model family first. */
export function automaticReviewer(
  config: Held,
  of: NativeAgent,
  available: readonly NativeAgent[],
): NativeAgent | null {
  return (
    pickReviewer(of, "auto", available, {
      model: buildingOn(of, config.implement.defaults[of].orchestrator),
      models: config.secondOpinion.models,
    })?.agent ?? null
  )
}

/**
 * Who reads `of`'s risky Plans and changes, on which model; null when no other agent is here. A
 * named agent that is not on this computer is passed over for the automatic pick, as the review does.
 */
export function secondOpinionOf(
  config: Held,
  of: NativeAgent,
  available: readonly NativeAgent[],
): SecondOpinionOf | null {
  const auto = automaticReviewer(config, of, available)
  const held = config.secondOpinion.reviewers[of]
  const named =
    held !== undefined &&
    held.agent !== "auto" &&
    held.agent !== of &&
    available.includes(held.agent)
      ? held.agent
      : null
  const agent = named ?? auto
  if (agent === null) return null
  const own = config.secondOpinion.models[agent]
  const model = (named !== null && held?.model) || own
  return {
    agent,
    model,
    label: modelSummary(agent, model),
    auto,
    changed: named !== null && (named !== auto || model !== own),
  }
}

/** Agents that share one value, in the order of `here`: one chip each on the Reviews page. */
export function groupBy<T>(
  here: readonly NativeAgent[],
  read: (agent: NativeAgent) => T | null,
  keyOf: (value: T) => string,
): { value: T; of: NativeAgent[] }[] {
  const groups = new Map<string, { value: T; of: NativeAgent[] }>()
  for (const agent of here) {
    const value = read(agent)
    if (value === null) continue
    const key = keyOf(value)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { value, of: [agent] })
    else group.of.push(agent)
  }
  return [...groups.values()]
}
