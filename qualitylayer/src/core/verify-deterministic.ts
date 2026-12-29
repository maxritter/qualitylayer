// Deterministic 0-token verification: inspects git diff <base>...HEAD + staged/unstaged working
// tree + untracked files, without uncommitted files that are not the task's, then runs approved repo checks, diff-scoped security scanners
// (Betterleaks, OSV-Scanner, zizmor, OpenGrep), diff-scoped Qlty, and optional tla-ts / Sonar.

import { existsSync } from "node:fs"
import { basename, join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { keepCodeHealth } from "./code-health-record.ts"
import { runQualityProcess } from "./code-quality/engine.ts"
import { securityWords, shortReason } from "./code-quality/scanners/not-run.ts"
import type { ScanKind, ScanResult } from "./code-quality/scanners/scan.ts"
import { keepVerifyScans, scanEverywhere } from "./code-quality/scanners/task-scans.ts"
import { type Config, readConfig, securityScansModeOf } from "./config.ts"
import {
  applyTaskParameters,
  scanKindsOf,
  sonarEnabled,
  taskParameters,
} from "./factory/task-settings.ts"
import { secondFiles } from "./git/second-code.ts"
import { type TaskChange, taskChange } from "./git/task-change.ts"
import {
  defaultVerifyBase,
  type WorkingTreeDiffSummary,
  workingTreeDiffSummary,
} from "./git/verify-range.ts"
import { resolveRepo } from "./paths.ts"
import { probe } from "./probe.ts"
import { resolveTask } from "./task/store.ts"
import { type CodeHealthLane, codeHealthEverywhere, codeHealthLane } from "./verify-code-health.ts"
import {
  type DeterministicCheckItem,
  runDeterministicChecks,
} from "./verify-deterministic-checks.ts"

export type { DeterministicCheckItem }

export type DeterministicFormalItem = {
  model: string
  passed: boolean
  exitCode: number | null
  elapsedMs: number
  output: string
}

export type DeterministicVerifyOptions = {
  base?: string
  includeSecurity?: boolean
  /** The scans to run instead of the task's own choice: a factory's suite names them. */
  scanKinds?: readonly ScanKind[]
  includeQlty?: boolean
  includeFormal?: boolean
  includeChecks?: boolean
  commands?: string[]
  timeoutMs?: number
}

export type DeterministicVerifyReport = {
  ok: boolean
  tokensUsed: 0
  elapsedMs: number
  repoRoot: string
  task: string | null
  /** The task's change; with no task, everything changed in the checkout. */
  diff: WorkingTreeDiffSummary &
    Partial<Pick<TaskChange, "others" | "unclear">> & {
      /** Its files in the Plan's other repositories, scanned too; the project's own checks run here alone. */
      second?: string[]
    }
  checks: DeterministicCheckItem[]
  security: ScanResult[]
  qlty: CodeHealthLane
  formal: {
    status: "passed" | "failed" | "skipped"
    models: DeterministicFormalItem[]
    reason?: string
  }
  sonar: {
    status: "configured" | "skipped"
    projectFile?: string
    reason?: string
  }
  summary: string
}

const DEFAULT_CHECK_TIMEOUT_MS = 120_000
const DEFAULT_FORMAL_TIMEOUT_MS = 60_000

async function runFormalModels(
  repoRoot: string,
  allFiles: readonly string[],
  timeoutMs: number,
): Promise<DeterministicVerifyReport["formal"]> {
  const models = allFiles.filter((file) => file.endsWith(".tla.ts"))
  if (models.length === 0) {
    return { status: "skipped", models: [], reason: "no .tla.ts models in diff" }
  }
  const whichCmd = process.platform === "win32" ? ["where", "tla"] : ["which", "tla"]
  const hasTla = (await probe(whichCmd, { cwd: repoRoot, timeoutMs: 3_000 })).status === 0
  if (!hasTla) {
    return { status: "skipped", models: [], reason: "tla-ts CLI (`tla`) not installed on PATH" }
  }
  const results: DeterministicFormalItem[] = []
  for (const model of models) {
    const started = performance.now()
    const out = await runQualityProcess(["tla", model], {
      cwd: repoRoot,
      timeoutMs,
      maxStdoutBytes: 512 * 1024,
      maxStderrBytes: 128 * 1024,
      env: process.env as Record<string, string>,
    })
    const combined = `${out.stdout}\n${out.stderr}`.trim()
    results.push({
      model,
      passed: out.exitCode === 0 && !out.timedOut && !out.unavailable,
      exitCode: out.exitCode,
      elapsedMs: Math.round(performance.now() - started),
      output: combined.slice(-1500),
    })
  }
  return {
    status: results.every((item) => item.passed) ? "passed" : "failed",
    models: results,
  }
}

function detectSonar(repoRoot: string): DeterministicVerifyReport["sonar"] {
  const props = join(repoRoot, "sonar-project.properties")
  if (existsSync(props)) return { status: "configured", projectFile: "sonar-project.properties" }
  return { status: "skipped" }
}

/** The one line on the whole result; `also` names what ran beside these checks. */
export function verifySummary(
  report: Omit<DeterministicVerifyReport, "summary">,
  also: readonly string[] = [],
): string {
  const failedChecks = report.checks.filter((c) => !c.passed).length
  const health = report.qlty
  const parts = [
    `${report.diff.allFiles.length} changed file(s)${report.diff.second ? ` and ${report.diff.second.length} in the Plan's other repositories` : ""}`,
    report.checks.length > 0
      ? `checks ${report.checks.length - failedChecks}/${report.checks.length}`
      : "checks none",
    securityWords(report.security),
    ["clean", "findings"].includes(health.state)
      ? `qlty ${health.introduced.length} new or worsened`
      : health.state === "not_checked"
        ? `qlty not run: ${shortReason(health.reason ?? "unknown")}`
        : `qlty ${health.state.replace("_", " ")}`,
  ]
  if (report.formal.status !== "skipped") parts.push(`formal ${report.formal.status}`)
  parts.push(...also)
  return `${report.ok ? "PASS" : "FAIL"} (0 tokens, ${report.elapsedMs}ms) · ${parts.join(" · ")}`
}

function shouldSkipSecurity(options: DeterministicVerifyOptions, config: Config | null): boolean {
  if (options.includeSecurity === false) return true
  if (options.includeSecurity === true) return false
  return securityScansModeOf(config ?? undefined) === "off"
}

/**
 * Run deterministic 0-token verification over git diff <base>...HEAD + working tree + untracked files.
 * Never auto-commits, never requires commit registration, and burns zero LLM tokens.
 */
export async function runDeterministicVerify(
  ctx: Ctx,
  options: DeterministicVerifyOptions = {},
): Promise<DeterministicVerifyReport> {
  const started = performance.now()
  const repo = await resolveRepo(ctx)
  const repoRoot = repo.ok ? repo.data.root : ctx.env.cwd()
  const task = repo.ok ? await resolveTask(ctx, repo.data).catch(() => null) : null
  const base = options.base ?? (await defaultVerifyBase(ctx, repoRoot, task))
  const diff = task
    ? await taskChange(ctx, task, base, repoRoot)
    : await workingTreeDiffSummary(ctx, repoRoot, base)
  const second = task ? await secondFiles(ctx, task) : []
  const named = second.flatMap(({ root, files }) =>
    files.map((file) => `${basename(root)}/${file}`),
  )
  const params = await taskParameters(ctx, task).catch(() => ({}))
  const settings = await readConfig(ctx).catch(() => null)
  const config = settings && applyTaskParameters(settings, params)
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS

  const securityOff = shouldSkipSecurity(options, config)
  const scans =
    options.scanKinds ?? scanKindsOf(params, settings ? securityScansModeOf(settings) : undefined)
  const [checks, security, qlty, formal] = await Promise.all([
    runDeterministicChecks(ctx, repoRoot, task, options, timeoutMs),
    securityOff
      ? Promise.resolve<ScanResult[]>([])
      : scanEverywhere(ctx, { root: repoRoot, paths: diff.allFiles, base: diff.base }, second, {
          off: false,
          advisories: config?.securityScans.advisories ?? "online",
          ...(scans ? { only: scans } : {}),
        }),
    options.includeQlty === false
      ? Promise.resolve(codeHealthLane("off"))
      : codeHealthEverywhere(ctx, repoRoot, diff, second),
    options.includeFormal === false
      ? Promise.resolve<DeterministicVerifyReport["formal"]>({
          status: "skipped",
          models: [],
          reason: "disabled by --no-formal",
        })
      : runFormalModels(repoRoot, diff.allFiles, DEFAULT_FORMAL_TIMEOUT_MS),
  ])

  if (task?.stage === "verify" && !securityOff) await keepVerifyScans(ctx, task, security)
  if (task?.stage === "verify" && options.includeQlty !== false)
    await keepCodeHealth(ctx, task, qlty)
  const checksOk = checks.every((item) => item.passed)
  const securityOk = security.every((scan) => scan.findings.length === 0)
  const formalOk = formal.status !== "failed"
  const sonar = sonarEnabled(params)
    ? detectSonar(repoRoot)
    : { status: "skipped" as const, reason: "SonarQube is off for this task." }

  const partial: Omit<DeterministicVerifyReport, "summary"> = {
    ok: checksOk && securityOk && formalOk && qlty.introduced.length === 0,
    tokensUsed: 0,
    elapsedMs: Math.round(performance.now() - started),
    repoRoot,
    task: task?.slug ?? null,
    diff: named.length > 0 ? { ...diff, second: named } : diff,
    checks,
    security,
    qlty,
    formal,
    sonar,
  }
  return { ...partial, summary: verifySummary(partial) }
}
