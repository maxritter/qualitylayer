// `quality check`, `quality metrics`, and `quality lint` argument parsing and report formatting.

import { resolve } from "node:path"
import { checkProjectQuality, type QualityMode } from "../../core/code-quality/project.ts"
import { runRatchet } from "../../core/code-quality/ratchet.ts"
import { ownValue } from "../../core/own-value.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { changedFiles, changedSince } from "./quality-scan.ts"

export const qualityCheckUsage =
  "qualitylayer quality check [paths... | --since <rev>] [--all] [--duplication] [--fail-on-new] [--json] | check --ratchet [--update] [--json]"

function qualityModeOf(verb: string, duplication: boolean): QualityMode {
  if (verb === "metrics") return "metrics"
  if (verb === "lint") return "lint"
  return duplication ? "duplication" : "structure"
}

function findingCounts(findings: Awaited<ReturnType<typeof checkProjectQuality>>["findings"]): {
  total: number
  new: number
  worsened: number
  known: number
  acknowledged: number
} {
  const counts = { total: findings.length, new: 0, worsened: 0, known: 0, acknowledged: 0 }
  for (const finding of findings) counts[finding.state]++
  return counts
}

function formatQualityReport(
  report: Awaited<ReturnType<typeof checkProjectQuality>>,
  failOnNew: boolean,
  noFilesReason?: string,
): Result<unknown> {
  if (failOnNew && report.status === "disabled")
    return err({
      code: "open_failed",
      message:
        "Code-health checks are disabled for this project; run qualitylayer quality on before using --fail-on-new",
    })
  if (!["complete", "disabled", "no_files"].includes(report.status))
    return err({
      code: "open_failed",
      message: `Code health was not checked: ${report.reason ?? report.status}`,
    })
  const unreviewed = report.findings.filter((finding) => finding.state !== "acknowledged")
  if (failOnNew && unreviewed.length)
    return err({
      code: "validation_failed",
      message: `${unreviewed.length} code-health findings require review`,
      errors: unreviewed.map((finding) => ({
        line: finding.line,
        rule: finding.rule,
        message: `${finding.path}: ${finding.message} (${finding.id})`,
        fix_hint: "Fix the finding, or acknowledge a Qlty misreading with --false-positive",
        severity: "error" as const,
      })),
    })
  const enriched =
    report.status === "no_files" && report.reason === undefined && noFilesReason !== undefined
      ? { ...report, reason: noFilesReason }
      : report
  return ok({ ...enriched, needsReview: unreviewed.length, counts: findingCounts(report.findings) })
}

type ParsedCheckArgs = {
  all: boolean
  duplication: boolean
  failOnNew: boolean
  ratchet: boolean
  update: boolean
  since?: string
  paths: string[]
}

const CHECK_BOOL_FLAGS: Record<string, "all" | "duplication" | "failOnNew" | "ratchet" | "update"> =
  {
    "--all": "all",
    "--duplication": "duplication",
    "--fail-on-new": "failOnNew",
    "--ratchet": "ratchet",
    "--update": "update",
  }

function isValidCheckCombo(verb: string, parsed: ParsedCheckArgs): boolean {
  if (parsed.ratchet) {
    const { all, duplication, failOnNew, since, paths } = parsed
    const others = [all, duplication, failOnNew, since !== undefined, paths.length > 0]
    return verb === "check" && !others.includes(true)
  }
  if (parsed.update) return false
  if (verb !== "check" && (parsed.duplication || parsed.failOnNew)) return false
  if (parsed.all && (parsed.paths.length > 0 || parsed.since !== undefined)) return false
  return parsed.since === undefined || parsed.paths.length === 0
}

function parseCheckArgs(verb: string, rest: string[]): ParsedCheckArgs | null {
  const parsed: ParsedCheckArgs = {
    all: false,
    duplication: false,
    failOnNew: false,
    ratchet: false,
    update: false,
    paths: [],
  }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string
    const flag = ownValue(CHECK_BOOL_FLAGS, arg)
    if (flag !== undefined) {
      parsed[flag] = true
    } else if (arg === "--since") {
      const value = rest[++i]
      if (value === undefined) return null
      parsed.since = value
    } else if (arg.startsWith("-")) {
      return null
    } else {
      parsed.paths.push(arg)
    }
  }
  return isValidCheckCombo(verb, parsed) ? parsed : null
}

// Explicit paths are relative to the shell. Git inventory paths are already
// relative to the repository. Hand capture exactly the paths that passed validation.
async function explicitPaths(ctx: Ctx, paths: string[]) {
  const cwd = ctx.env.cwd()
  const missing: string[] = []
  const resolved: string[] = []
  for (const path of paths) {
    const full = resolve(cwd, path)
    const exists = ctx.fs.lstat ? (await ctx.fs.lstat(full)) !== null : await ctx.fs.exists(full)
    if (!exists) missing.push(path)
    else resolved.push(full)
  }
  return { missing, resolved }
}

function noFilesHint(parsed: ParsedCheckArgs): string {
  if (parsed.all) return "No supported source files found in this repository."
  if (parsed.since !== undefined)
    return `No supported source files changed since ${parsed.since}; pass explicit paths or --all.`
  if (parsed.paths.length > 0)
    return "No supported source files found in the given paths; pass source files, --since <rev>, or --all."
  return "No uncommitted changes found; pass paths, --since <rev>, or --all."
}

/** The whole repository against its committed baseline; a rule with more findings fails. */
async function ratchetCommand(ctx: Ctx, update: boolean): Promise<Result<unknown>> {
  const report = await runRatchet(ctx, { update })
  if (report.status !== "grew") return { ok: true, data: report, terminalText: report.message }
  return err({
    code: "validation_failed",
    message: report.message,
    errors: report.grew.map(({ rule, baseline, now }) => ({
      line: 1,
      rule,
      message: `${rule}: ${now} findings, baseline ${baseline}`,
      fix_hint: "Fix the findings the change added; the baseline only moves down",
      severity: "error" as const,
    })),
  })
}

export async function checkModeCommand(
  ctx: Ctx,
  verb: string,
  rest: string[],
  options: { usage: string; scan?: typeof checkProjectQuality },
): Promise<Result<unknown>> {
  const parsed = parseCheckArgs(verb, rest)
  if (parsed === null) return err({ code: "bad_args", message: options.usage })
  if (parsed.ratchet) return ratchetCommand(ctx, parsed.update)
  const { missing, resolved } = await explicitPaths(ctx, parsed.paths)
  if (missing.length > 0)
    return err({
      code: "bad_args",
      message:
        missing.length === 1
          ? `Path does not exist: ${missing[0]}`
          : `Paths do not exist: ${missing.join(", ")}`,
    })
  const scope = parsed.all
    ? { all: true, paths: ["."], timeoutMs: 120_000 }
    : parsed.since !== undefined
      ? { paths: await changedSince(ctx, parsed.since), since: parsed.since, timeoutMs: 15_000 }
      : { paths: resolved.length ? resolved : await changedFiles(ctx), timeoutMs: 15_000 }
  const report = await (options.scan ?? checkProjectQuality)(ctx, {
    ...scope,
    mode: qualityModeOf(verb, parsed.duplication),
  })
  return formatQualityReport(report, parsed.failOnNew, noFilesHint(parsed))
}
