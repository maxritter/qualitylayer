// What the Board says about an agent that cannot plan yet, in Setup's words (MachineAgentRow.tsx).

import { agentName } from "../../core/board/search.ts"
import type { AgentGap, BoardState } from "../../core/board/types.ts"

const GAP_WORDS: Record<AgentGap, string> = {
  "not-installed": "Not installed",
  "turned-off": "Turned off",
  "signed-out": "Not signed in",
}

type Agents = Pick<BoardState, "agents" | "agentGaps">

/** What an agent lacks on this computer; nothing while the Board has not read its agents. */
export function agentGap({ agents, agentGaps }: Agents, agent: string): AgentGap | undefined {
  if (!agents) return undefined
  return agentGaps?.[agent] ?? (agents.includes(agent) ? undefined : "not-installed")
}

export const gapWords = (gap: AgentGap) => GAP_WORDS[gap]

/** "Codex is not signed in", for the one line that names the agent. */
export const gapSentence = (agent: string, gap: AgentGap) =>
  `${agentName(agent)} is ${GAP_WORDS[gap].toLowerCase()}`

/** Why no agent can plan here yet, and Setup's move that fixes it; undefined once one can. */
export function agentSetupNeed(board: Agents): { text: string; action: string } | undefined {
  const { agents } = board
  if (!agents) return undefined
  const [first] = agents
  if (first === undefined) return { text: "No agent is installed", action: "Set up an agent" }
  // Agents that can plan come first, so a signed-out first agent means every one is.
  if (agentGap(board, first) !== "signed-out") return undefined
  return { text: gapSentence(first, "signed-out"), action: `Sign in to ${agentName(first)}` }
}
