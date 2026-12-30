// Which agent and model a worker gets on this machine: a local override, its pin, its fallbacks or its
// role, with another model maker where a review needs one.
import type {
  FactoryRoleId,
  FactoryWorkerDef,
  LocalRoleBinding,
  PermissionCeiling,
  WorkerBindingSpec,
} from "../../factory-contracts.ts"
import { isNativeAgent, NATIVE_AGENTS, type NativeAgent } from "../agents/ids.ts"
import { otherReviewers } from "../agents/reviewer-pick.ts"
import type { Config } from "../config.ts"
import type { EffortChoice } from "../config-values.ts"
import { given } from "./document-values.ts"
import { roleAgent, roleModel } from "./role-agent.ts"
import {
  type Candidate,
  type CandidateContext,
  type Staffing,
  tryWorkerBinding,
} from "./worker-attempt.ts"

function effectiveCeiling(
  factoryMax: PermissionCeiling | undefined,
  workerMax: PermissionCeiling | undefined,
): PermissionCeiling {
  if (factoryMax === "own" || workerMax === "own") return "own"
  return "fewer"
}

function defaultBindingForRole(
  config: Config,
  role: FactoryRoleId,
  available: ReadonlySet<NativeAgent>,
): { agent: NativeAgent | null; model: string; effort: EffortChoice } {
  const { agent } = roleAgent(config, role, available)
  return agent ? { agent, ...roleModel(config, agent, role) } : { agent, model: "", effort: "high" }
}

/** A role's chosen agent that cannot start here: the person switches the role, nothing does it for them. */
function offerSwitch(c: CandidateContext, role: FactoryRoleId, binding: LocalRoleBinding) {
  if (binding.status !== "missing-cli") return binding
  const switchTo = NATIVE_AGENTS.find((a) => c.config.agents[a].enabled && c.available.has(a))
  if (!switchTo || !binding.remediation) return binding
  return {
    ...binding,
    remediation: {
      ...binding.remediation,
      label: "Choose another agent",
      action: "map-role" as const,
      targetRole: role,
      switchTo,
    },
  }
}

/** The first of the worker's own fallbacks that can run it, in the order the factory gives. */
export function resolveFallbackBinding(c: Candidate): LocalRoleBinding | null {
  for (const fb of c.worker.fallback ?? []) {
    if ("uses" in fb) {
      const roleDef = defaultBindingForRole(c.config, fb.uses, c.available)
      if (!roleDef.agent) continue
      const attempt = tryWorkerBinding(c, { ...roleDef, agent: roleDef.agent }, "fallback")
      if (attempt.ok) {
        return { ...attempt.binding, reason: `Substituted via fallback role ${fb.uses}.` }
      }
      continue
    }
    const attempt = tryWorkerBinding(c, fb, "fallback")
    if (attempt.ok) {
      return {
        ...attempt.binding,
        reason: `Substituted ${fb.agent} in place of ${c.worker.pin?.agent ?? c.worker.id}.`,
      }
    }
  }
  return null
}

/**
 * Another agent for a role that needs a second model maker: one of another maker, else a fresh session
 * of an agent that is here. It names the chosen agent it stands in for when that one is missing.
 */
function findCrossFamilyAlternative(
  c: CandidateContext,
  role: FactoryRoleId,
  asked: LocalRoleBinding,
): LocalRoleBinding {
  const missing = asked.status === "missing-cli" ? asked.remediation?.targetAgent : undefined
  const standsIn = missing ? { standsInFor: missing } : {}
  // The order the review itself picks in, so the page names the agent that will read the work.
  for (const candidate of otherReviewers("", [...c.available])) {
    const candidateModel =
      c.config.secondOpinion.models[candidate] || c.config.models[candidate].judge
    const alt = tryWorkerBinding(
      c,
      { agent: candidate, model: candidateModel, effort: "high" },
      "fallback",
    )
    if (alt.ok) return { ...alt.binding, ...standsIn, status: "ready", source: "settings" }
  }
  const { factoryRoles: _chosen, ...unchosen } = c.config
  const { agent } = missing ? roleAgent(unchosen, role, c.available) : { agent: null }
  if (missing && !agent) return asked
  const same = agent
    ? tryWorkerBinding(
        { ...c, needsDifferentFamily: false },
        { agent, model: c.config.models[agent].judge, effort: "high" },
        "settings",
      ).binding
    : asked
  return {
    ...same,
    ...standsIn,
    status: "degraded-same-family",
    reason: "No other model family is available locally; a fresh session will review instead.",
  }
}

/** A worker nothing can run here; a role can still be set up. */
function unstaffedBinding(
  { worker, ceiling, requiresPerRunBypassConfirm }: CandidateContext,
  reason: string,
  role?: FactoryRoleId,
): LocalRoleBinding {
  return {
    workerId: worker.id,
    workerRole: worker.workerRole,
    ...given({ role }),
    resolvedAgent: null,
    resolvedModel: "",
    resolvedEffort: "high",
    modelFamily: null,
    permissionCeiling: ceiling,
    requiresPerRunBypassConfirm,
    status: "missing-cli",
    reason,
    ...(role
      ? { remediation: { label: "Set up an agent", action: "setup-agent", targetRole: role } }
      : {}),
    source: "settings",
  }
}

/** The person's own choice for this worker in factories.local.json, when the worker allows one. */
function localOverrideBinding(c: CandidateContext): LocalRoleBinding | null {
  const local = c.localRoleMaps[`${c.factoryId}/${c.worker.id}`]
  if (!c.worker.allowOverride || !local || !isNativeAgent(local.agent)) return null
  const effort = local.effort as WorkerBindingSpec["effort"]
  const chosen = { agent: local.agent, ...given({ model: local.model, effort }) }
  const attempt = tryWorkerBinding(c, chosen, "local-override")
  return attempt.ok ? attempt.binding : null
}

function roleBinding(c: CandidateContext, role: FactoryRoleId): LocalRoleBinding {
  const roleDef = defaultBindingForRole(c.config, role, c.available)
  if (!roleDef.agent)
    return unstaffedBinding(c, `No installed CLI is available for role ${role}.`, role)
  const attempt = tryWorkerBinding(c, { ...roleDef, agent: roleDef.agent }, "settings")
  if (attempt.ok || !c.needsDifferentFamily) return offerSwitch(c, role, attempt.binding)
  return findCrossFamilyAlternative(c, role, attempt.binding)
}

export function resolveWorkerCandidate(
  staffing: Staffing,
  worker: FactoryWorkerDef,
  review: { builderFamily: string | null; needsDifferentFamily: boolean },
): LocalRoleBinding {
  const c: CandidateContext = {
    ...staffing,
    ...review,
    worker,
    ceiling: effectiveCeiling(staffing.factoryPermissionMax, worker.permissionMax),
    requiresPerRunBypassConfirm: staffing.config.perm === "bypass",
  }
  const override = localOverrideBinding(c)
  if (override) return override

  const pinned = worker.pin ? tryWorkerBinding(c, worker.pin, "pin") : null
  if (pinned?.ok) return pinned.binding

  const fallback = resolveFallbackBinding(c)
  if (fallback) return fallback

  if (worker.uses) return roleBinding(c, worker.uses)
  return (
    pinned?.binding ??
    unstaffedBinding(c, `Worker "${worker.id}" has no runnable binding on this machine.`)
  )
}
