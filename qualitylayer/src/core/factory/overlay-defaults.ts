import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryParameterDef, FactorySpec } from "../../factory-contracts.ts"
import { type Config, readConfig } from "../config.ts"
import { assertSafeRuntimeId, checkoutIdOf } from "../factory-runtime/paths.ts"
import { ownValue } from "../own-value.ts"
import { projectRuntimeDir } from "../paths.ts"
import {
  designReviewOf,
  independentReviewModeOf,
  secondOpinionModeOf,
  securityScansModeOf,
} from "../review-modes.ts"
import { sha256Text } from "./components/digest.ts"
import { harmonize, type Values } from "./harmonized-values.ts"
import { readStandardOverlay } from "./standard-overlay.ts"

export { harmonize, type Values } from "./harmonized-values.ts"

export function projectOverlayContext(ctx: Ctx, projectId: string, root: string): Ctx {
  return {
    ...ctx,
    home: join(
      projectRuntimeDir(ctx, assertSafeRuntimeId(projectId, "project")),
      "checkouts",
      checkoutIdOf(root),
    ),
  }
}

const scannerKeys: Record<string, string> = {
  secrets: "scanSecrets",
  dependencies: "scanDependencies",
  workflows: "scanWorkflows",
  riskyCode: "scanRiskyCode",
}
export function normalizeControls(values: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => [
      Object.hasOwn(scannerKeys, k) ? (scannerKeys[k] ?? k) : k,
      v,
    ]),
  )
}
export function validateDefaults(spec: FactorySpec, values: Record<string, unknown>) {
  const defs = { ...spec.parameters }
  for (const [key, value] of Object.entries(values)) {
    const def = defs[key]
    if (!Object.hasOwn(defs, key) || !def || def.locked)
      throw new Error(`Unknown or locked parameter: ${key}`)
    if (value === null) continue
    if (
      def.type === "enum" ? !def.choices.some((c) => c.value === value) : typeof value !== def.type
    )
      throw new Error(`Invalid value for ${key}`)
  }
}

type AssignedValue = string | boolean | number | null

/** What is written after `=`, as the parameter's own type; text that does not fit stays text. */
function assignedValue(raw: string, type: FactoryParameterDef["type"] | undefined): AssignedValue {
  if (raw === "null" || raw === "default") return null
  const takesBoolean = type === "boolean" || type === undefined
  if (takesBoolean && (raw === "true" || raw === "false")) return raw === "true"
  const isNumber = raw.trim() !== "" && Number.isFinite(Number(raw))
  return type === "number" && isNumber ? Number(raw) : raw
}

/** `key=value` → the parameter's own type; `null` or `default` removes the key. */
export function parseAssignments(spec: FactorySpec, pairs: readonly string[]) {
  const patch: Record<string, AssignedValue> = {}
  for (const pair of pairs) {
    const at = pair.indexOf("=")
    if (at <= 0) throw new Error(`Write each change as key=value (got "${pair}").`)
    const key = pair.slice(0, at)
    patch[key] = assignedValue(pair.slice(at + 1), spec.parameters[key]?.type)
  }
  return patch
}

/** Launch parameters for one task: known, unlocked, per-task keys with valid values only. */
export function validateLaunchParameters(spec: FactorySpec, values: Record<string, unknown>) {
  validateDefaults(spec, values)
  for (const [key, value] of Object.entries(values)) {
    if (value === null) throw new Error(`${key} needs a value for this task.`)
    if (spec.parameters[key]?.scope !== "task")
      throw new Error(
        `${key} is a preset: change it with \`qualitylayer factory defaults set ${key}=<value>\`.`,
      )
  }
  return values as Values
}

/**
 * Standard as the person's own Settings describe it. Someone who comes from version 15 keeps every
 * choice they made there, in each project, until they change it on Standard's page.
 */
export function standardFromSettings(config: Config): Values {
  return harmonize({
    approvalCadence: config.gateMode,
    planHandover: config.planHandover,
    designReview: designReviewOf(config.designReview),
    independentReview: independentReviewModeOf(config),
    secondOpinion: secondOpinionModeOf(config),
    securityScans: securityScansModeOf(config),
    pullRequestWatch: config.pullRequests.watch,
  })
}

export async function effectiveStandard(
  ctx: Ctx,
  spec: FactorySpec,
  projectId?: string,
  root?: string,
) {
  const personal = await readStandardOverlay(ctx)
  const local =
    projectId && root
      ? await readStandardOverlay(projectOverlayContext(ctx, projectId, root))
      : null
  if (
    personal.diagnostics.some((d) => d.severity === "error") ||
    local?.diagnostics.some((d) => d.severity === "error")
  )
    throw new Error("Cannot read Standard defaults. Repair the invalid overlay before continuing.")
  const config = await readConfig(ctx)
  const overrides = {
    ...harmonize(personal.overlay?.parameters ?? {}),
    ...harmonize(local?.overlay?.parameters ?? {}),
  }
  const values = harmonize({ ...standardFromSettings(config), ...overrides })
  const parameters = { ...spec.parameters }
  for (const [key, def] of Object.entries(parameters)) {
    const value = ownValue(values, key)
    if (value !== undefined && !def.locked)
      parameters[key] = { ...def, default: value } as typeof def
  }
  const mode = parameters.pullRequest?.default
  const effective = {
    ...spec,
    parameters,
    ...(spec.pr && mode ? { pr: { ...spec.pr, draft: mode === "draft" } } : {}),
  }
  return {
    spec: effective,
    overrides,
    personalRevision: personal.revision,
    projectRevision: local?.revision,
    personal: personal.overlay?.parameters ?? {},
    project: local?.overlay?.parameters ?? {},
    revision: local?.overlay ? sha256Text(personal.revision + local.revision) : personal.revision,
  }
}
