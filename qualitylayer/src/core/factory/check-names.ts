// The checks QualityLayer runs itself, by the name a factory uses.
import type { FactoryBuiltinCheckUse } from "../../factory-contracts.ts"

export const BUILTIN_CHECKS = [
  "project-checks",
  "qlty",
  "betterleaks",
  "osv-scanner",
  "zizmor",
  "opengrep",
  "sonar",
  "tla-ts",
  "regression-test",
] as const satisfies readonly FactoryBuiltinCheckUse[]

/** The security scans: named on a stage, they run in every round. */
export const SCAN_USES: ReadonlySet<string> = new Set([
  "betterleaks",
  "osv-scanner",
  "zizmor",
  "opengrep",
])
