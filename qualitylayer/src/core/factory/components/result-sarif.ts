// SARIF 2.1.0 output of a check: its paths are checked before the shared parser reads it.
import type {
  ComponentCheckRecord,
  FindingSeverity,
  QlCheckFinding,
} from "../../../factory-contracts.ts"
import { parseSarif } from "../../code-quality/engine-sarif.ts"
import type { QualityFinding } from "../../code-quality/types.ts"
import { errorText, isRecord } from "../plain-record.ts"
import {
  checkRecord,
  exitedWithError,
  keptFindings,
  type ReadCheckOutputInput,
  severityMeetsThreshold,
  unverifiedRecord,
  type Verdict,
} from "./check-record.ts"
import { sanitizeDiagnosticText } from "./diagnostic-text.ts"
import { canonicalRootOf } from "./finding-path.ts"

function checkSarifUri(uri: string): string | null {
  if (uri.includes("\\") || uri.includes("\0")) return `Unsafe SARIF path: ${uri}`
  if (/^(?:file:|[A-Za-z]:|\/|~)/i.test(uri)) {
    return `Absolute or file:// SARIF path rejected: ${uri}`
  }
  if (/(?:^|\/)\.\.(?:\/|$)/.test(uri)) return `Parent traversal in SARIF path rejected: ${uri}`
  return null
}

function prevalidateSarifLocations(locs: unknown): string | null {
  if (!Array.isArray(locs)) return null
  for (const loc of locs) {
    const phys = (loc as Record<string, unknown> | null)?.physicalLocation as
      | Record<string, unknown>
      | undefined
    const uri = (phys?.artifactLocation as Record<string, unknown> | undefined)?.uri
    if (typeof uri === "string") {
      const err = checkSarifUri(uri)
      if (err !== null) return err
    }
  }
  return null
}

function prevalidateSarifRun(run: unknown): string | null {
  if (!isRecord(run)) return "Invalid SARIF run"
  const { results } = run
  if (!Array.isArray(results)) return null
  for (const res of results) {
    if (!isRecord(res)) continue
    const err = prevalidateSarifLocations(res.locations)
    if (err !== null) return err
  }
  return null
}

function prevalidateSarifRaw(raw: unknown): string | null {
  if (!isRecord(raw)) return "SARIF root must be an object"
  if (raw.version !== "2.1.0") return `Unsupported SARIF version: ${String(raw.version)}`
  if (!Array.isArray(raw.runs) || raw.runs.length === 0) {
    return "SARIF must contain at least one run"
  }
  for (const run of raw.runs) {
    const err = prevalidateSarifRun(run)
    if (err !== null) return err
  }
  return null
}

function mapSarifSeverity(level: unknown): FindingSeverity {
  if (level === "error") return "high"
  if (level === "warning") return "medium"
  if (level === "note") return "low"
  return "medium"
}

type SarifReading =
  | { findings: QualityFinding[]; severities: FindingSeverity[]; failed: boolean }
  | { rejected: string }

function parseSarifOutput(input: ReadCheckOutputInput): SarifReading {
  let rawJson: unknown
  try {
    rawJson = JSON.parse(input.output)
  } catch {
    return { rejected: "Malformed SARIF 2.1.0 JSON output" }
  }
  const preError = prevalidateSarifRaw(rawJson)
  if (preError !== null) return { rejected: `Rejected SARIF 2.1.0 output: ${preError}` }

  // Extract per-result levels before calling read-only parseSarif so severity mapping stays exact.
  const { runs } = rawJson as { runs: Array<{ results?: unknown }> }
  const severities = runs.flatMap(({ results }) =>
    // Results that are no list have no severities; parseSarif rejects them below.
    Array.isArray(results) ? results.map((result) => mapSarifSeverity(result?.level)) : [],
  )

  const findings: QualityFinding[] = []
  try {
    const { failed } = parseSarif(input.output, canonicalRootOf(input.root), findings, true)
    return { findings, severities, failed }
  } catch (cause) {
    return { rejected: `SARIF 2.1.0 validation failed: ${errorText(cause)}` }
  }
}

function verdictOf(
  failedToRun: boolean,
  findings: readonly Pick<QlCheckFinding, "severity">[],
  input: ReadCheckOutputInput,
): Verdict {
  if (failedToRun) {
    return {
      outcome: "unverified",
      reason: "SARIF invocation reported execution failure or tool error notifications.",
    }
  }
  const meeting = findings.filter((f) => severityMeetsThreshold(f.severity, input.failOn)).length
  if (meeting > 0) {
    return {
      outcome: "failed",
      reason: `Found ${meeting} SARIF finding(s) meeting failOn="${input.failOn}".`,
    }
  }
  if (exitedWithError(input) && findings.length === 0) {
    return {
      outcome: "unverified",
      reason: `SARIF tool exited with code ${input.exitCode} without reporting blocking findings.`,
    }
  }
  return { outcome: "passed" }
}

function sarifSummary(total: number, dropped: number): string {
  if (total === 0) return "SARIF scan reported 0 findings."
  const truncated = dropped > 0 ? ` (${dropped} truncated)` : ""
  return `SARIF scan reported ${total} finding(s)${truncated}.`
}

export function readSarifResult(input: ReadCheckOutputInput): ComponentCheckRecord {
  const parsed = parseSarifOutput(input)
  if ("rejected" in parsed) return unverifiedRecord(input, parsed.rejected)

  const total = parsed.findings.length
  const all = parsed.findings.map((found, at) => ({
    found,
    severity: parsed.severities[at] ?? ("medium" as const),
  }))
  const findings = keptFindings(all).map(
    ({ found: f, severity }): QlCheckFinding => ({
      id: f.id,
      file: f.path,
      startLine: f.line,
      endLine: f.endLine ?? f.line,
      severity,
      classification: input.defaultClassification,
      message: sanitizeDiagnosticText(f.message, 2000),
      ruleId: sanitizeDiagnosticText(f.rule, 200),
    }),
  )
  const dropped = total - findings.length
  return checkRecord(input, {
    ...verdictOf(parsed.failed, all, input),
    summary: sarifSummary(total, dropped),
    findings,
    findingsDropped: dropped,
  })
}
