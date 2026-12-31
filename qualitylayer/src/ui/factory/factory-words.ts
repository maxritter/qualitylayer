// What Factories calls things: a role, a building block, who runs a stage and why an agent cannot.
// The refs (`ql/check/betterleaks`), worker ids and binding states stay in the YAML and in tooltips.

import { BLOCK_NAMES, blockId } from "../../core/factory/block-names.ts"
import { agentName } from "../../core/live/liveness.ts"
import { ownValue } from "../../core/own-value.ts"
import type {
  FactorySpec,
  FactoryStageDef,
  LocalRoleBinding,
  WhenCondition,
} from "../../factory-contracts.ts"
import { humanizeKey } from "./standard-config.ts"

/** `ql/check/betterleaks` is Secrets, `local/seat-audit` is Seat audit. */
export const blockName = (ref: string): string =>
  BLOCK_NAMES[blockId(ref)] ?? humanizeKey(blockId(ref))

/** `lead` is Lead, `ql/planner` is Planner, `security-reviewer` is Security reviewer. */
export const roleName = (id: string): string => humanizeKey(blockId(id))

/** A stage no agent runs: QualityLayer runs its commands itself. */
export const runsWithoutAgent = (stage: Pick<FactoryStageDef, "runner" | "usesOverride">) =>
  stage.runner === "ql/local-shell" && !stage.usesOverride

/** Who runs a stage, by the role Settings › Models names: a worker of the factory's own has one too. */
export const stageRunner = (
  stage: Pick<FactoryStageDef, "runner" | "usesOverride" | "worker">,
  workers: FactorySpec["workers"],
): string =>
  runsWithoutAgent(stage)
    ? "QualityLayer, no agent"
    : roleName(stage.usesOverride ?? ownValue(workers, stage.worker)?.uses ?? stage.worker)

/** What a stage does or hands over, in the factory's own sentence. */
export const stageLine = (
  stage: Pick<FactoryStageDef, "description" | "outputs">,
): string | undefined => stage.description ?? stage.outputs

const BINDING_WORDS: Partial<Record<LocalRoleBinding["status"], string>> = {
  "missing-cli": "not installed or turned off",
  "missing-auth": "not signed in",
  "family-conflict": "needs a model from another maker",
  "permission-blocked": "blocked by a permission",
  "unsupported-capability": "cannot do this here",
}

/** Why no agent can take a role here; null when one can. */
export const bindingProblem = (binding: LocalRoleBinding): string | null =>
  BINDING_WORDS[binding.status] ?? null

/** The agent a role waits for, as the readiness check names it. */
export const bindingAgent = (binding: LocalRoleBinding): string | null => {
  const agent = binding.remediation?.targetAgent ?? binding.resolvedAgent
  return agent ? agentName(agent) : null
}

/** When a stage runs at all: "Only when src/api.ts changed", "Only for bug fixes". */
export function whenWords({ changed, type }: WhenCondition): string {
  if (type) return `Only for ${type === "bug" ? "bug fixes" : "features"}`
  const [first, ...more] = changed ?? []
  if (!first) return "Only for some changes"
  return `Only when ${first} changed${more.length > 0 ? ` (+${more.length})` : ""}`
}
