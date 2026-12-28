// The effort kept with a factory role that has no field of its own for it: Reviewer and Fast.
import type { NativeAgent } from "./agents/ids.ts"
import { AGENT_OWN } from "./agents/model-values.ts"
import { effortsOf } from "./config-rules.ts"
import { DEFAULTS_EFFORTS, type DefaultsEffort, type EffortChoice } from "./config-values.ts"

export const isRoleEffort = (value: unknown): value is EffortChoice =>
  value === AGENT_OWN || DEFAULTS_EFFORTS.includes(value as DefaultsEffort)

/**
 * The effort kept with a role: the one just named, else the one it had, unless the role's new agent
 * has no such level. Without one the role runs on its usual effort (factory/role-agent.ts).
 */
export function keptEffort(
  { agent, effort }: { agent: NativeAgent; effort?: unknown },
  saved: EffortChoice | undefined,
): EffortChoice | undefined {
  if (effort !== undefined) return isRoleEffort(effort) ? effort : undefined
  if (saved === undefined || saved === AGENT_OWN) return saved
  return effortsOf(agent).includes(saved) ? saved : undefined
}
