// The memory tools of a hook-file agent (Cursor, Grok, Antigravity, Copilot) in its own MCP settings.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { type HookFileAgent, hookFile } from "./agent-hooks.ts"
import { currentValue, holdsOurs, type Key, type Plan, readText } from "./agent-settings-core.ts"
import { MEMORY_MCP_NAME } from "./memory-mcp.ts"
import { tomlGet } from "./settings-document.ts"
import { agentEntry } from "./where.ts"

export async function memoryPlans(ctx: Ctx, agent: HookFileAgent, root: string): Promise<Plan[]> {
  const spec = hookFile(agent).mcp
  if (spec === null) return []
  const file = join(root, ...spec.file)
  const binary = agentEntry(ctx)
  const label = `${AGENT_NAMES[agent]} memory tools`
  const why =
    "The lessons QualityLayer keeps for a project can be searched and saved from a session."
  const keptMessage = `${label}: ${MEMORY_MCP_NAME} in ${file} runs something else; left as it is.`
  if (spec.format === "json") {
    const path = ["mcpServers", MEMORY_MCP_NAME]
    const value = { ...spec.extra, command: binary, args: ["memory", "mcp"] }
    const key: Key = { format: "json", path, value, match: "command" }
    const now = await currentValue(ctx, file, key)
    return [
      {
        id: `${agent}:memory-mcp`,
        agent,
        label,
        why,
        file,
        change: `${path.join(".")} runs ${binary} memory mcp`,
        state: now === undefined ? "available" : holdsOurs(now, key) ? "applied" : "kept",
        key,
        keptMessage,
      },
    ]
  }
  const table = `mcp_servers.${MEMORY_MCP_NAME}`
  const text = (await readText(ctx, file)) ?? ""
  return [
    ["args", '["memory", "mcp"]'],
    ["command", JSON.stringify(binary)],
  ].map(([name, value]) => {
    const set = tomlGet(text, table, name as string)
    return {
      id: `${agent}:memory-mcp-${name}`,
      agent,
      label,
      why,
      file,
      change: `[${table}] ${name} = ${value}`,
      state: set === null ? "available" : set === value ? "applied" : "kept",
      key: { format: "toml", table, key: name as string, value: value as string },
      keptMessage,
    }
  })
}
