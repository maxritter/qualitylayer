import { resolve } from "node:path"
import {
  acknowledgeQuality,
  checkProjectQuality,
  pruneQualityProjects,
  type QualityMode,
  QualityStoreFullError,
  qualityProject,
  qualityStatus,
  setQualityEnabled,
} from "../../core/code-quality/project.ts"
import { SCANNERS } from "../../core/code-quality/scanners/registry.ts"
import type { scanChanges } from "../../core/code-quality/scanners/scan.ts"
import { ensureScanners } from "../../core/code-quality/scanners/setup.ts"
import { ensureQualityTool } from "../../core/code-quality/setup.ts"
import { lastSetup, logSetup, setupToolLine } from "../../core/code-quality/setup-log.ts"
import { recordQualityToolSetup, recordScannerSetups } from "../../core/install/install.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { changedFiles, changedSince, scanCommand } from "./quality-scan.ts"

export const qualityCheckUsage =
  "qualitylayer quality check [paths... | --since <rev>] [--all] [--duplication] [--fail-on-new] [--json]"

export const qualityScanUsage =
  "qualitylayer quality scan [paths... | --since <rev>] [--secrets] [--dependencies] [--workflows] [--code] [--local]"

const USAGE = `usage: qualitylayer quality setup | status | on | off [--json]
${qualityCheckUsage}
${qualityScanUsage} [--json]
qualitylayer quality metrics | lint [paths... | --since <rev>] [--all] [--json]
qualitylayer quality acknowledge <finding-id> --reason "<specific review reason>" [--json]
qualitylayer quality prune [--keep <n>] [--json]
Checks use the working files unless paths, --since <rev>, or --all are given. Existing project lint/test commands remain required.`

export type QualityCommandDependencies = {
  scanChanges?: typeof scanChanges
  setup?: typeof ensureQualityTool
  recordSetup?: typeof recordQualityToolSetup
  scanners?: typeof ensureScanners
  recordScanners?: typeof recordScannerSetups
  scan?: typeof checkProjectQuality
}

/**
 * `quality setup`: Qlty and each security scanner are installed independently, so one that fails
 * (a download, an antivirus holding a file) never keeps the others away. The command succeeds only
 * when Qlty and every scanner with a build here are ready and recorded; otherwise its message names
 * each tool's result. A scanner with no build here leaves only its scan not checked.
 */
async function setupCommand(
  ctx: Ctx,
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown>> {
  const setup = await (dependencies.setup ?? ensureQualityTool)(ctx)
  const recorded =
    setup.status === "ready"
      ? await (dependencies.recordSetup ?? recordQualityToolSetup)(ctx, setup)
      : null
  const scanners = await (dependencies.scanners ?? ensureScanners)(ctx)
  const kept = await (dependencies.recordScanners ?? recordScannerSetups)(ctx, scanners)
  const line = setupToolLine
  const qlty =
    recorded !== null && !recorded.ok
      ? `Qlty ${setup.version} not recorded: ${recorded.error.message}`
      : line("Qlty", setup)
  const notKept = kept.ok ? [] : [`scanners not recorded: ${kept.error.message}`]
  const tools = [
    qlty,
    ...scanners.map((scanner) => line(SCANNERS[scanner.id].name, scanner)),
    ...notKept,
  ]
  const complete =
    setup.status === "ready" &&
    recorded?.ok === true &&
    kept.ok &&
    scanners.every((scanner) => scanner.status !== "failed")
  await logSetup(ctx, {
    at: new Date(ctx.clock.now()).toISOString(),
    complete,
    tools,
    // What kept the setup from being complete; a scanner with no build here is no failure.
    failed: [
      ...(setup.status === "ready" && recorded?.ok === true ? [] : [qlty]),
      ...scanners
        .filter((scanner) => scanner.status === "failed")
        .map((scanner) => line(SCANNERS[scanner.id].name, scanner)),
      ...notKept,
    ],
  })
  if (!complete)
    return err({ code: "open_failed", message: `Quality setup incomplete: ${tools.join("; ")}` })
  return ok({ ...setup, scanners })
}

async function acknowledgeCommand(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  const [id, flag, reason] = rest
  if (rest.length !== 3 || flag !== "--reason" || id === undefined || reason === undefined)
    return err({ code: "bad_args", message: USAGE })
  await acknowledgeQuality(ctx, id, reason, { changed: () => changedFiles(ctx) })
  return ok({ id, acknowledged: true, reason })
}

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
        fix_hint:
          "Inspect the source, fix relevant findings or acknowledge a specific reviewed reason",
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
  since?: string
  paths: string[]
}

function parseCheckArgs(verb: string, rest: string[]): ParsedCheckArgs | null {
  let all = false
  let duplication = false
  let failOnNew = false
  let since: string | undefined
  const paths: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string
    if (arg === "--all") all = true
    else if (arg === "--duplication") duplication = true
    else if (arg === "--fail-on-new") failOnNew = true
    else if (arg === "--since") {
      const value = rest[++i]
      if (value === undefined) return null
      since = value
    } else if (arg.startsWith("-")) return null
    else paths.push(arg)
  }
  if (verb !== "check" && (duplication || failOnNew)) return null
  if (all && (paths.length > 0 || since !== undefined)) return null
  if (since !== undefined && paths.length > 0) return null
  return { all, duplication, failOnNew, since, paths }
}

async function findMissingPaths(ctx: Ctx, paths: string[]): Promise<string[]> {
  const cwd = ctx.env.cwd()
  const missing: string[] = []
  for (const path of paths) {
    const full = resolve(cwd, path)
    const exists = ctx.fs.lstat ? (await ctx.fs.lstat(full)) !== null : await ctx.fs.exists(full)
    if (!exists) missing.push(path)
  }
  return missing
}

function noFilesHint(parsed: ParsedCheckArgs): string {
  if (parsed.all) return "No supported source files found in this repository."
  if (parsed.since !== undefined)
    return `No supported source files changed since ${parsed.since}; pass explicit paths or --all.`
  if (parsed.paths.length > 0)
    return "No supported source files found in the given paths; pass source files, --since <rev>, or --all."
  return "No uncommitted changes found; pass paths, --since <rev>, or --all."
}

async function checkModeCommand(
  ctx: Ctx,
  verb: string,
  rest: string[],
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown>> {
  const parsed = parseCheckArgs(verb, rest)
  if (parsed === null) return err({ code: "bad_args", message: USAGE })
  if (parsed.paths.length > 0) {
    const missing = await findMissingPaths(ctx, parsed.paths)
    if (missing.length > 0)
      return err({
        code: "bad_args",
        message:
          missing.length === 1
            ? `Path does not exist: ${missing[0]}`
            : `Paths do not exist: ${missing.join(", ")}`,
      })
  }
  const scope = parsed.all
    ? { all: true, paths: ["."], timeoutMs: 120_000 }
    : parsed.since !== undefined
      ? { paths: await changedSince(ctx, parsed.since), timeoutMs: 15_000 }
      : { paths: parsed.paths.length ? parsed.paths : await changedFiles(ctx), timeoutMs: 15_000 }
  const report = await (dependencies.scan ?? checkProjectQuality)(ctx, {
    ...scope,
    mode: qualityModeOf(verb, parsed.duplication),
  })
  return formatQualityReport(report, parsed.failOnNew, noFilesHint(parsed))
}

async function dispatchSimpleVerb(
  ctx: Ctx,
  verb: string,
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown> | null> {
  if (verb === "status") return ok({ ...(await qualityStatus(ctx)), setup: await lastSetup(ctx) })
  if (verb === "setup") return setupCommand(ctx, dependencies)
  if (verb === "on" || verb === "off") {
    await setQualityEnabled(ctx, verb === "on")
    return ok({ enabled: verb === "on", project: ctx.env.cwd() })
  }
  return null
}

async function pruneCommand(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  let keep: number | undefined
  if (rest.length === 2 && rest[0] === "--keep") {
    const parsed = Number(rest[1])
    if (!Number.isSafeInteger(parsed) || parsed < 0)
      return err({ code: "bad_args", message: "--keep must be a non-negative integer" })
    keep = parsed
  } else if (rest.length > 0) {
    return err({ code: "bad_args", message: USAGE })
  }
  const current = await qualityProject(ctx, { inspect: true }).catch(() => null)
  return ok(await pruneQualityProjects(ctx, { keep, excludeId: current?.id }))
}

async function dispatchQuality(
  ctx: Ctx,
  verb: string,
  rest: string[],
  dependencies: QualityCommandDependencies,
): Promise<Result<unknown>> {
  const simple = rest.length === 0 ? await dispatchSimpleVerb(ctx, verb, dependencies) : null
  if (simple !== null) return simple
  const handlers: Record<string, () => Promise<Result<unknown>>> = {
    prune: () => pruneCommand(ctx, rest),
    acknowledge: () => acknowledgeCommand(ctx, rest),
    scan: () => scanCommand(ctx, rest, USAGE, dependencies.scanChanges),
    check: () => checkModeCommand(ctx, verb, rest, dependencies),
    metrics: () => checkModeCommand(ctx, verb, rest, dependencies),
    lint: () => checkModeCommand(ctx, verb, rest, dependencies),
  }
  const handler = handlers[verb]
  return handler ? handler() : err({ code: "bad_args", message: USAGE })
}

export async function qualityCmd(
  ctx: Ctx,
  args: string[],
  dependencies: QualityCommandDependencies = {},
): Promise<Result<unknown>> {
  const [verb = "status", ...rest] = args
  try {
    return await dispatchQuality(ctx, verb, rest, dependencies)
  } catch (error) {
    return err({
      code: error instanceof QualityStoreFullError ? "open_failed" : "bad_args",
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
