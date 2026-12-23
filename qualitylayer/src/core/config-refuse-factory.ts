// Refusals of the factory settings: `factoryRoles` and `defaultFactory`.

import { FACTORY_ROLES, type FactoryRoleId } from "../factory-contracts.ts"
import { isNativeAgent, type NativeAgent, validModelId } from "./agents/ids.ts"
import { isRecord } from "./config-rules.ts"
import { DEFAULTS_EFFORTS, type DefaultsEffort } from "./config-values.ts"

const FACTORY_ROLE_KEYS = ["agent", "model", "effort"]

const validRoleModel = (agent: NativeAgent, model: unknown) =>
  typeof model === "string" && (model === "" || validModelId(agent, model))

const validRoleEffort = (effort: unknown) =>
  typeof effort === "string" && DEFAULTS_EFFORTS.includes(effort as DefaultsEffort)

function refuseRoleChoices(role: string, entry: Record<string, unknown> & { agent: NativeAgent }) {
  if (entry.model !== undefined && !validRoleModel(entry.agent, entry.model))
    return `factoryRoles.${role}.model is not a valid model id for ${entry.agent}`
  if (entry.effort !== undefined && !validRoleEffort(entry.effort))
    return `factoryRoles.${role}.effort must be ${DEFAULTS_EFFORTS.join(", ")}`
  return null
}

function refuseFactoryRole(role: string, entry: unknown): string | null {
  if (!FACTORY_ROLES.includes(role as FactoryRoleId)) return `factoryRoles.${role} is not a role`
  if (!isRecord(entry) || !isNativeAgent(entry.agent))
    return `factoryRoles.${role}.agent must be a native agent`
  const stray = Object.keys(entry).find((k) => !FACTORY_ROLE_KEYS.includes(k))
  if (stray !== undefined) return `factoryRoles.${role}.${stray} is not a setting`
  return refuseRoleChoices(role, { ...entry, agent: entry.agent })
}

export function refuseFactoryRoles(value: unknown): string | null {
  if (value === undefined) return null
  if (!isRecord(value)) return "factoryRoles must be an object"
  for (const [role, entry] of Object.entries(value)) {
    const refused = refuseFactoryRole(role, entry)
    if (refused !== null) return refused
  }
  return null
}

function refuseFactoryProjects(projects: unknown): string | null {
  if (projects === undefined) return null
  if (!isRecord(projects)) return "defaultFactory.projects must be an object"
  const wrong = Object.entries(projects).find(([, fid]) => fid !== null && typeof fid !== "string")
  return wrong ? `defaultFactory.projects.${wrong[0]} must be a factory id or null` : null
}

export function refuseDefaultFactory(value: unknown): string | null {
  if (value === undefined) return null
  if (!isRecord(value)) return "defaultFactory must be an object"
  const stray = Object.keys(value).find((key) => key !== "default" && key !== "projects")
  if (stray !== undefined) return `defaultFactory.${stray} is not a setting`
  const validDefault =
    value.default === undefined ||
    (typeof value.default === "string" && value.default.trim() !== "")
  if (!validDefault) return "defaultFactory.default must be a non-empty factory id"
  return refuseFactoryProjects(value.projects)
}
