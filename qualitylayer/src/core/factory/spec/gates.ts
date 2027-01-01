// The gates of a stage, in the order the file declares them.
import type { FactoryGateDef, OutwardAction } from "../../../factory-contracts.ts"
import { extensionOf, given, textOf } from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { ParsedYamlDocument } from "../yaml-cst.ts"
import { yamlSpanAt } from "../yaml-position.ts"
import { parseCondition } from "./conditions.ts"

export function buildGates(
  rawGates: unknown,
  parsedDoc: ParsedYamlDocument | null,
  gatesPath: readonly (string | number)[],
): Record<string, FactoryGateDef> {
  const gates: Record<string, FactoryGateDef> = {}
  for (const [id, raw] of Object.entries(recordOrEmpty(rawGates))) {
    if (!isRecord(raw)) continue
    const ext = extensionOf(raw)
    gates[id] = {
      id,
      ...given({ when: textOf(raw.when) }),
      prompt: String(raw.prompt ?? ""),
      outputs: String(raw.outputs ?? ""),
      kind: (ext.kind as FactoryGateDef["kind"] | undefined) ?? "approve",
      final: ext.final === true,
      ...given({
        skipWhen: parseCondition(ext.skipWhen),
        action: textOf(ext.action) as OutwardAction | undefined,
        span: yamlSpanAt(parsedDoc, [...gatesPath, id], "factory.yaml"),
      }),
    }
  }
  return gates
}
