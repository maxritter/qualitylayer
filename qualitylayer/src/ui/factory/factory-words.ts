// What Factories calls things: a role, a building block, who runs a stage and why an agent cannot.
// The refs (`ql/check/betterleaks`), worker ids and binding states stay in the YAML and in tooltips.

import { modelName } from "../../core/agents/model-values.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { FactoryStageDef, LocalRoleBinding } from "../../factory-contracts.ts"
import { humanizeKey } from "./standard-config.ts"

/** The building blocks QualityLayer ships whose name says less than what they look at. */
const BLOCK_NAMES: Readonly<Record<string, string>> = {
  "project-checks": "Project checks",
  betterleaks: "Secrets",
  "osv-scanner": "Dependencies",
  zizmor: "Workflows",
  opengrep: "Risky code",
  qlty: "Code health",
  "tla-ts": "State model",
  "openapi-breaking-diff": "API compatibility",
  "flake-soak": "Repeated test runs",
  "bundle-budget": "Bundle size",
  "docs-links": "Links in the docs",
  "a11y-contrast": "Contrast",
  "dead-code-check": "Dead code",
  "i18n-key-parity": "Translations",
  "license-compliance": "Licences",
  code: "Code review",
  independent: "Independent review",
  security: "Security review",
  "sql-query-plan": "SQL queries",
}

const lastPart = (ref: string) =>
  ref.slice(Math.max(ref.lastIndexOf("/"), ref.lastIndexOf(":")) + 1)

/** `ql/check/betterleaks` is Secrets, `local/seat-audit` is Seat audit. */
export const blockName = (ref: string): string =>
  BLOCK_NAMES[lastPart(ref)] ?? humanizeKey(lastPart(ref))

/** `lead` is Lead, `ql/planner` is Planner, `security-reviewer` is Security reviewer. */
export const roleName = (id: string): string => humanizeKey(lastPart(id))

/** A stage no agent runs: QualityLayer runs its commands itself. */
export const runsWithoutAgent = (stage: Pick<FactoryStageDef, "runner" | "usesOverride">) =>
  stage.runner === "ql/local-shell" && !stage.usesOverride

export const stageRunner = (
  stage: Pick<FactoryStageDef, "runner" | "usesOverride" | "worker">,
): string =>
  runsWithoutAgent(stage) ? "QualityLayer, no agent" : roleName(stage.usesOverride ?? stage.worker)

/** What a stage does or hands over, in the factory's own sentence. */
export const stageLine = (
  stage: Pick<FactoryStageDef, "description" | "outputs">,
): string | undefined => stage.description ?? stage.outputs

/** A bound agent's model by its name, or that the agent picks one itself. */
export const modelWords = (agent: Parameters<typeof modelName>[0], model: string): string =>
  model ? modelName(agent, model) : "default model"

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
