import type { Config, DefaultsAgent } from "../config-values.ts"

/** Resolve a new standalone request only. An explicit but missing provider stays visible. */
export function artifactDefault(
  config: Config | null | undefined,
  available: DefaultsAgent,
  installed?: readonly string[],
): DefaultsAgent {
  if (!config) return available
  if (config.artifactAgent && config.artifactAgent !== "planner") return config.artifactAgent
  const planned = config.planning.defaults.agent
  return planned === "other" || (installed && !installed.includes(planned)) ? available : planned
}
