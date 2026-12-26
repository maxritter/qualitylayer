// The command a check or a command review runs, and what its text may refer to.
import type {
  ComponentResultFormat,
  FactoryDiagnostic,
  FindingSeverity,
  ReviewFindingClass,
} from "../../../factory-contracts.ts"
import { fieldsOfType, isRecord, recordOrEmpty, stringOr } from "../plain-record.ts"
import { type ManifestSource, manifestProblem } from "./manifest-source.ts"
import { parseParameterDefs } from "./parameters.ts"

export type ParsedComponentCommand = {
  run: string
  cwd: string
  timeoutSeconds: number
  whenChanged?: readonly string[]
  since?: string
  localTools?: readonly string[]
  env?: readonly string[]
  onSlice: boolean
  resultFormat: ComponentResultFormat
  resultFrom: "stdout" | "file"
  defaultClassification: ReviewFindingClass
  failOn: FindingSeverity
}

export function parseDurationSeconds(value: unknown, fallback = 120): number {
  if (typeof value !== "string") return fallback
  const match = /^([1-9][0-9]{0,3})(s|m|h)$/.exec(value.trim())
  if (!match?.[1] || !match[2]) return fallback
  const n = Number(match[1])
  if (match[2] === "s") return n
  if (match[2] === "m") return n * 60
  return n * 3600
}

function parseCommandBody(raw: unknown): ParsedComponentCommand | null {
  if (!isRecord(raw) || typeof raw.run !== "string") return null
  const result = recordOrEmpty(raw.result)
  const whenChanged = recordOrEmpty(raw.when).changed
  return {
    run: raw.run,
    cwd: stringOr(raw.cwd, "."),
    timeoutSeconds: parseDurationSeconds(raw.timeout, raw.onSlice === true ? 30 : 120),
    ...(Array.isArray(whenChanged) ? { whenChanged: whenChanged.map(String) } : {}),
    ...fieldsOfType(raw, "string", ["since"]),
    ...(Array.isArray(raw.localTools) ? { localTools: raw.localTools.map(String) } : {}),
    ...(Array.isArray(raw.env) ? { env: raw.env.map(String) } : {}),
    onSlice: raw.onSlice === true,
    resultFormat: (result.format as ComponentResultFormat) ?? "ql-check-result/v1",
    resultFrom: result.from === "file" ? "file" : "stdout",
    defaultClassification:
      result.defaultClassification === "unambiguous" ? "unambiguous" : "ambiguous",
    failOn: (result.failOn as FindingSeverity) ?? "high",
  }
}

/** The command of a `check:`, or of a `review:` in command mode. */
export function parseManifestCommand(
  manifest: Record<string, unknown>,
): ParsedComponentCommand | null {
  const check = parseCommandBody(manifest.check)
  if (check) return check
  const review = recordOrEmpty(manifest.review)
  return review.mode === "command" ? parseCommandBody(review.command) : null
}

/** Every `{param:<id>}` must be declared, and `{tool:<name>}` and `localTools` must match. */
export function commandReferenceProblems(
  source: ManifestSource,
  command: ParsedComponentCommand,
): FactoryDiagnostic[] {
  const at = isRecord(source.manifest.check) ? ["check", "run"] : ["review", "command", "run"]
  const namesIn = (pattern: RegExp) =>
    [...command.run.matchAll(pattern)].map((m) => m[1]).filter((name) => name !== undefined)

  const declaredParams = parseParameterDefs(source.manifest.params)
  const problems = namesIn(/\{param:([a-z][A-Za-z0-9]{0,39})\}/g)
    .filter((paramId) => !Object.hasOwn(declaredParams, paramId))
    .map((paramId) =>
      manifestProblem(source, {
        at,
        code: "ql.component.param-ref",
        message: `Command references undeclared parameter "{param:${paramId}}"`,
        hint: `Declare "${paramId}" under \`params:\` in component.yaml or remove \`{param:${paramId}}\`.`,
      }),
    )

  const namedTools = namesIn(/\{tool:([a-z][a-z0-9-]*)\}/g)
  const declaredTools = command.localTools ?? []
  const unmatchedTool =
    namedTools.some((t) => !declaredTools.includes(t)) ||
    declaredTools.some((t) => !namedTools.includes(t))
  if (unmatchedTool) {
    problems.push(
      manifestProblem(source, {
        at,
        code: "ql.local-tools",
        message: "localTools and {tool:<name>} placeholders in run must match",
        hint: "List every `{tool:<name>}` referenced in `run` inside `localTools: [...]` (and vice versa).",
      }),
    )
  }
  return problems
}
