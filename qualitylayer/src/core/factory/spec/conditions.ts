// Modes, conditions and edges: the small shapes that stages, suites and reviews share.
import type {
  DeterministicEdgeFact,
  FactoryEdgeDef,
  ModeInput,
  ParamCondition,
} from "../../../factory-contracts.ts"
import { extensionOf, given, paramRefOf, textOf } from "../document-values.ts"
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
  if (!Array.isArray(rawTo)) return []
  return rawTo.flatMap((entry, idx) => {
    if (!isRecord(entry) || typeof entry.stage !== "string") return []
    const ext = extensionOf(entry)
    return [
      {
        stage: entry.stage,
        ...given({
          when: textOf(entry.when),
          fact: textOf(ext.fact) as DeterministicEdgeFact | undefined,
          gate: textOf(ext.gate),
          span: yamlSpanAt(parsedDoc, [...baseSegments, idx], "factory.yaml"),
        }),
      },
    ]
  })
}
