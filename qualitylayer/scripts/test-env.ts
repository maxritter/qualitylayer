import { mkdirSync } from "node:fs"
import { join } from "node:path"
import type { TestRunRecord } from "./test-run-record.ts"
import type { RuntimeController } from "./test-runtime.ts"
import type { BuildSourceSnapshot } from "./test-source-snapshot.ts"
import { writeTestUiReceipt } from "./test-ui-receipt.ts"
import { withEngine } from "./unlocked.ts"

async function warmWindowsStubs(shared: string): Promise<void> {
  process.env.QUALITYLAYER_TEST_SHARED_DIR = shared
  const began = performance.now()
  try {
    const { warmStandardStubs } = await import("../tests/helpers/fakeExecutable.ts")
    warmStandardStubs()
    console.log(
      `Stand-in programs compiled once for the run: ${Math.round(performance.now() - began)} ms`,
    )
  } catch (cause) {
    console.log(`WARNING: the shared stand-in programs could not be compiled: ${String(cause)}`)
  }
}

function attachGeneratedUiReceipt(
  buildSource: BuildSourceSnapshot,
  runRoot: string,
  testEnv: NodeJS.ProcessEnv,
  record: TestRunRecord,
  controller: RuntimeController,
): void {
  delete testEnv.QUALITYLAYER_TEST_UI_ROOT
  try {
    const receipt = join(runRoot, "generated-ui.json")
    const ui = writeTestUiReceipt(buildSource, receipt)
    if (!ui) return
    testEnv.QUALITYLAYER_TEST_UI_ROOT = ui.uiRoot
    testEnv.QUALITYLAYER_TEST_UI_RECEIPT = receipt
    testEnv.QUALITYLAYER_TEST_SOURCE_DIGEST = ui.sourceDigest
    record.uiAssets(
      ui.sourceDigest,
      ui.moduleSha256,
      ui.assetsDigest,
      Object.keys(ui.assets).length,
    )
    console.log(`Generated UI: ${ui.assetsDigest} · source ${ui.sourceDigest}`)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    record.incompleteBuild("generated_ui_unproven", message, ["src/server/ui-assets.ts"])
    record.finish(false)
    console.error(`INCOMPLETE GENERATED UI: ${message}. No tests ran. Outcomes: ${record.file}`)
    process.exit(controller.isInterrupted() ? 130 : 2)
  }
}

/** One home entitled by a test trial; `tmpRepo` copies its licence files into each fixture's home. */
async function entitledHome(runRoot: string, trialKey: string): Promise<string> {
  const home = join(runRoot, "entitled")
  mkdirSync(home)
  const made = Bun.spawn(["bun", join(import.meta.dir, "build", "entitled-home.ts"), home], {
    env: { ...process.env, QUALITYLAYER_TEST_TRIAL_KEY_FILE: trialKey },
    stdout: "ignore",
    stderr: "inherit",
  })
  if ((await made.exited) !== 0) throw new Error("the entitled test home could not be prepared")
  return join(home, ".qualitylayer")
}

export async function prepareTestEnvironment(options: {
  runRoot: string
  /** Null in a checkout without the encrypted folders: no complete binary can be built there. */
  privateBinary: string | null
  trialKey: string
  buildSource: BuildSourceSnapshot | undefined
  record: TestRunRecord
  controller: RuntimeController
}): Promise<NodeJS.ProcessEnv> {
  const { runRoot, privateBinary, trialKey, buildSource, record, controller } = options
  const testEnv: NodeJS.ProcessEnv = { ...withEngine(process.env), NO_COLOR: "1" }
  for (const key of Object.keys(testEnv)) if (key.startsWith("GIT_")) delete testEnv[key]
  delete testEnv.QUALITYLAYER_TEST_UI_RECEIPT
  delete testEnv.QUALITYLAYER_TEST_SOURCE_DIGEST
  delete testEnv.QL_PRIVATE_COCKPIT_REPORT_DIR
  if (privateBinary === null) delete testEnv.QUALITYLAYER_TEST_BINARY
  else {
    testEnv.QUALITYLAYER_TEST_BINARY = privateBinary
    testEnv.QUALITYLAYER_TEST_TRIAL_KEY_FILE = trialKey
    testEnv.QUALITYLAYER_TEST_ENTITLED_HOME = await entitledHome(runRoot, trialKey)
  }
  const shared = join(runRoot, "shared")
  mkdirSync(shared, { recursive: true })
  testEnv.QUALITYLAYER_TEST_SHARED_DIR = shared
  if (process.platform === "win32") await warmWindowsStubs(shared)
  if (buildSource) attachGeneratedUiReceipt(buildSource, runRoot, testEnv, record, controller)
  return testEnv
}
