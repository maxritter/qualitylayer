import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RuntimeController } from "./test-runtime.ts"
import { failureText, leftBehind, type Outcome, reportOutcome } from "./test-worker.ts"

export function writeRunReport(
  root: string,
  failedFiles: Outcome[],
  leaking: Outcome[],
  totals: { pass: number; fail: number; files: number; wall: string },
): string | null {
  try {
    const dir = join(root, "dist", "test-runs")
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.log`)
    const body = [
      `${totals.pass} pass, ${totals.fail} fail across ${totals.files} files in ${totals.wall}s`,
      ...failedFiles.map((o) => `\n──── FAIL ${o.file} ────\n${failureText(o)}`),
      ...leaking.map((o) => `\nLEAK ${o.file}: ${leftBehind(o)}`),
    ].join("\n")
    writeFileSync(file, `${body}\n`)
    const old = readdirSync(dir)
      .filter((name) => name.endsWith(".log"))
      .sort()
      .slice(0, -10)
    for (const name of old) rmSync(join(dir, name), { force: true })
    return file
  } catch {
    return null
  }
}

function recordFlakyPass(file: string, flaky: string[]): void {
  flaky.push(file)
  if (process.env.GITHUB_ACTIONS)
    console.log(`::warning title=Flaky test file::${file} failed once and passed on retry`)
}

export async function retryFailedFiles(options: {
  outcomes: Outcome[]
  exclusiveFiles: ReadonlySet<string>
  runFile: (file: string) => Promise<Outcome>
  controller: RuntimeController
  ci: boolean
}): Promise<void> {
  const { outcomes, exclusiveFiles, runFile, controller, ci } = options
  const retries = process.env.QUALITYLAYER_TEST_RETRIES ?? (ci ? "1" : "0")
  if (retries !== "1" || controller.isInterrupted()) return
  const flaky: string[] = []
  for (const [at, first] of outcomes.entries()) {
    if (controller.isInterrupted()) break
    if (first.code === 0 || exclusiveFiles.has(first.file)) continue
    console.log(`\nRETRY  ${first.file}`)
    const second = await runFile(first.file)
    reportOutcome(second, second.code === 0 ? "FLAKY" : "FAIL")
    if (second.code !== 0) continue
    outcomes[at] = second
    recordFlakyPass(first.file, flaky)
  }
  if (flaky.length > 0) console.log(`\nFlaky (passed on retry): ${flaky.join(", ")}`)
}

function writeUpdatedTimings(
  outcomes: Outcome[],
  timings: Record<string, number>,
  timingsPath: string,
): void {
  const next = { ...timings }
  for (const o of outcomes)
    if (o.code === 0 && o.pass > 0 && o.fail === 0) next[o.file] = Math.round(o.seconds * 10) / 10
  const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)))
  writeFileSync(timingsPath, `${JSON.stringify(sorted, null, 2)}\n`)
  console.log(`Wrote ${timingsPath}`)
}

function logLeakers(leakers: Outcome[], allowLeaks: boolean): void {
  if (leakers.length === 0) return
  const count = leakers.reduce((sum, o) => sum + o.leaked.length + o.strays.length, 0)
  if (allowLeaks && process.env.GITHUB_ACTIONS)
    console.log(
      `::warning title=Leaked temp files::${count} entries left by ${leakers.length} files`,
    )
  console.log(
    `\n${allowLeaks ? "WARNING" : "FAIL"}: ${count} temp entries and processes left behind by ${leakers.length} test files (removed and ended). ` +
      "Make each file remove what it creates (afterEach/afterAll/finally, tests/helpers/tmpRepo.ts):",
  )
  for (const o of leakers) console.log(`  ${o.file}: ${leftBehind(o)}`)
}

export function summarizeTestOutcomes(options: {
  outcomes: Outcome[]
  runStarted: number
  timings: Record<string, number>
  timingsPath: string
  writeTimings: boolean
  ci: boolean
}) {
  const { outcomes, runStarted, timings, timingsPath, writeTimings, ci } = options
  const failed = outcomes.filter((o) => o.code !== 0)
  const pass = outcomes.reduce((sum, o) => sum + o.pass, 0)
  const fail = outcomes.reduce((sum, o) => sum + o.fail, 0)
  const wall = ((performance.now() - runStarted) / 1000).toFixed(0)
  const slowest = [...outcomes].sort((a, b) => b.seconds - a.seconds).slice(0, 5)
  console.log(`\nSlowest: ${slowest.map((o) => `${o.file} ${o.seconds.toFixed(0)}s`).join(", ")}`)
  const serial = outcomes.reduce((sum, o) => sum + o.seconds, 0)
  console.log(`Test work: ${(serial / 60).toFixed(1)} min across all workers`)
  if (writeTimings) writeUpdatedTimings(outcomes, timings, timingsPath)
  const leakers = outcomes.filter((o) => o.leaked.length > 0 || o.strays.length > 0)
  const allowLeaks =
    process.env.QUALITYLAYER_TEST_ALLOW_LEAKS === "1" ||
    (ci && process.env.QUALITYLAYER_TEST_ALLOW_LEAKS !== "0")
  logLeakers(leakers, allowLeaks)
  if (failed.length > 0) {
    console.log(`\nFailed files (${failed.length}):`)
    for (const o of failed) console.log(`  ${o.file} (${o.fail} fail)`)
  }
  return { failed, leakers, allowLeaks, pass, fail, wall }
}
