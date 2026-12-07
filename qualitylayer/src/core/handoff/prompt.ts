// Plan approval stops planning. The person can request the build in the same external
// conversation or start a fresh session. Approval alone never starts either one.

import agentsJson from "../agents/agents.json" with { type: "json" }
import type { AgentId } from "../agents/detect.ts"
import { AGENT_CAPABILITIES, launchAgent, stagePrompt } from "../run/launch-spec.ts"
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

export type ImplementPrompt = {
  /** What the user types in a fresh session: `/ql implement <task>`, `$ql implement <task>`. */
  prompt: string
  /** One line: start a fresh session, and the model recommended for it. */
  advice: string
  /** What the scaling rules applied, in one line. */
  flowLine: string
  /** The chat's message at the stop: approved, the flow line, the prompt and the advice. */
  message: string
}

/**
 * The prompt that starts Implement for a task in this agent, and the advice that goes with it.
 * `planned`: the size is the Plan's estimate, before the build session writes the task cards.
 */
export function implementPrompt(
  task: Pick<Task, "slug"> & Partial<Pick<Task, "answers">>,
  agent: AgentId | string,
  flowLine: string,
  size: { slices: number; tasks: number; planned?: boolean },
): ImplementPrompt {
  const entry = agentEntry(agent)
  // An agent the table does not know has no skill command: it reaches the build through the CLI.
  const prompt = stagePrompt(launchAgent(agent), task.slug, "implement", task.answers)
  const model = entry.build?.orchestrator.name
  const advice =
    model !== undefined
      ? `Start a fresh session, ${model} recommended.`
      : "Start a fresh session in your agent."
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
  const sized =
    size.planned === true
      ? size.slices > 0
        ? ` · about ${plural(size.slices, "slice")}${size.tasks > 0 ? `, ${plural(size.tasks, "task")}` : ""}`
        : ""
      : ` · ${plural(size.slices, "slice")}, ${plural(size.tasks, "task")}`
  // The three ways to build, the same order and words on every surface (the App's approve menu, the
  // Start the build card, the terminal picker): the clean start first, then keeping the
  // conversation, then another session. The build sentence last, byte for byte.
  const elsewhere = model !== undefined ? ` (${model} recommended)` : ""
  const goal = (AGENT_CAPABILITIES as Record<string, { goal: boolean } | undefined>)[agent]?.goal
  const message = [
    `Plan approved · ${task.slug}${sized}.`,
    "Build here now: this session starts implementing immediately from the approved Plan.",
    "Another session or agent: paste the prompt into a fresh session.",
    `Another session or agent${elsewhere}: paste`,
    prompt,
    ...(goal === true ? ["Goal mode is an option in your agent; not needed."] : []),
  ].join("\n")
  return { prompt, advice, flowLine, message }
}
