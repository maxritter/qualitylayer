// `x-qualitylayer.checks.suites`: every suite with its steps.
import type {
  ComponentRef,
  FactoryBuiltinCheckUse,
  FactorySuiteDef,
  FactorySuiteStep,
  ParamRef,
  WhenCondition,
} from "../../../factory-contracts.ts"
import { parseDurationSeconds } from "../components/manifest.ts"
import {
  EXT,
  type Fields,
  flagOf,
  given,
  listOf,
  numberOf,
  oneOf,
  paramRefOf,
  recordOf,
  stringsOf,
  textOf,
} from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { ParsedYamlDocument } from "../yaml-cst.ts"
import { yamlSpanAt } from "../yaml-position.ts"
import { normalizeMode } from "./conditions.ts"

type BuiltinStepOptions = {
  mode?: "structure" | "duplication"
  failOnNew?: boolean
  command?: string
  projectFile?: string
}

const stepIdOf = (step: Fields, idx: number): string =>
  textOf(step.id) ?? textOf(step.use) ?? textOf(step.component)?.split("/").at(-1) ?? `step-${idx}`

/** What every step has, whichever way it runs. */
function commonStepFields(step: Fields, idx: number) {
  const when = recordOf(step.when)
  const required = step.required !== false
  return {
    id: stepIdOf(step, idx),
    ...given({ label: textOf(step.label) }),
    required,
    timeoutSeconds: parseDurationSeconds(step.timeout, step.use === "tla-ts" ? 60 : 120),
    onUnavailable: oneOf(step.onUnavailable, ["recover", "warn", "fail"] as const) ?? "warn",
    onFail:
      oneOf(step.onFail, ["loop-to-implement", "evidence-only"] as const) ??
      (required ? "loop-to-implement" : "evidence-only"),
    ...given({
      when: when as WhenCondition | undefined,
      whenChanged: stringsOf(when?.changed),
      cleanup: stringsOf(step.cleanup),
      enabled: flagOf(step.enabled) ?? paramRefOf(step.enabled),
    }),
  }
}

function buildStep(
  step: Fields,
  idx: number,
  span: ReturnType<typeof yamlSpanAt>,
): FactorySuiteStep | null {
  const common = { ...commonStepFields(step, idx), ...given({ span }) }
  if (typeof step.use === "string") {
    return {
      ...common,
      kind: "builtin",
      use: step.use as FactoryBuiltinCheckUse,
      ...given({
        mode: normalizeMode(step.mode),
        with: recordOf(step.with) as BuiltinStepOptions | undefined,
      }),
    }
  }
  if (typeof step.component === "string") {
    return {
      ...common,
      kind: "component",
      component: step.component as ComponentRef,
      ...given({
        with: recordOf(step.with) as Record<string, string | boolean | number> | undefined,
      }),
      resultFormat: "ql-check-result/v1",
      onSlice: step.onSlice === true,
    }
  }
  if (typeof step.run !== "string") return null
  return {
    ...common,
    kind: "custom",
    run: step.run,
    cwd: textOf(step.cwd) ?? ".",
    ...given({ since: textOf(step.since), localTools: stringsOf(step.localTools) }),
  }
}

function buildSteps(
  rawSteps: unknown,
  parsedDoc: ParsedYamlDocument | null,
  stepsPath: readonly (string | number)[],
): FactorySuiteStep[] {
  return listOf(rawSteps).flatMap((step, idx) => {
    if (!isRecord(step)) return []
    const span = yamlSpanAt(parsedDoc, [...stepsPath, idx], "factory.yaml")
    return buildStep(step, idx, span) ?? []
  })
}

const hasBase = (base: unknown): base is string | ParamRef =>
  typeof base === "string" || paramRefOf(base) !== undefined

export function buildSuites(
  root: Fields,
  parsedDoc: ParsedYamlDocument | null,
): Record<string, FactorySuiteDef> {
  const suites: Record<string, FactorySuiteDef> = {}
  for (const [id, suite] of Object.entries(recordOrEmpty(recordOrEmpty(root.checks).suites))) {
    if (!isRecord(suite)) continue
    const steps = buildSteps(suite.steps, parsedDoc, [EXT, "checks", "suites", id, "steps"])
    const max = numberOf(recordOrEmpty(suite.concurrency).max)
    suites[id] = {
      ...given({
        parallel: flagOf(suite.parallel),
        concurrency: max === undefined ? undefined : { max },
      }),
      id,
      ...given({
        label: textOf(suite.label),
        description: textOf(suite.description),
        base: hasBase(suite.base) ? suite.base : undefined,
      }),
      steps,
    }
  }
  return suites
}
