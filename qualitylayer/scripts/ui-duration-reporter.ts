import { relative, sep } from "node:path"
import type { FullConfig, FullResult, Reporter, Suite, TestResult } from "@playwright/test/reporter"
import { writeUiHistoryReport } from "./ui-history-reporter.ts"

const PROJECTS = new Set(["desktop", "desktop-webkit"])
const MAX_ROWS = 128
const MAX_ATTEMPTS = 20_000
type DurationCase = {
  location: { file: string }
  parent: { project(): { name: string } | undefined }
}
type Row = {
  file: string
  project: string
  attempts: number
  retryAttempts: number
  testDurationMs: number
  maxAttemptMs: number
}

const SPEC_FILE = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.spec\.[cm]?[jt]sx?$/
const MAX_DURATION_MS = Number.MAX_SAFE_INTEGER / MAX_ATTEMPTS

function isValidSpecTarget(root: string, file: string, project: string): boolean {
  return Boolean(root) && file.length <= 140 && SPEC_FILE.test(file) && PROJECTS.has(project)
}

function isValidResultTiming(result: Pick<TestResult, "duration" | "retry">): boolean {
  const validDuration =
    Number.isFinite(result.duration) && result.duration >= 0 && result.duration <= MAX_DURATION_MS
  const validRetry = Number.isSafeInteger(result.retry) && result.retry >= 0
  return validDuration && validRetry
}

/** Timing metadata only; the GitHub reporter retains the actual test verdicts. */
export default class UiDurationReporter implements Reporter {
  private root = ""
  private shard: FullConfig["shard"] = null
  private rows = new Map<string, Row>()
  private attempts = 0
  private omittedAttempts = 0
  private suite?: Suite
  private write: (line: string) => void

  constructor(options: { writeLine?: (line: string) => void } = {}) {
    this.write = options.writeLine ?? console.log
  }

  onBegin(config: Pick<FullConfig, "rootDir" | "shard">, suite?: Suite) {
    this.root = config.rootDir
    this.shard = config.shard
    this.suite = suite
  }

  onTestEnd(test: DurationCase, result: Pick<TestResult, "duration" | "retry">) {
    const file = relative(this.root, test.location.file).split(sep).join("/")
    const project = test.parent.project()?.name ?? ""
    if (
      !isValidSpecTarget(this.root, file, project) ||
      !isValidResultTiming(result) ||
      this.attempts >= MAX_ATTEMPTS
    ) {
      this.omittedAttempts++
      return
    }
    const key = `${project}/${file}`
    const current = this.rows.get(key)
    if (!current && this.rows.size >= MAX_ROWS) {
      this.omittedAttempts++
      return
    }
    const row = current ?? {
      file: `tests/frontend/${file}`,
      project,
      attempts: 0,
      retryAttempts: 0,
      testDurationMs: 0,
      maxAttemptMs: 0,
    }
    const duration = Math.round(result.duration)
    row.attempts++
    row.retryAttempts += result.retry > 0 ? 1 : 0
    row.testDurationMs += duration
    row.maxAttemptMs = Math.max(row.maxAttemptMs, duration)
    this.attempts++
    this.rows.set(key, row)
  }

  onEnd(result: Pick<FullResult, "duration">) {
    this.write(
      `QL_UI_DURATION_SUMMARY ${JSON.stringify({
        version: 1,
        shard: this.shard,
        attempts: this.attempts,
        omittedAttempts: this.omittedAttempts,
        files: this.rows.size,
        runDurationMs: Number.isFinite(result.duration) ? Math.round(result.duration) : null,
      })}`,
    )
    for (const row of [...this.rows.values()].sort(
      (a, b) =>
        b.testDurationMs - a.testDurationMs ||
        a.file.localeCompare(b.file) ||
        a.project.localeCompare(b.project),
    ))
      this.write(`QL_UI_FILE_DURATION ${JSON.stringify(row)}`)
    const historyReports = process.env.QL_PRIVATE_HISTORY_REPORT_DIR
    if (historyReports && this.suite) return writeUiHistoryReport(this.suite, historyReports)
  }
}
