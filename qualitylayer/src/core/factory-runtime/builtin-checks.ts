// A suite's built-in checks (`use: project-checks`, the scanners, Qlty …) run on the same runner as
// `qualitylayer done`: this only reads its report, one record per check. What the runner could not
// run is `unavailable` with its reason, never a pass.

import type { ComponentCheckRecord, FactoryBuiltinCheckUse } from "../../factory-contracts.ts"
import type { ScanKind, ScanResult } from "../code-quality/scanners/scan.ts"
import { SCANNER_OF } from "../code-quality/scanners/scan.ts"
import type { DeterministicVerifyReport } from "../verify-deterministic.ts"
import { switchedOff } from "./switched-off.ts"

export type CheckResult = Pick<ComponentCheckRecord, "outcome" | "summary"> &
  Partial<
    Pick<
      ComponentCheckRecord,
      "reason" | "findings" | "findingsDropped" | "durationMs" | "exitCode"
    >
  >

export const SCAN_OF: Partial<Record<FactoryBuiltinCheckUse, ScanKind>> = Object.fromEntries(
  Object.entries(SCANNER_OF).map(([kind, scanner]) => [scanner, kind]),
)

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

/** The end of a command's output: what says why it failed. */
export const outputTail = (output: string, max = 1200) => output.trim().slice(-max)

function projectChecks({ checks }: DeterministicVerifyReport): CheckResult {
  if (checks.length === 0)
    return {
      outcome: "unavailable",
      summary: "No project checks named",
      reason:
        "The Plan names no commands. Add a `**Project checks:** `<command>`` line under `## Checks` in 01-plan.md.",
    }
  const durationMs = checks.reduce((sum, item) => sum + item.elapsedMs, 0)
  const open = checks.filter((item) => !item.passed)
  if (open.length === 0)
    return { outcome: "passed", summary: `${plural(checks.length, "command")} passed`, durationMs }
  const failed = open.filter((item) => item.exitCode !== null)
  const shown = failed.length > 0 ? failed : open
  return {
    outcome: failed.length > 0 ? "failed" : "unverified",
    summary: shown
      .map(
        (item) =>
          `${item.command}: ${item.exitCode === null ? "not run" : `exit ${item.exitCode}`}`,
      )
      .join(" · "),
    reason: shown.map((item) => outputTail(item.output)).join("\n\n") || "No output.",
    exitCode: shown[0]?.exitCode ?? null,
    durationMs,
  }
}

function scan(result: ScanResult | undefined): CheckResult {
  if (!result)
    return { outcome: "unavailable", summary: "Not run", reason: "The scan did not run." }
  const missed = result.notChecked[0]?.reason
  const durationMs = result.elapsedMs
  if (result.findings.length > 0)
    return {
      outcome: "failed",
      summary: plural(result.findings.length, "finding"),
      durationMs,
      findingsDropped: result.more ?? 0,
      findings: result.findings.map((finding) => ({
        id: finding.id,
        file: finding.path,
        startLine: finding.line,
        endLine: finding.endLine ?? finding.line,
        severity: "high" as const,
        classification: "unambiguous" as const,
        message: finding.message,
        ruleId: finding.rule,
      })),
    }
  if (result.state === "clean" || result.state === "findings") {
    const old = result.before?.length ?? 0
    const summary = old === 0 ? "Nothing found" : `Nothing new, ${old} there before`
    return { outcome: "passed", summary, durationMs }
  }
  if (result.state === "not_checked")
    return { outcome: "unavailable", summary: "Not run", reason: missed ?? "The scan did not run." }
  return result.state === "off"
    ? switchedOff("off in Settings")
    : { outcome: "not-needed", summary: "No changed file it reads" }
}

function codeHealth({ qlty }: DeterministicVerifyReport): CheckResult {
  if (qlty.introduced.length > 0)
    return {
      outcome: "failed",
      summary: `${plural(qlty.introduced.length, "finding")} to fix`,
      findings: qlty.introduced.map((finding) => ({
        id: finding.id,
        file: finding.path,
        startLine: finding.line,
        endLine: finding.line,
        severity: "medium" as const,
        classification: "unambiguous" as const,
        message: finding.message,
        ruleId: finding.rule,
      })),
    }
  if (qlty.state === "not_needed")
    return { outcome: "not-needed", summary: "No changed file it reads" }
  if (qlty.state === "off") return switchedOff("off for this run")
  if (qlty.state === "not_checked")
    return {
      outcome: "unavailable",
      summary: "Not run",
      reason: qlty.reason ?? "Qlty did not run.",
    }
  return { outcome: "passed", summary: "Nothing new to fix" }
}

function formalModels({ formal }: DeterministicVerifyReport): CheckResult {
  if (formal.models.length === 0)
    return /not installed/.test(formal.reason ?? "")
      ? { outcome: "unavailable", summary: "Not run", reason: formal.reason }
      : { outcome: "not-needed", summary: "No changed model" }
  const failed = formal.models.filter((model) => !model.passed)
  return failed.length === 0
    ? { outcome: "passed", summary: `${plural(formal.models.length, "model")} passed` }
    : {
        outcome: "failed",
        summary: `${plural(failed.length, "model")} failed`,
        reason: failed.map((model) => outputTail(model.output)).join("\n\n"),
      }
}

/** One built-in check's result, read from the Verify runner's report. */
export function builtinResult(
  use: FactoryBuiltinCheckUse,
  report: DeterministicVerifyReport,
): CheckResult {
  const kind = SCAN_OF[use]
  if (kind) return scan(report.security.find((result) => result.kind === kind))
  if (use === "project-checks") return projectChecks(report)
  if (use === "qlty") return codeHealth(report)
  if (use === "tla-ts") return formalModels(report)
  return report.sonar.status === "configured"
    ? {
        outcome: "unavailable",
        summary: "Not run",
        reason: "Sonar's result is on your Sonar server; QualityLayer does not run it.",
      }
    : { outcome: "not-needed", summary: "No sonar-project.properties" }
}
