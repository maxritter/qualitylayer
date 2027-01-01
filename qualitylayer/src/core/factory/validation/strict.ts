// What `factory validate` refuses although a factory saved with it still starts: a key that promises what
// nobody can hold, and a trigger nothing hears.
import type { FactoryDiagnostic, FactorySpec } from "../../../factory-contracts.ts"
import { TRIGGER_CODE } from "./trigger-rules.ts"

const REFUSED = ["ql.no-protection", TRIGGER_CODE]

export function strictly(spec: FactorySpec): { valid: boolean; diagnostics: FactoryDiagnostic[] } {
  const diagnostics = spec.diagnostics.map(
    (each): FactoryDiagnostic =>
      REFUSED.includes(each.code) ? { ...each, severity: "error" } : each,
  )
  return {
    valid: spec.valid && !diagnostics.some((each) => each.severity === "error"),
    diagnostics,
  }
}
