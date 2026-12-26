// Pure helpers for Standard's Config panel: which controls show, in which stage, in what order,
// under which human label. The catalog's parameter metadata (`stage`, `group`, `supersededBy`)
// drives the grouping; this file only adds the App's wording and choice order.
import { ownValue } from "../../core/own-value.ts"
import type {
  FactoryParameterChoice,
  FactoryParameterDef,
  FactorySpec,
} from "../../factory-contracts.ts"

export type ParamValue = string | boolean | number

export type ConfigRow = {
  id: string
  def: FactoryParameterDef
  /** Toggles grouped under this control, e.g. the four scanners under Security scans. */
  children: readonly FactoryParameterDef[]
}

export type ConfigGroup = {
  stageId: string
  label: string
  rows: readonly ConfigRow[]
}

/** Labels the App uses where the catalog's label reads like a field name. */
const LABELS: Readonly<Record<string, string>> = {
  planApproval: "Plan approval",
  designReview: "Design review",
  sessionMode: "Session mode",
  finalApproval: "Final approval",
  independentReview: "Independent review",
  secondOpinion: "Second opinion",
  securityScans: "Security scans",
  sonar: "Sonar",
  pullRequest: "Pull request",
  pullRequestWatch: "Watch pull requests",
}

/** Choice order shown in the App, where it differs from the catalog's order. */
const CHOICE_ORDER: Readonly<Record<string, readonly string[]>> = {
  sessionMode: ["fresh", "same"],
  pullRequest: ["draft", "ready"],
}

/** Short hints under a control; the catalog description stays in the tooltip. */
const HINTS: Readonly<Record<string, string>> = {
  planApproval: "You approve the plan before any code is written.",
  designReview: "For UI mockups.",
  finalApproval: "You approve the finished change. Skip also skips Plan approval.",
  sonar: "When the repository has a Sonar project.",
  pullRequestWatch: "Wakes the build session for failing checks.",
}

const SCANNER_LABELS: Readonly<Record<string, string>> = {
  scanSecrets: "Secrets",
  scanDependencies: "Dependencies",
  scanWorkflows: "Workflows",
  scanRiskyCode: "Risky code",
}

export function paramLabel(def: FactoryParameterDef): string {
  return (
    ownValue(SCANNER_LABELS, def.id) ?? ownValue(LABELS, def.id) ?? def.label ?? humanizeKey(def.id)
  )
}

/** Hints that would say the opposite once the person chose Skip. */
const SKIP_HINTS: Readonly<Record<string, string>> = {
  planApproval: "The agent builds the plan without asking you.",
  finalApproval: "The agent finishes without your approval. The plan goes ahead too.",
}

export function paramHint(def: FactoryParameterDef, value?: ParamValue): string | undefined {
  return (value === "skip" ? ownValue(SKIP_HINTS, def.id) : undefined) ?? ownValue(HINTS, def.id)
}

/** `scanRiskyCode` → `Scan risky code`: never show a raw schema key. */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function orderedChoices(def: FactoryParameterDef): readonly FactoryParameterChoice[] {
  if (def.type !== "enum") return []
  const order = ownValue(CHOICE_ORDER, def.id)
  if (!order) return def.choices
  return [...def.choices].sort((a, b) => rank(order, a.value) - rank(order, b.value))
}

function rank(order: readonly string[], value: string): number {
  const at = order.indexOf(value)
  return at === -1 ? order.length : at
}

/** Superseded compatibility parameters (`approvalCadence`, `planHandover`) never show. */
export function visibleParameter(def: FactoryParameterDef): boolean {
  return !(def.supersededBy && def.supersededBy.length > 0)
}

/**
 * Every visible control grouped by stage, in blueprint order (Plan → Implement → Verify), and in
 * declaration order inside a stage. Toggles with `group` sit under their parent control.
 */
export function standardConfigGroups(spec: FactorySpec): ConfigGroup[] {
  const defs = Object.values(spec.parameters).filter(visibleParameter)
  const childrenOf = new Map<string, FactoryParameterDef[]>()
  for (const def of defs) {
    if (!def.group) continue
    const list = childrenOf.get(def.group) ?? []
    list.push(def)
    childrenOf.set(def.group, list)
  }
  const byStage = new Map<string, ConfigRow[]>()
  for (const def of defs) {
    if (def.group && spec.parameters[def.group]) continue
    const stageId = def.stage ?? ""
    const rows = byStage.get(stageId) ?? []
    rows.push({ id: def.id, def, children: childrenOf.get(def.id) ?? [] })
    byStage.set(stageId, rows)
  }
  const order = [
    ...spec.blueprint.stageOrder,
    ...[...byStage.keys()].filter((id) => !spec.blueprint.stageOrder.includes(id)),
  ]
  const groups: ConfigGroup[] = []
  for (const stageId of order) {
    const rows = byStage.get(stageId)
    if (!rows || rows.length === 0) continue
    groups.push({
      stageId,
      label:
        spec.blueprint.stages[stageId]?.displayName ?? (stageId ? humanizeKey(stageId) : "General"),
      rows,
    })
  }
  return groups
}

export function paramValues(spec: FactorySpec): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  for (const [id, def] of Object.entries(spec.parameters)) out[id] = def.default
  return out
}

/** Keys whose effective value differs from the base it is compared with. */
export function changedKeys(
  values: Readonly<Record<string, ParamValue>>,
  base: Readonly<Record<string, ParamValue>>,
  spec: FactorySpec,
): string[] {
  return Object.values(spec.parameters)
    .filter(visibleParameter)
    .map((d) => d.id)
    .filter((id) => base[id] !== undefined && values[id] !== base[id])
}

/**
 * The change one click makes. Final approval Skip also skips Plan approval, as the server's
 * harmonize step does, so the screen never shows a combination the next task will not run.
 */
export function patchFor(
  id: string,
  value: ParamValue,
  spec: FactorySpec,
): Record<string, ParamValue> {
  const patch: Record<string, ParamValue> = { [id]: value }
  if (id === "finalApproval" && value === "skip" && spec.parameters.planApproval)
    patch.planApproval = "skip"
  return patch
}
