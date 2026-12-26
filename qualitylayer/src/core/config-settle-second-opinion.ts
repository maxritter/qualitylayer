// Second-opinion settings: who reads the Plan and the change, on which model and at what effort.

import { isNativeAgent } from "./agents/ids.ts"
import type { StepAgent } from "./agents/model-values.ts"
import { type Added, AGENTS, isRecord, offered } from "./config-rules.ts"
import {
  type Config,
  DEFAULTS_EFFORTS,
  reviewerOf,
  SECOND_OPINION_CHANGE,
  SECOND_OPINION_PLAN,
  type SecondOpinionChange,
  type SecondOpinionPlan,
} from "./config-values.ts"
import { plannerEfforts } from "./review/planners.ts"

type Reviewer = Config["secondOpinion"]["reviewers"][StepAgent]

/** The effort a reviewer reads at: the patch's, else the one held while the agent stays the same. */
function reviewerEffort(
  agent: StepAgent,
  base: Reviewer | undefined,
  patch: unknown,
): Pick<Reviewer, "effort"> {
  const asked = isRecord(patch) && "effort" in patch ? patch.effort : undefined
  const effort = asked ?? (base?.agent === agent ? base.effort : undefined)
  const level = DEFAULTS_EFFORTS.find((one) => one === effort)
  return level !== undefined && plannerEfforts(agent).includes(level) ? { effort: level } : {}
}

function settleReviewer(
  of: StepAgent,
  base: Config["secondOpinion"],
  next: Config,
  patch: unknown,
  added: Added,
): Reviewer {
  const held = reviewerOf(of, next.secondOpinion.reviewers?.[of])
  if (held.agent === "auto") return held
  const asked = isRecord(patch) && isRecord(patch.reviewers) ? patch.reviewers[of] : undefined
  return {
    agent: held.agent,
    model: offered(held.agent, held.model, added) ? held.model : "",
    ...reviewerEffort(held.agent, base.reviewers?.[of], asked),
  }
}

export function settleSecondOpinion(
  base: Config["secondOpinion"],
  next: Config,
  patch: unknown,
  addedModels: Config["addedModels"],
): Config["secondOpinion"] {
  const sec = next.secondOpinion
  return {
    ...sec,
    agent: sec.agent === "auto" || isNativeAgent(sec.agent) ? sec.agent : base.agent,
    plan: SECOND_OPINION_PLAN.includes(sec.plan as SecondOpinionPlan) ? sec.plan : base.plan,
    change: SECOND_OPINION_CHANGE.includes(sec.change as SecondOpinionChange)
      ? sec.change
      : base.change,
    reviewers: Object.fromEntries(
      AGENTS.map((agent) => [agent, settleReviewer(agent, base, next, patch, addedModels)]),
    ) as Config["secondOpinion"]["reviewers"],
  }
}
