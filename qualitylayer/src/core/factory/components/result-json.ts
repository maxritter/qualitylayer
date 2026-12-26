// `ql-check-result/v1`: the JSON a check prints about itself.
import type {
  ComponentCheckRecord,
  FactoryDiagnostic,
  QlCheckFinding,
  QlCheckResult,
} from "../../../factory-contracts.ts"
import { fenceBodyStart } from "../../text-boundaries.ts"
import { isRecord } from "../plain-record.ts"
import { validateQlSchemaFile } from "../schemas.ts"
import {
  checkRecord,
  exitedWithError,
  MAX_CHECK_FINDINGS,
  type ReadCheckOutputInput,
  severityMeetsThreshold,
  unverifiedRecord,
  type Verdict,
} from "./check-record.ts"
import { sanitizeDiagnosticText } from "./diagnostic-text.ts"
import { validateFindingFilePath } from "./finding-path.ts"

/** The last body of `/```(?:json)?\s*\n([\s\S]*?)```/g`, in one linear pass. */
function lastFenceBody(text: string): string | undefined {
  let last: string | undefined
  let open = text.indexOf("```")
  while (open !== -1) {
    const info = text.startsWith("json", open + 3) ? open + 3 + "json".length : open + 3
    const bodyStart = fenceBodyStart(text, info)
    if (bodyStart === -1) {
      open = text.indexOf("```", open + 1)
      continue
    }
    // No later fence can close once this one cannot.
    const close = text.indexOf("```", bodyStart)
    if (close === -1) break
    last = text.slice(bodyStart, close)
    open = text.indexOf("```", close + 3)
  }
  return last
}

function extractJsonObject(
  output: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = output.trim()
  if (trimmed === "") return { ok: false, error: "Empty check output" }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown }
  } catch {
    // Allow a trailing fenced ```json block when stdout includes preamble lines.
    return extractFencedJson(trimmed)
  }
}

function extractFencedJson(text: string): ReturnType<typeof extractJsonObject> {
  const last = lastFenceBody(text)
  if (last === undefined) return { ok: false, error: "Output is not valid JSON" }
  try {
    return { ok: true, value: JSON.parse(last.trim()) as unknown }
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "Invalid JSON in fence" }
  }
}

/** A finding with one `line` in place of its span, as the span the schema asks for. */
function withLineSpan(entry: unknown): unknown {
  if (!isRecord(entry) || entry.startLine !== undefined) return entry
  if (typeof entry.line !== "number" && entry.line !== null) return entry
  const { line, ...rest } = entry
  return { ...rest, startLine: line, endLine: entry.endLine === undefined ? line : entry.endLine }
}

function normalizeCheckFindingLines(raw: unknown): unknown {
  if (!isRecord(raw) || !Array.isArray(raw.findings)) return raw
  return { ...raw, findings: raw.findings.map(withLineSpan) }
}

function sanitizeFinding(
  finding: QlCheckFinding,
  file: string | null,
  input: ReadCheckOutputInput,
): QlCheckFinding {
  return {
    id: sanitizeDiagnosticText(finding.id, 200),
    file,
    startLine: finding.startLine,
    endLine: finding.endLine,
    severity: finding.severity,
    classification: finding.classification ?? input.defaultClassification,
    message: sanitizeDiagnosticText(finding.message, 2000),
    ...(finding.suggestion ? { suggestion: sanitizeDiagnosticText(finding.suggestion, 4000) } : {}),
    ...(finding.ruleId ? { ruleId: sanitizeDiagnosticText(finding.ruleId, 200) } : {}),
  }
}

/** Every path is checked, also those of findings over the cap; `unsafe` is the first bad one. */
function readFindings(
  findings: readonly QlCheckFinding[],
  input: ReadCheckOutputInput,
): { kept: QlCheckFinding[] } | { unsafe: string | null } {
  const kept: QlCheckFinding[] = []
  for (const finding of findings) {
    const pathCheck = validateFindingFilePath(input.root, finding.file)
    if (!pathCheck.ok) return { unsafe: finding.file }
    if (kept.length < MAX_CHECK_FINDINGS) {
      kept.push(sanitizeFinding(finding, pathCheck.normalized, input))
    }
  }
  return { kept }
}

/** Host-owned verdict integrity rules: engine NEVER trusts a contradictory or partial "passed". */
function verdictOf(
  res: QlCheckResult,
  findings: readonly QlCheckFinding[],
  input: ReadCheckOutputInput,
): Verdict {
  if (res.status !== "passed") return { outcome: res.status }
  if (exitedWithError(input)) {
    return {
      outcome: "unverified",
      reason: `Check reported status "passed" but exited with code ${input.exitCode}.`,
    }
  }
  const notChecked = res.notChecked?.length ?? 0
  if (notChecked > 0) {
    return {
      outcome: "unverified",
      reason: `Check reported "passed" with ${notChecked} unchecked input(s).`,
    }
  }
  if (findings.some((f) => severityMeetsThreshold(f.severity, input.failOn))) {
    return {
      outcome: "failed",
      reason: `Findings at or above severity "${input.failOn}" override self-reported pass.`,
    }
  }
  return { outcome: "passed" }
}

export function readQlCheckResult(input: ReadCheckOutputInput): ComponentCheckRecord {
  const parsed = extractJsonObject(input.output)
  if (!parsed.ok)
    return unverifiedRecord(input, `Malformed ql-check-result/v1 JSON: ${parsed.error}`)

  const normalizedPayload = normalizeCheckFindingLines(parsed.value)
  const diagnostics: FactoryDiagnostic[] = []
  const valid = validateQlSchemaFile(
    "check-result.schema.json",
    normalizedPayload,
    `${input.stepId}.json`,
    diagnostics,
  )
  if (!valid) {
    const detail = diagnostics[0]?.message ?? "Schema validation failed"
    return unverifiedRecord(input, `Invalid ql-check-result/v1 payload: ${detail}`)
  }

  const res = normalizedPayload as QlCheckResult
  const read = readFindings(res.findings, input)
  if ("unsafe" in read) {
    return unverifiedRecord(
      input,
      `Rejected finding with unsafe or escaping path: ${String(read.unsafe)}`,
    )
  }
  const unsafeInput = res.inputs?.find(({ path }) => !validateFindingFilePath(input.root, path).ok)
  if (unsafeInput)
    return unverifiedRecord(
      input,
      `Rejected input with unsafe or escaping path: ${unsafeInput.path}`,
    )
  return checkRecord(input, {
    ...verdictOf(res, read.kept, input),
    summary: sanitizeDiagnosticText(res.summary, 300),
    durationMs: res.durationMs,
    findings: read.kept,
    findingsDropped: res.findings.length - read.kept.length,
    notChecked: (res.notChecked ?? []).map((item) => ({
      ...(item.path ? { path: sanitizeDiagnosticText(item.path, 400) } : {}),
      reason: sanitizeDiagnosticText(item.reason, 200),
    })),
    ...(res.inputs ? { inputs: res.inputs } : {}),
  })
}
