// `task set planners=<agent:model[:effort],…>|none`: who reads one task's Plan.

import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { withdrawSecondOpinion } from "../../core/done/second-opinion.ts"
import { workingAgentOf } from "../../core/review/cross-step.ts"
import { planReaders } from "../../core/review/factory-planners.ts"
import {
  parsePlanners,
  plannerSpec,
  validatePlanners,
  writePlanners,
} from "../../core/review/planners.ts"
import { installedAgents } from "../../core/review/vendors.ts"
import { mayLoosen, typedAs } from "../../core/run/asked-to-loosen.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

const KEY = "planners="
export const namesPlanners = (pair: string): boolean => pair.startsWith(KEY)

/**
 * `planners=…` on a task that is still planned: who reads its Plan from now on, in place of whom its
 * factory names. A review that ran or runs for others is taken back, so the next `gate open plan`
 * starts theirs.
 */
async function setPlanners(
  ctx: Ctx,
  task: Task,
  value: string,
  asked: string | undefined,
): Promise<Result<string>> {
  if (task.stage !== "plan")
    return err({ code: "bad_args", message: "Nobody reads the Plan any more: it is approved" })
  const named = value === "none" ? [] : parsePlanners(value)
  const planners =
    typeof named === "string" ? named : validatePlanners(named, await workingAgentOf(ctx, task))
  if (typeof planners === "string") return err({ code: "bad_args", message: planners })
  const installed = await installedAgents(ctx)
  const missing = planners.find(({ agent }) => !installed.includes(agent))
  if (missing)
    return err({
      code: "bad_args",
      message: `${AGENT_NAMES[missing.agent]} is not set up on this computer, so it cannot read the Plan`,
    })
  // Another reader in the place of one is the agent's to choose; fewer eyes on the Plan are the person's.
  const now = (await planReaders(ctx, task, async () => true)).filter(({ agent }) =>
    installed.includes(agent),
  )
  const gone = now.filter(({ agent }) => !planners.some((next) => next.agent === agent))
  const agreed = await mayLoosen(
    ctx,
    planners.length < now.length
      ? gone.map(({ agent }) => `${AGENT_NAMES[agent]}'s reading of the Plan`)
      : [],
    { asked, command: typedAs(["task", "set", `${KEY}${value}`]), acts: { task } },
  )
  if (!agreed.ok) return agreed
  await writePlanners(ctx, task, planners)
  await withdrawSecondOpinion(ctx, task, "plan")
  return ok(
    planners.length === 0
      ? "Nobody is named to read the Plan any more; Settings decide."
      : `${planners.map(plannerSpec).join(", ")} read${planners.length === 1 ? "s" : ""} the Plan at the next \`qualitylayer gate open plan\`.`,
  )
}

export async function plannersCmd(
  ctx: Ctx,
  task: Task,
  pairs: readonly string[],
  asked: string | undefined,
): Promise<Result<unknown>> {
  if (pairs.length > 1)
    return err({ code: "bad_args", message: "set planners=… on its own, then the rest" })
  const set = await setPlanners(ctx, task, (pairs[0] ?? "").slice(KEY.length), asked)
  return set.ok ? ok({ task: task.slug, note: set.data }) : set
}
