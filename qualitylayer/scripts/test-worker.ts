import { existsSync, readdirSync, rmSync } from "node:fs"
import { cpus, loadavg } from "node:os"
import { join } from "node:path"
import { withTemp } from "./test-lifecycle.ts"
import { PRIVATE_TESTS } from "./test-locked.ts"
import { testCount } from "./test-output.ts"
import { endProcesses, processesInAsync, type Stray } from "./test-reaper.ts"
import type { TestRunRecord } from "./test-run-record.ts"
import type { RuntimeController } from "./test-runtime.ts"

export type Outcome = {
  file: string
  code: number
  signal?: string
  output: string
  pass: number
  fail: number
  seconds: number
  leaked: string[]
  strays: Stray[]
}

const IGNORED_LEAK_NAMES = new Set(["node-compile-cache"])
const IGNORED_LEAK_PREFIXES = [
  "com.google.Chrome.",
  "org.chromium.Chromium.",
  "ql-test-chrome-",
  "ql-fake-exe-",
  "appimage_extracted_",
]

const ignoredLeak = (name: string) =>
  IGNORED_LEAK_NAMES.has(name) || IGNORED_LEAK_PREFIXES.some((prefix) => name.startsWith(prefix))

function describeLeak(folder: string): (name: string) => string {
  return (name) => {
    try {
      const inside = readdirSync(join(folder, name)).slice(0, 4)
      return inside.length === 0 ? name : `${name} [${inside.join(", ")}]`
    } catch {
      return name
    }
  }
}

async function removeTestFolder(folder: string): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(folder, { recursive: true, force: true })
      return null
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown"
      if ((code !== "EPERM" && code !== "EBUSY") || attempt >= 5)
        return `temp cleanup failed: ${code}`
      await Bun.sleep(100)
    }
  }
}

export function freeWorkers(running: number, explicitWorkers: number | undefined): number {
  if (explicitWorkers !== undefined) return explicitWorkers
  const cores = cpus().length
  if (process.platform === "win32") return Math.max(1, Math.min(2, cores - 1))
  if (cores <= 8) return Math.max(1, Math.min(4, cores - 1))
  const others = Math.max(0, (loadavg()[0] ?? 0) - running)
  return Math.max(2, Math.min(12, Math.floor((cores * 2) / 3), Math.floor(cores - others)))
}

export function failureText(outcome: Pick<Outcome, "code" | "signal" | "output">): string {
  const ended = `exit ${outcome.code}${outcome.signal ? ` · signal ${outcome.signal}` : ""}`
  const output = outcome.output.trim()
  return output === "" ? `${ended} · no output` : `${ended}\n${output}`
}

export function leftBehind(o: Outcome): string {
  return [
    ...o.leaked,
    ...o.strays.map((p) => `running: ${p.command.split(" ").slice(0, 3).join(" ")}`),
  ].join(", ")
}

export function reportOutcome(outcome: Outcome, lead = outcome.code === 0 ? "ok  " : "FAIL"): void {
  const { file, leaked, code } = outcome
  console.log(
    `${lead}  ${file}  (${outcome.pass} pass, ${outcome.fail} fail, ${outcome.seconds.toFixed(1)}s)`,
  )
  if (leaked.length > 0)
    console.log(`LEAK  ${file}  left ${leaked.length} in its temp folder: ${leaked.join(", ")}`)
  if (outcome.strays.length > 0)
    console.log(
      `LEAK  ${file}  left ${outcome.strays.length} running, now ended: ${outcome.strays.map((p) => p.command.split(" ").slice(0, 3).join(" ")).join(", ")}`,
    )
  if (code !== 0 || process.env.FOCUS_TESTS)
    console.log(`\n──── ${file} ────\n${failureText(outcome)}`)
}

export function createFileRunner(options: {
  root: string
  runRoot: string
  namePattern: string | null
  fileConcurrency: string
  testEnv: NodeJS.ProcessEnv
  record: TestRunRecord
  controller: RuntimeController
  /** A copy without the encrypted folders: no build of its own. */
  sealed: boolean
}) {
  const { root, runRoot, namePattern, fileConcurrency, testEnv, record, controller, sealed } =
    options
  let startedFiles = 0
  return async function runFile(file: string): Promise<Outcome> {
    const tempFolder = join(runRoot, "f", String(++startedFiles))
    // The one limit a test has: it only ends a hang. A test that names a shorter one goes red on a slow
    // machine with nothing wrong. A program starts several times slower on a Windows runner.
    const timeout = process.platform === "win32" ? "600000" : "180000"
    const pattern = namePattern === null ? [] : ["--test-name-pattern", namePattern]
    const reportDirectory = process.env.QL_PRIVATE_COCKPIT_REPORT_DIR
    const cockpitReport =
      file === "tests/e2e/cockpit-gate.test.ts" && reportDirectory
        ? join(reportDirectory, `${record.id}.xml`)
        : null
    if (cockpitReport) rmSync(cockpitReport, { force: true })
    const started = performance.now()
    const proc = Bun.spawn(
      [
        "bun",
        "test",
        "--timeout",
        timeout,
        "--max-concurrency",
        fileConcurrency,
        ...pattern,
        // The private tests ask the real licence part; every other test gets the readable one. The
        // workflow engine is the real one for all of them (test-env.ts), where this checkout has it.
        ...(file.startsWith(PRIVATE_TESTS) ? ["--conditions=licensed"] : []),
        ...(cockpitReport ? ["--reporter=junit", "--reporter-outfile", cockpitReport] : []),
        // The App's bundles come from this run's build; a copy that cannot build has them in place.
        ...(sealed ? [] : ["--preload", join(root, "scripts/test-ui-preload.ts")]),
        `./${file}`,
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe", env: withTemp(testEnv, tempFolder) },
    )
    controller.own(proc, tempFolder)
    record.start(file, proc.pid)
    const [out, errText, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strips the ANSI colour codes bun test always writes
    const output = `${out}${errText}`.replace(/\x1b\[[0-9;]*m/g, "")
    let strays: Stray[] = []
    let inventoryError: string | undefined
    try {
      strays = endProcesses(await processesInAsync(tempFolder))
    } catch (cause) {
      inventoryError = String(cause)
    }
    const leaked = existsSync(tempFolder)
      ? readdirSync(tempFolder)
          .filter((name) => !ignoredLeak(name))
          .sort()
          .map(describeLeak(tempFolder))
      : []
    const retainedOutput =
      code !== 0 || controller.isInterrupted() ? record.retainLedgers(tempFolder, output) : output
    const cleanupError = await removeTestFolder(tempFolder)
    if (cleanupError) leaked.push(cleanupError)
    controller.children.delete(proc)
    const result: Outcome = {
      file,
      leaked,
      strays,
      code: code === 0 && (cleanupError || inventoryError) ? 1 : code,
      ...(proc.signalCode ? { signal: String(proc.signalCode) } : {}),
      output: [retainedOutput, cleanupError, inventoryError].filter(Boolean).join("\n"),
      pass: testCount(output, "pass"),
      fail: testCount(output, "fail"),
      seconds: (performance.now() - started) / 1000,
    }
    record.result(result)
    return result
  }
}
