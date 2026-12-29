// Plan approval stops planning. The person can request the build in the same external
// conversation or start a fresh session. Approval alone never starts either one.

import agentsJson from "../agents/agents.json" with { type: "json" }
import type { AgentId } from "../agents/detect.ts"
import { launchAgent, stagePrompt } from "../run/launch-spec.ts"
import type { Task } from "../task/store.ts"

type AgentEntry = {
  name: string
  goal: string | null
  invoke: string
  /** Models a helper may run on, id → name, the first the default. */
  helperModels?: Record<string, string>
  /** The model to start Implement on; absent for an agent the table does not know. */
  build?: BuildAdvice
}

/** The model advice for the Implement session. */
export type BuildAdvice = {
  /** The models the build session and its subagents do well on, the recommended one for a full task first. */
  models: { id: string; name: string; why: string }[]
  /** The default model of the build session of a full task. */
  orchestrator: { id: string; name: string; why: string }
  /** The id of the model recommended for a small change; absent: the same as the full task's. */
  small?: string
  /** The models offered for the build session, the default first. */
  orchestrators: { id: string; name: string }[]
}

const agents = agentsJson as unknown as Record<string, AgentEntry>

export function agentEntry(agent: AgentId | string): AgentEntry {
  return agents[agent] ?? (agents.unknown as AgentEntry)
}

/**
 * What starts the build of a task in this agent: what the person types in a fresh session, and one line
 * with the model recommended for it.
 */
export function implementPrompt(
  task: Pick<Task, "slug"> & Partial<Pick<Task, "answers">>,
  agent: AgentId | string,
): { prompt: string; advice: string } {
  // An agent the table does not know has no skill command: it reaches the build through the CLI.
  const prompt = stagePrompt(launchAgent(agent), task.slug, "implement", task.answers)
  const model = agentEntry(agent).build?.orchestrator.name
  const advice =
    model === undefined
      ? "Start a fresh session in your agent."
      : `Start a fresh session, ${model} recommended.`
  return { prompt, advice }
}
