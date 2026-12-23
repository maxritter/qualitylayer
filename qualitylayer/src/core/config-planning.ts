import { isNativeAgent, type NativeAgent } from "./agents/ids.ts"
import type { Config, PlanningLaunch } from "./config-values.ts"
import { permissionFor, resolvePermission } from "./run/launch-spec.ts"

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

type PermissionSettings = {
  perm: Config["perm"]
  agents: Partial<Record<NativeAgent, Pick<Config["agents"][NativeAgent], "permMode">>>
}

/** What a start of `agent` gets from these settings: its own default mode, else the general choice. */
export function configuredPermission(config: PermissionSettings, agent: NativeAgent) {
  const mode = config.agents[agent]?.permMode
  if (mode && mode !== "own") return resolvePermission(agent, undefined, mode)
  return resolvePermission(agent, mode === "own" ? "own" : permissionFor(agent, config.perm))
}

/** Explicit Settings edits replace their fields in future planning defaults, never a task's evidence. */
export function planningAfterSettings(
  config: Config,
  patch: unknown,
  at: number,
): PlanningLaunch | null {
  const last = config.planning.lastStart
  if (!last || !isNativeAgent(last.agent)) return last ?? null
  const asked = record(patch)
  const defaults = record(record(asked.planning).defaults)
  if (defaults.agent !== undefined && defaults.agent !== last.agent) return null
  const profile = record(defaults[last.agent])
  const agent = record(record(asked.agents)[last.agent])
  const fields: Partial<PlanningLaunch> = {}
  if (Object.hasOwn(profile, "model")) fields.model = config.planning.defaults[last.agent].model
  if (Object.hasOwn(profile, "effort")) fields.effort = config.planning.defaults[last.agent].effort
  if (Object.hasOwn(asked, "perm") || Object.hasOwn(agent, "permMode")) {
    const permission = configuredPermission(config, last.agent)
    // Restoring prompts must not replace a stricter start with a looser agent default.
    const keep =
      asked.perm === "own" &&
      agent.permMode === undefined &&
      (last.perm === "own" || (last.perm === "fewer" && permission.level === "bypass"))
    if (!keep) {
      fields.perm = permission.level
      fields.permMode = permission.mode?.id ?? ""
    }
  }
  return Object.keys(fields).length ? { ...last, ...fields, at } : last
}
