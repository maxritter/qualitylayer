// The test runner: every test file in its own process.
//
// `bun test` runs all files in one process. The validator registers a DOM for
// Mermaid and the component suites register one on purpose; a registered
// happy-dom replaces Request, Response and fetch for whatever file runs next,
// and a DOM library bound to one file's window breaks in the next. Separate
// processes make each file's result independent of the order.

import { cpus } from "node:os"
import { join } from "node:path"
import { discoverTestFiles, knownTimings, parseTestCli, shardFiles } from "./test-args.ts"
import { createRunController, createRunRoot } from "./test-lifecycle.ts"
import { withoutPrivateParts } from "./test-locked.ts"
import { TestRunRecord } from "./test-run-record.ts"
import { noteSourceDrift, prepareTestEnvironment, prepareTestRuntime } from "./test-runtime.ts"
import { retryFailedFiles, summarizeTestOutcomes, writeRunReport } from "./test-summary.ts"
import { sweepStaleRunsAndOrphans } from "./test-sweep.ts"
import { createFileRunner, freeWorkers, type Outcome, reportOutcome } from "./test-worker.ts"
import { isUnlocked } from "./unlocked.ts"

const EXCLUSIVE_FILES = new Set([
  "tests/e2e/agent-host.test.ts",
  "tests/e2e/cross-repo-attribution.test.ts",
  "tests/e2e/resource-budget.test.ts",
  "tests/e2e/serve-stream-close.test.ts",
])

const root = join(import.meta.dir, "..")
const ci = !!process.env.CI && process.env.CI.trim().toLowerCase() !== "false"
const timingsPath = join(import.meta.dir, "test-timings.json")
const parsed = parseTestCli(root, process.argv.slice(2))
const timings = knownTimings(timingsPath)
const expected = (file: string) => timings[file] ?? 10

const { selected: matching, discovered } = await discoverTestFiles(root, parsed.wanted, parsed.all)
if (matching.length === 0) {
  console.error("no test files match")
  process.exit(1)
}
const unlocked = isUnlocked()
const open = unlocked ? null : withoutPrivateParts(root, matching)
if (open !== null)
  console.log(
    `This copy has no encrypted folders, so no complete binary is built and no task can start: ${open.needBinary} selected files that drive a binary, ${open.needEngine} that create or move a task and ${open.privateTests} private files are left out.`,
  )
const selected = open?.files ?? matching

const shardFilesSelected =
  parsed.shard === null
    ? selected
    : shardFiles(selected, parsed.shard.index, parsed.shard.total, expected)
const files = parsed.shardPart
  ? shardFiles(shardFilesSelected, parsed.shardPart.index, parsed.shardPart.total, expected)
  : shardFilesSelected
const shardLabel = parsed.shard ? `${parsed.shard.index}/${parsed.shard.total}` : ""
const partLabel = parsed.shardPart ? `:${parsed.shardPart.index}/${parsed.shardPart.total}` : ""
const fastTier = parsed.wanted.length === 0 && !parsed.all
const slowLeftOut = fastTier ? discovered - selected.length : 0
console.log(
  `Selected ${files.length} test files${parsed.shard ? ` (shard ${shardLabel}${partLabel})` : ""}` +
    (fastTier ? ` · smoke gate; --all adds ${slowLeftOut} regression files` : ""),
)

const snapshot = process.env.QUALITYLAYER_TEST_BINARY
if (snapshot && !(await Bun.file(snapshot).exists())) {
  console.error(
    `QUALITYLAYER_TEST_BINARY does not exist: ${snapshot}; build the supplied snapshot first`,
  )
  process.exit(1)
}
if (files.length === 0) {
  console.log("0 pass, 0 fail across 0 files")
  process.exit(0)
}

sweepStaleRunsAndOrphans()
const runRoot = createRunRoot()
const record = new TestRunRecord(join(root, "dist", "test-runs"), files)
console.log(`Run record: ${record.file}`)
const controller = createRunController(record)

const { privateBinary, trialKey, buildSource } = unlocked
  ? await prepareTestRuntime({ root, runRoot, snapshot, record, controller })
  : { privateBinary: null, trialKey: "", buildSource: undefined }
// The build generates the App's bundles, which the server imports; without it they are made here.
if (!unlocked) await (await import("./ui-bundles.ts")).buildUi(root, false)
if (privateBinary !== null) record.pinRuntime(privateBinary, trialKey)
await noteSourceDrift("after-build", buildSource, record)

const testEnv = await prepareTestEnvironment({
  runRoot,
  privateBinary,
  trialKey,
  buildSource,
  record,
  controller,
})

const outcomes: Outcome[] = []
const exclusiveFiles = files.filter((file) => EXCLUSIVE_FILES.has(file))
const queue = files
  .filter((file) => !EXCLUSIVE_FILES.has(file))
  .sort((a, b) => expected(b) - expected(a) || (a < b ? -1 : 1))
const fileConcurrency = String(
  Math.min(parsed.explicitWorkers ?? 8, Math.max(2, Math.min(8, Math.floor(cpus().length / 2)))),
)
const runFile = createFileRunner({
  root,
  runRoot,
  namePattern: parsed.namePattern,
  fileConcurrency,
  testEnv,
  record,
  controller,
  sealed: !unlocked,
})

const firstWorkers = Math.min(files.length, freeWorkers(0, parsed.explicitWorkers))
console.log(
  `Running with ${firstWorkers} test worker${firstWorkers === 1 ? "" : "s"}` +
    (parsed.explicitWorkers === undefined && firstWorkers < 12 ? ", more as cores free up" : ""),
)
const runStarted = performance.now()
const running = new Set<Promise<void>>()
let mostWorkers = 0
while (queue.length > 0 && !controller.isInterrupted()) {
  while (
    queue.length > 0 &&
    !controller.isInterrupted() &&
    running.size < Math.max(1, freeWorkers(running.size, parsed.explicitWorkers))
  ) {
    const file = queue.shift() as string
    const task: Promise<void> = runFile(file)
      .then((outcome) => {
        outcomes.push(outcome)
        reportOutcome(outcome)
      })
      .finally(() => running.delete(task))
    running.add(task)
  }
  mostWorkers = Math.max(mostWorkers, running.size)
  await Promise.race([...running, Bun.sleep(5000)])
}
await Promise.all(running)
if (mostWorkers > firstWorkers) console.log(`Workers rose to ${mostWorkers} as cores freed up`)
for (const file of exclusiveFiles) {
  if (controller.isInterrupted()) break
  console.log(`\nExclusive process timing: ${file}`)
  const outcome = await runFile(file)
  outcomes.push(outcome)
  reportOutcome(outcome)
}

await retryFailedFiles({
  outcomes,
  exclusiveFiles: EXCLUSIVE_FILES,
  runFile,
  controller,
  ci,
})

const summary = summarizeTestOutcomes({
  outcomes,
  runStarted,
  timings,
  timingsPath,
  writeTimings: parsed.writeTimings,
  ci,
})
await noteSourceDrift("after-tests", buildSource, record)
const reportFile = writeRunReport(root, summary.failed, summary.leakers, {
  pass: summary.pass,
  fail: summary.fail,
  files: outcomes.length,
  wall: summary.wall,
})
if (reportFile !== null) console.log(`Report: ${reportFile}`)
console.log(
  `\n${summary.pass} pass, ${summary.fail} fail across ${outcomes.length} files in ${summary.wall}s`,
)
const passed =
  !controller.isInterrupted() &&
  summary.failed.length === 0 &&
  (summary.allowLeaks || summary.leakers.length === 0)
record.finish(passed)
console.log(`Outcomes: ${record.file}`)
process.exit(controller.isInterrupted() ? 130 : passed ? 0 : 1)
