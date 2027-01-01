// Scrubbed-environment deterministic check & command-review runner.
// Enforces:
// - Minimal scrubbed environment (NEVER leaks GH_TOKEN, ANTHROPIC_API_KEY, OPENAI_API_KEY, AWS_*, etc.)
// - Checkout-bounded cwd and script paths (no traversal, drive/UNC, or symlinks escaping root)
// - Detached process group with SIGTERM -> grace -> SIGKILL group termination on timeout/abort
// - Hard 4 MiB stdout/stderr cap
// - Ephemeral `{out}` scratch file outside the repo, cleaned up in `finally`
// - Host-owned `CheckOutcome` verdict integrity (`readCheckOutput` never trusts a self-reported pass)

import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  ComponentRef,
  ComponentResultFormat,
  FindingSeverity,
  ReviewFindingClass,
} from "../../factory-contracts.ts"
import { MAX_CHECK_OUTPUT_BYTES, readCheckOutput } from "../factory/components/result.ts"
import { atFolder, ownScripts } from "../factory/own-scripts.ts"
import { type Ran, runBounded } from "./bounded-process.ts"
import { shellArgv } from "./check-command-line.ts"
import { buildScrubbedCheckEnv } from "./check-environment.ts"
import { resolveContainedPath } from "./paths.ts"

export { buildScrubbedCheckEnv } from "./check-environment.ts"

export const DEFAULT_CHECK_TIMEOUT_SECONDS = 300
/** What a shell answers when it cannot find the command, or may not run it. */
const NOT_STARTED = new Set([126, 127])

export type RunCheckCommandInput = {
  stepId: string
  component: ComponentRef | null
  componentDigest: string | null
  point: ComponentCheckRecord["point"]
  /** A shell command with safe placeholders. */
  command: string
  cwdRel?: string
  repoRoot: string
  componentDir?: string
  resultFormat: ComponentResultFormat
  timeoutSeconds?: number
  allowedEnv?: readonly string[]
  since?: string
  base?: string
  params?: Readonly<Record<string, string | boolean | number>>
  defaultClassification?: ReviewFindingClass
  failOn?: FindingSeverity
  candidateDigest: string
  signal?: AbortSignal
}

/** Files in a folder of their own for one run, each one a program its command may start. */
export async function withOwnFiles<T>(
  files: Readonly<Record<string, { content: string }>>,
  use: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "ql-block-"))
  try {
    for (const [path, { content }] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), content, { mode: 0o755 })
    }
    return await use(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Runs a command of the factory with its own scripts beside it, as the task started with them. */
export function withOwnScripts<T>(
  command: string,
  texts: Readonly<Record<string, string>> | undefined,
  use: (command: string) => Promise<T>,
): Promise<T> {
  const scripts = ownScripts(command, texts)
  if (scripts === null) return use(command)
  const files = Object.fromEntries(
    Object.entries(scripts).map(([path, content]) => [path, { content }]),
  )
  return withOwnFiles(files, (dir) => use(atFolder(command, scripts, dir)))
}

/** A command that never ran: why, and nothing claimed about the code. */
function neverRan(
  input: RunCheckCommandInput,
  outcome: "unavailable" | "unverified",
  summary: string,
  reason: string,
): ComponentCheckRecord {
  return {
    stepId: input.stepId,
    component: input.component,
    componentDigest: input.componentDigest,
    point: input.point,
    resultFormat: input.resultFormat,
    outcome,
    reason,
    exitCode: null,
    summary,
    durationMs: 0,
    findings: [],
    findingsDropped: 0,
    notChecked: [],
    candidateDigest: input.candidateDigest,
  }
}

/** What the check said: its `{out}` file when it wrote one, else what it printed. */
function outputOf(
  input: RunCheckCommandInput,
  outFile: string,
  ran: Ran,
): Pick<Ran, "outputExceeded"> & { output: string } {
  const { outputExceeded } = ran
  // A result is a file of its own, never a link or a device; one past the limit is not read at all.
  const file = lstatSync(outFile, { throwIfNoEntry: false })
  if (file?.isFile() === true) {
    if (file.size > MAX_CHECK_OUTPUT_BYTES) return { output: "", outputExceeded: true }
    const written = readFileSync(outFile, "utf8")
    if (written.trim().length > 0) return { output: written, outputExceeded }
  }
  const printed =
    input.resultFormat === "exit-code" ? `${ran.stdout}\n${ran.stderr}`.trim() : ran.stdout
  return { output: printed, outputExceeded }
}

/**
 * Execute one deterministic check or command-review in a scrubbed environment with detached
 * process-group lifecycle and host-owned `CheckOutcome` verification.
 */
export async function runScrubbedCheckCommand(
  ctx: Ctx,
  input: RunCheckCommandInput,
): Promise<ComponentCheckRecord> {
  let cwd = input.repoRoot
  try {
    if (input.cwdRel && !["", ".", "./"].includes(input.cwdRel))
      cwd = resolveContainedPath(input.repoRoot, input.cwdRel)
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Invalid check working directory."
    return neverRan(input, "unverified", "Invalid working directory", reason)
  }

  const scratchDir = mkdtempSync(join(tmpdir(), "ql-check-"))
  const outFile = join(scratchDir, "result.json")
  const startedAt = ctx.clock.now()
  try {
    const ran = await runBounded(ctx, shellArgv(input, outFile), {
      cwd,
      env: buildScrubbedCheckEnv(ctx.env, {
        allowedEnv: input.allowedEnv,
        isolatedTmpDir: scratchDir,
        metadata: {
          QL_CHECK_STEP_ID: input.stepId,
          QL_CHECK_POINT: input.point,
          QL_CHECK_OUT: outFile,
          QL_WORKTREE: input.repoRoot,
          QL_CANDIDATE_DIGEST: input.candidateDigest,
        },
      }),
      timeoutMs: Math.max(1, input.timeoutSeconds ?? DEFAULT_CHECK_TIMEOUT_SECONDS) * 1000,
      signal: input.signal,
    })
    if (ran.exitCode !== null && NOT_STARTED.has(ran.exitCode))
      return neverRan(input, "unavailable", "Not run", ran.stderr.trim().slice(-600))
    return readCheckOutput({
      stepId: input.stepId,
      component: input.component,
      componentDigest: input.componentDigest,
      point: input.point,
      format: input.resultFormat,
      ...outputOf(input, outFile, ran),
      exitCode: ran.exitCode,
      timedOut: ran.timedOut,
      elapsedMs: Math.max(0, ctx.clock.now() - startedAt),
      root: input.repoRoot,
      defaultClassification: input.defaultClassification ?? "unambiguous",
      failOn: input.failOn ?? "high",
      candidateDigest: input.candidateDigest,
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Failed to start check process."
    return neverRan(input, "unavailable", "Check command could not start", reason)
  } finally {
    rmSync(scratchDir, { recursive: true, force: true })
  }
}
