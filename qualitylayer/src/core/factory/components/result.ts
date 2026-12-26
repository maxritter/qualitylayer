// Strict check & command-review output ingestion (`ql-check-result/v1`, SARIF 2.1.0, `exit-code`).
// Enforces host-owned verdict integrity (`unverified` is engine-assigned only), path containment,
// ANSI/bidi/HTML sanitization, secret redaction, and the 250-finding cap.
import type { ComponentCheckRecord } from "../../../factory-contracts.ts"
import { checkRecord, type ReadCheckOutputInput, unverifiedRecord } from "./check-record.ts"
import { sanitizeDiagnosticText } from "./diagnostic-text.ts"
import { readQlCheckResult } from "./result-json.ts"
import { readSarifResult } from "./result-sarif.ts"

export { MAX_CHECK_FINDINGS, severityMeetsThreshold } from "./check-record.ts"

export const MAX_CHECK_OUTPUT_BYTES = 4 * 1024 * 1024

function readExitCodeResult(input: ReadCheckOutputInput): ComponentCheckRecord {
  const cleanTail = sanitizeDiagnosticText(
    input.output
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .slice(-8)
      .join("\n"),
    300,
  )
  if (input.exitCode === null) {
    return unverifiedRecord(input, "Process terminated without an exit code.")
  }
  const passed = input.exitCode === 0
  const summary = passed ? "Check passed (exit 0)." : `Check failed (exit ${input.exitCode}).`
  return checkRecord(input, {
    outcome: passed ? "passed" : "failed",
    ...(passed ? {} : { reason: `Command exited with code ${input.exitCode}.` }),
    summary: cleanTail || summary,
  })
}

/** Why nothing in the output can be trusted, before its format is looked at. */
function unusableOutputReason(input: ReadCheckOutputInput): string | null {
  if (input.timedOut) {
    return `Check "${input.stepId}" timed out after ${Math.round(input.elapsedMs)} ms.`
  }
  if (input.outputExceeded || Buffer.byteLength(input.output, "utf8") > MAX_CHECK_OUTPUT_BYTES) {
    return `Check "${input.stepId}" exceeded the 4 MiB output cap.`
  }
  if (input.output.includes("\u0000")) {
    return `Check "${input.stepId}" emitted binary NUL bytes.`
  }
  return null
}

/**
 * Parses and enforces host-owned integrity on check & command-review outputs across all three
 * supported wire formats: `ql-check-result/v1`, `sarif-2.1.0`, and `exit-code`.
 */
export function readCheckOutput(input: ReadCheckOutputInput): ComponentCheckRecord {
  const unusable = unusableOutputReason(input)
  if (unusable !== null) return unverifiedRecord(input, unusable)
  if (input.format === "ql-check-result/v1") return readQlCheckResult(input)
  if (input.format === "sarif-2.1.0") return readSarifResult(input)
  return readExitCodeResult(input)
}
