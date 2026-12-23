import agents from "../../src/core/agents/agents.json" with { type: "json" }
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { readIds } from "../../src/core/agents/model-list-readers.ts"

/** The ids in one output of an agent, read in the format its `modelList` names. */
export function parseModelList(agent: NativeAgent, output: string): string[] {
  const list = (agents as unknown as Record<string, { capabilities: { modelList?: unknown } }>)[
    agent
  ]?.capabilities.modelList as { format?: string } | null | undefined
  return readIds(list?.format ?? "lines", agent, output)
}
