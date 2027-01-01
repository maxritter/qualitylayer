// Modes, conditions and edges: the small shapes that stages, suites and reviews share.
import type {
  DeterministicEdgeFact,
  FactoryEdgeDef,
  ModeInput,
  ParamCondition,
} from "../../../factory-contracts.ts"
import { extensionOf, given, listOf, paramRefOf, textOf } from "../document-values.ts"
import { isRecord } from "../plain-record.ts"
import type { ParsedYamlDocument } from "../yaml-cst.ts"
import { yamlSpanAt } from "../yaml-position.ts"

export function normalizeMode(value: unknown): ModeInput | undefined {
  if (value === false || value === "off") return "off"
  if (value === "auto" || value === "always") return value
  return paramRefOf(value)
}

const isParameterValue = (value: unknown): value is string | boolean | number =>
  typeof value === "string" || typeof value === "boolean" || typeof value === "number"

export function parseCondition(value: unknown): ParamCondition | undefined {
  if (!isRecord(value) || typeof value.param !== "string") return undefined
  if (isParameterValue(value.is)) return { param: value.param, is: value.is }
  if (Array.isArray(value.in)) {
    return { param: value.param, in: value.in as (string | boolean | number)[] }
  }
  return undefined
}

export function parseEdges(
  rawTo: unknown,
  parsedDoc: ParsedYamlDocument | null,
  baseSegments: readonly (string | number)[],
): FactoryEdgeDef[] {
  if (typeof rawTo === "string") return [{ stage: rawTo }]
  const ways = listOf(rawTo).flatMap((entry, idx) =>
    isRecord(entry) && typeof entry.stage === "string"
      ? [{ entry, stage: entry.stage, idx, ext: extensionOf(entry) }]
      : [],
  )
  const inWords = ways.filter(({ ext }) => ext.fact === undefined).length
  return ways.map(({ entry, stage, idx, ext }) => {
    const isWorded = ext.fact === undefined
    return {
      stage,
      ...given({
        when: textOf(entry.when),
        // One way in words is simply the way on; with several, whoever ends the stage names one.
        fact:
          isWorded && inWords === 1
            ? ("always" as const)
            : (textOf(ext.fact) as DeterministicEdgeFact | undefined),
        gate: textOf(ext.gate),
        choice: isWorded && inWords > 1 ? (true as const) : undefined,
        span: yamlSpanAt(parsedDoc, [...baseSegments, idx], "factory.yaml"),
      }),
    }
  })
}
