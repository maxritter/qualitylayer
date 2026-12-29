// Who works in a round: each stage's agent, able to stay within its limits here and with enough of its
// plan left.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { agentLimits, limitSources, tightestLeft } from "../limits/index.ts"
import { HeldBack } from "./automation-dispatch.ts"
import { isRoundAgent, type RoundAgent, type RoundParts } from "./round-parts.ts"

/** The agents of the stages, each able to stay within its limits here; else why no round starts. */
export async function staffOf(
  ctx: Ctx,
  run: ResolvedFactoryRun,
  parts: RoundParts,
): Promise<Set<RoundAgent>> {
  const staff = new Set<RoundAgent>()
  for (const stage of Object.values(run.pinnedSpec.blueprint.stages)) {
    if (stage.surface === "checks") continue
    const binding = run.bindings[stage.worker]
    const agent = binding?.resolvedAgent ?? null
    if (agent === null)
      throw new Error(`${stage.displayName}: ${binding?.reason ?? "no agent is set up for it."}`)
    if (!isRoundAgent(agent))
      throw new Error(
        `${stage.displayName}: ${AGENT_NAMES[agent]} cannot be held to a round's limits. Choose Claude Code, Codex or Antigravity for this factory.`,
      )
    staff.add(agent)
  }
  for (const agent of staff) {
    const held = await parts.holds(ctx, agent)
    if (!held.ok) throw new Error(`${AGENT_NAMES[agent]}: ${held.why}`)
  }
  return staff
}

/** A plan below the reserve the factory keeps holds the round back; one that cannot be read does not. */
export async function keepReserve(
  ctx: Ctx,
  staff: ReadonlySet<RoundAgent>,
  min = 0,
): Promise<void> {
  if (min <= 0) return
  for (const agent of staff) {
    const left = tightestLeft((await agentLimits(ctx, agent, limitSources(), true)).windows)
    if (left !== null && left < min)
      throw new HeldBack(
        `${AGENT_NAMES[agent]} has ${Math.round(left)}% of its plan left; this factory keeps ${min}%.`,
      )
  }
}
