// One component folder while its manifest is checked, and how a problem in it is reported.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { type ParsedYamlDocument, yamlPositionAt } from "../yaml-cst.ts"
import type { RawTreeFile } from "./digest.ts"

export type ManifestSource = {
  manifest: Record<string, unknown>
  parsedYaml: ParsedYamlDocument
  rawFiles: Record<string, RawTreeFile>
  diagnostics: FactoryDiagnostic[]
}

export const fileProblem = (file: string, code: string, message: string): FactoryDiagnostic => ({
  severity: "error",
  code,
  message,
  file,
})

/** A problem in `component.yaml`, at the line of the key it is about. */
export function manifestProblem(
  source: ManifestSource,
  problem: { at: readonly string[]; code: string; message: string; hint: string },
): FactoryDiagnostic {
  const pos = yamlPositionAt(source.parsedYaml, problem.at)
  return {
    severity: "error",
    code: problem.code,
    message: problem.message,
    file: "component.yaml",
    ...(pos?.line !== undefined ? { line: pos.line } : {}),
    ...(pos?.column !== undefined ? { column: pos.column } : {}),
    hint: problem.hint,
  }
}
