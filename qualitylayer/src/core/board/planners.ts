import type { Ctx } from "../../ctx.ts"
import { agentBinary, installedBinary, runnableFile } from "../agents/binary.ts"
import { readAgentHealth } from "../agents/health.ts"
import type { AgentHealth } from "../agents/health-types.ts"
import { AGENT_DISPLAY_ORDER, type NativeAgent } from "../agents/ids.ts"
import { readConfig } from "../config.ts"
import type { AgentGap } from "./types.ts"

export type Planners = {
  /** The agents that can plan here, the one a new card gets first. */
  agents: NativeAgent[]
  /** What the others lack; a signed-out agent is in both lists, since its sign-in can still follow. */
  agentGaps: Partial<Record<NativeAgent, AgentGap>>
}

/**
 * Whether the agent can start here, as Home and Setup see it. Their last check answers for a command
 * outside PATH, since a Board is read often and the full search starts a login shell.
 */
async function isInstalled(ctx: Ctx, health: AgentHealth | undefined, agent: NativeAgent) {
  if (await agentBinary(ctx, agent)) return true
  if (!health || health.status === "not-checked") return !!(await installedBinary(ctx, agent))
  const configured = (await readConfig(ctx)).agents[agent].command
  return configured === "" && !!health.path && runnableFile(health.path)
}

/** The agents of this computer for the Board, and what the others lack. */
export async function readPlanners(ctx: Ctx): Promise<Planners> {
  const [config, health] = await Promise.all([readConfig(ctx), readAgentHealth(ctx)])
  const gapOf = async (agent: NativeAgent): Promise<AgentGap | undefined> => {
    if (!config.agents[agent].enabled) return "turned-off"
    const row = health.find((one) => one.agent === agent)
    if (!(await isInstalled(ctx, row, agent))) return "not-installed"
    return row?.accountCheck?.state === "signed-out" ? "signed-out" : undefined
  }
  const read = await Promise.all(
    AGENT_DISPLAY_ORDER.map(async (agent) => ({ agent, gap: await gapOf(agent) })),
  )
  // Signed-out agents come last, and the person's planning agent leads each group.
  const place = ({ agent, gap }: (typeof read)[number]) =>
    (gap ? 2 : 0) + (agent === config.planning.defaults.agent ? 0 : 1)
  return {
    agents: read
      .filter(({ gap }) => !gap || gap === "signed-out")
      .sort((a, b) => place(a) - place(b))
      .map(({ agent }) => agent),
    agentGaps: Object.fromEntries(
      read.flatMap(({ agent, gap }) => (gap ? [[agent, gap] as const] : [])),
    ),
  }
}

export const installedPlanners = async (ctx: Ctx) => (await readPlanners(ctx)).agents

/** The first agent that can plan here; without one, the default the person chose. */
export async function newCardAgent(ctx: Ctx) {
  const [first] = await installedPlanners(ctx)
  return first ?? (await readConfig(ctx)).planning.defaults.agent
}
