// Whether one agent and model can run a worker on this machine, and why not when it cannot.
import type {
  FactoryWorkerDef,
  LocalRoleBinding,
  PermissionCeiling,
} from "../../factory-contracts.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { modelMaker } from "../agents/model-maker.ts"
import type { Config } from "../config.ts"
import type { EffortChoice } from "../config-values.ts"

/** What staffs every worker of one factory on this machine. */
export type Staffing = {
  config: Config
  available: ReadonlySet<NativeAgent>
  localRoleMaps: Readonly<Record<string, { agent: string; model?: string; effort?: string }>>
  factoryId: string
  factoryPermissionMax: PermissionCeiling | undefined
}

/** One worker, and what an agent has to meet to run it. */
export type Candidate = Pick<Staffing, "config" | "available"> & {
  worker: FactoryWorkerDef
  builderFamily: string | null
  needsDifferentFamily: boolean
  ceiling: PermissionCeiling
  requiresPerRunBypassConfirm: boolean
}

export type CandidateContext = Staffing & Candidate

export function tryWorkerBinding(
  c: Candidate,
  spec: { agent: NativeAgent; model?: string; effort?: EffortChoice },
  source: LocalRoleBinding["source"],
): { ok: boolean; binding: LocalRoleBinding } {
  const { worker, config, available, builderFamily, needsDifferentFamily, ceiling } = c
  const model = spec.model ?? config.models[spec.agent].judge
  const effort: EffortChoice = spec.effort ?? "high"
  const maker = modelMaker(model)
  const base = {
    workerId: worker.id,
    workerRole: worker.workerRole,
    ...(worker.uses ? { role: worker.uses } : {}),
    ...(worker.pin ? { pin: worker.pin } : {}),
    resolvedModel: model,
    resolvedEffort: effort,
    modelFamily: maker,
    permissionCeiling: ceiling,
    requiresPerRunBypassConfirm: c.requiresPerRunBypassConfirm,
    source,
  }

  if (!config.agents[spec.agent].enabled || !available.has(spec.agent)) {
    return {
      ok: false,
      binding: {
        ...base,
        resolvedAgent: null,
        status: "missing-cli",
        reason: `${spec.agent} is not installed or disabled in Settings › Agents.`,
        remediation: {
          label: `Set up ${spec.agent}`,
          action: "setup-agent",
          targetAgent: spec.agent,
        },
      },
    }
  }

  const familyConflict =
    needsDifferentFamily && (maker === null || (builderFamily !== null && maker === builderFamily))
  if (familyConflict) {
    return {
      ok: false,
      binding: {
        ...base,
        resolvedAgent: spec.agent,
        status: "family-conflict",
        reason:
          maker === null
            ? `Model "${model}" has an unknown maker and cannot prove a different model family.`
            : `Model "${model}" (${maker}) matches the builder's family (${builderFamily}).`,
        remediation: {
          label: "Choose another reviewer model",
          action: "map-role",
          targetRole: "ql/reviewer",
        },
      },
    }
  }

  return {
    ok: true,
    binding: {
      ...base,
      resolvedAgent: spec.agent,
      status: source === "fallback" ? "fallback-applied" : "ready",
    },
  }
}
