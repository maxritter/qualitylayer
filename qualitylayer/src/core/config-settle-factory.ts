// Settling of the factory settings: roles, default factories and the migration receipt.

import { FACTORY_ROLES, type FactoryRoleId, type WorkerBindingSpec } from "../factory-contracts.ts"
import { isNativeAgent } from "./agents/ids.ts"
import { isRecord } from "./config-rules.ts"
import { type Config, DEFAULTS_EFFORTS, type DefaultsEffort } from "./config-values.ts"

const MODEL_FIELD: Record<FactoryRoleId, (agent: string) => string[]> = {
  "ql/planner": (agent) => ["planning", "defaults", agent, "model"],
  "ql/builder": (agent) => ["implement", "defaults", agent, "orchestrator"],
  "ql/reviewer": (agent) => ["models", agent, "judge"],
  "ql/fast": (agent) => ["implement", "defaults", agent, "builder"],
}
const EFFORT_FIELD: Partial<Record<FactoryRoleId, (agent: string) => string[]>> = {
  "ql/planner": (agent) => ["planning", "defaults", agent, "effort"],
  "ql/builder": (agent) => ["implement", "defaults", agent, "effort"],
}

/** `patch` with `value` at `path`, unless the patch says something there itself. */
function withField(
  patch: Record<string, unknown>,
  path: string[],
  value: unknown,
): Record<string, unknown> {
  const [key = "", ...rest] = path
  if (rest.length === 0) return key in patch ? patch : { ...patch, [key]: value }
  const inner = patch[key]
  if (inner !== undefined && !isRecord(inner)) return patch
  return { ...patch, [key]: withField(inner ?? {}, rest, value) }
}

/**
 * A role's model and effort belong to its agent's own fields, the one place every reader looks: named
 * with the role (`factoryRoles.ql/fast.model`), they are saved there.
 */
export function withRoleModels(patch: unknown): unknown {
  if (!isRecord(patch) || !isRecord(patch.factoryRoles)) return patch
  let out: Record<string, unknown> = patch
  for (const role of FACTORY_ROLES) {
    const entry = patch.factoryRoles[role]
    if (!isRecord(entry) || !isNativeAgent(entry.agent)) continue
    const { agent, model, effort } = entry
    // Reviewer has no "the agent's own model": empty leaves the one it has.
    if (typeof model === "string" && (model !== "" || role !== "ql/reviewer"))
      out = withField(out, MODEL_FIELD[role](agent), model)
    const field = EFFORT_FIELD[role]
    if (field && effort !== undefined) out = withField(out, field(agent), effort)
  }
  return out
}

export function settleFactoryRoles(
  base: Config["factoryRoles"],
  rawPatch: Record<string, unknown> | null,
): Config["factoryRoles"] {
  const incoming = rawPatch && isRecord(rawPatch.factoryRoles) ? rawPatch.factoryRoles : null
  const merged = incoming ? { ...(base ?? {}), ...incoming } : base
  if (!merged) return undefined
  const out: Partial<Record<FactoryRoleId, WorkerBindingSpec>> = {}
  for (const role of FACTORY_ROLES) {
    const entry = merged[role]
    if (!isRecord(entry) || !isNativeAgent(entry.agent)) continue
    const binding: WorkerBindingSpec = { agent: entry.agent }
    if (
      !(role in EFFORT_FIELD) &&
      typeof entry.effort === "string" &&
      DEFAULTS_EFFORTS.includes(entry.effort as DefaultsEffort)
    ) {
      binding.effort = entry.effort as DefaultsEffort
    }
    out[role] = binding
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function settleDefaultFactory(
  base: Config["defaultFactory"],
  rawPatch: Record<string, unknown> | null,
): Config["defaultFactory"] {
  const incoming = rawPatch && isRecord(rawPatch.defaultFactory) ? rawPatch.defaultFactory : null
  if (!base && !incoming) return undefined
  const def =
    incoming && typeof incoming.default === "string" && incoming.default.trim() !== ""
      ? incoming.default.trim()
      : (base?.default ?? "ql/standard")
  const projects: Record<string, string> = { ...(base?.projects ?? {}) }
  if (incoming && isRecord(incoming.projects)) {
    for (const [repoId, factoryId] of Object.entries(incoming.projects)) {
      if (typeof factoryId === "string" && factoryId.trim() !== "") {
        projects[repoId] = factoryId.trim()
      } else if (factoryId === null || factoryId === "") {
        delete projects[repoId]
      }
    }
  }
  return { default: def, projects }
}

export function settleFactoryMigration(
  base: Config["factoryMigration"],
  rawPatch: Record<string, unknown> | null,
): Config["factoryMigration"] {
  const raw = rawPatch && isRecord(rawPatch.factoryMigration) ? rawPatch.factoryMigration : base
  if (raw?.generation !== 17 || raw.backupFile !== "config.pre-factories.json") return undefined
  const { migratedAt } = raw
  if (typeof migratedAt !== "number" || !Number.isFinite(migratedAt)) return undefined
  return {
    generation: 17,
    migratedAt,
    backupFile: "config.pre-factories.json",
  }
}
