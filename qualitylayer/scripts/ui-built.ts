// UI checks use one private compiled server, or the exact candidate the caller supplies.
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { endProcesses, orphans } from "./test-reaper.ts"
import { sweepOldResults } from "./test-sweep.ts"
import { withEngine } from "./unlocked.ts"

type Launch = (
  argv: string[],
  options: {
    cwd: string
    env: Record<string, string | undefined>
    stdout: "inherit"
    stderr: "inherit"
  },
) => { exited: Promise<number> }

/** Playwright's arguments for a run, without the `--` separator: no filter after it would be read. */
export function playwrightArgs(args: string[]): string[] {
  return args.filter((arg) => arg !== "--")
}

export async function runUiChecks(
  args: string[],
  options: {
    root?: string
    env?: Record<string, string | undefined>
    launch?: Launch
  } = {},
): Promise<number> {
  const root = options.root ?? join(import.meta.dir, "..")
  const env = { ...(options.env ?? process.env) }
  const launch: Launch = options.launch ?? ((argv, settings) => Bun.spawn(argv, settings))
  let binary = env.QUALITYLAYER_TEST_BINARY
  let privateRun: string | undefined
  try {
    if (binary) {
      if (!(await Bun.file(binary).exists()))
        throw new Error(`QUALITYLAYER_TEST_BINARY does not exist: ${binary}`)
    } else {
      privateRun = await mkdtemp(join(tmpdir(), "ql-ui-check-"))
      binary = join(privateRun, process.platform === "win32" ? "qualitylayer.exe" : "qualitylayer")
      const built = await launch(["bun", "run", "build", "--out", binary], {
        cwd: root,
        env,
        stdout: "inherit",
        stderr: "inherit",
      }).exited
      if (built !== 0) return built
      if (!(await Bun.file(binary).exists())) throw new Error("The private UI binary was not built")
    }
    env.QUALITYLAYER_TEST_BINARY = binary
    return await launch(
      [
        "bunx",
        "playwright",
        "test",
        "--config",
        "playwright.ui.config.ts",
        ...playwrightArgs(args),
      ],
      {
        cwd: root,
        env: withEngine(env),
        stdout: "inherit",
        stderr: "inherit",
      },
    ).exited
  } finally {
    if (privateRun !== undefined) await rm(privateRun, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  // What earlier browser checks' fixtures left running (scripts/test-reaper.ts) goes before a new run.
  const left = orphans()
  if (left.length > 0) {
    endProcesses(left, 0)
    console.log(
      `Ended ${left.length} process${left.length === 1 ? "" : "es"} earlier test runs left running`,
    )
  }
  sweepOldResults(join(import.meta.dir, ".."))
  try {
    process.exit(await runUiChecks(process.argv.slice(2)))
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : "UI checks could not start")
    process.exit(1)
  }
}
