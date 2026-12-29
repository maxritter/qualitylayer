// Check types, shell command runner, and shared progress/record utilities.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { capturedOutput } from "./bounded-log.ts"
import type { CheckProgress } from "./check-progress.ts"
import { endLeftRunning, type LeftRunning } from "./left-running.ts"
import { mergedPath, processLoginPath, toolchainFolders } from "./login-path.ts"
import { killProcessTree } from "./platform.ts"
import { LAST_OUTPUT_MS } from "./probe.ts"
import type { Task } from "./task/store.ts"

/** Each command may run this long before it is stopped. */
const CHECK_TIMEOUT_MS = 15 * 60_000
/** How long a check waits for another running check of the task: longer than one check may run. */
export const CHECK_LOCK_WAIT_MS = 20 * 60_000

/** What to do with a red project check, for every reply that reports one. */
export const RED_CHECK_MOVES =
  "Fix a red project check, also when it was red before this task and in files the task does not otherwise change; a mistyped command in `**Project checks:**` or a missing test env with `qualitylayer plan amend --by agent`. Then run `qualitylayer check all` again. `qualitylayer check all --base` shows whether it was red before: it runs the same checks on the task's base commit and compares what fails. Only what truly cannot be fixed here stays red: `qualitylayer verify keep-red \"<why>\"` records the reason, and the person's review opens with it red. Never ask the person how to go on."

/** An explicit budget for a slow approved check; invalid values keep the default. */
export function checkTimeoutMs(ctx: Ctx): number {
  const value = Number(ctx.env.get("QUALITYLAYER_CHECK_TIMEOUT_MS"))
  return Number.isSafeInteger(value) && value > 0 && value <= 2 * 60 * 60_000
    ? value
    : CHECK_TIMEOUT_MS
}

/** A null exit alone cannot distinguish a timeout from another interruption. */
export type Ran = {
  exit: number | null
  ms: number
  output: string
  timedOut?: true
  /** It ended by itself and left a program behind: its exit code is its result all the same. */
  leftRunning?: LeftRunning
  isolated?: string[]
  strays?: string[]
  first?: { exit: number | null; output: string }
  notRun?: string | null
  notIsolated?: { why: "nothing-else-changed" | "unclaimed" | "unnamed"; named?: string[] }
}

/** Runs one command in the repository with its input closed; tests pass their own. */
export type CommandRunner = (
  command: string,
  cwd: string,
  timeoutMs: number,
  stream?: {
    output(chunk: string): Promise<void>
    env?: Record<string, string | undefined>
    isolated?: boolean
  },
) => Promise<Ran>

export type CheckScope =
  | { kind: "slice"; n: number }
  | { kind: "task"; id: string }
  | { kind: "all" }

export type CheckResult = {
  timedOut?: true
  timeoutMs?: number
  reused?: true
  command: string
  ran: boolean
  exit: number | null
  secs: number
  log: string | null
  passed: boolean
  notRun?: string
  leftRunning?: LeftRunning
}

export type CheckReply = {
  scope: string
  revision: string
  passed: boolean
  repository?: string
  results: CheckResult[]
  run_yourself?: string[]
  message?: string
}

/** What a check's key was made of, per own file, so a reply can name what changed since. */
export type CheckParts = { files: Record<string, string>; toolchain: string }

/** One record per run, kept in the runtime folder: what the judge and Verify read. */
export type CheckRecord = {
  timedOut?: true
  timeoutMs?: number
  key?: string
  inputs?: string
  parts?: CheckParts
  /** Every file of the checkout it ran in, whatever its folder, commit or branch (`checkoutContent`). */
  content?: string
  /** What it ran with: the toolchain and the PATH. */
  tools?: string
  reused?: true
  check?: string
  head?: string
  branch?: string
  scope: string
  repository?: string
  command: string
  exit: number | null
  revision: string
  at: number
  ran: boolean
  ms?: number
  log?: string
  notRun?: string
  leftOut?: string[]
  strays?: string[]
  display?: { version: 1; lines: string[] }
}

export const lockPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "check.lock")

/** Windows descendants share the hidden console; Unix checks need a group for timeout cleanup. */
export const checkProcessOptions = (platform: string = process.platform) => ({
  detached: platform !== "win32",
  windowsHide: true,
})

/** A moment as the hour and minute on this machine's clock: `14:32`. */
export function clockTime(at: number): string {
  const when = new Date(at)
  return `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`
}

export const scopeName = (scope: CheckScope) =>
  scope.kind === "slice" ? `slice ${scope.n}` : scope.kind === "task" ? scope.id : scope.kind

export function initialProgress(
  ctx: Ctx,
  check: string,
  scope: string,
  commands: string[],
): CheckProgress {
  const started = ctx.clock.now()
  return {
    check,
    scope,
    started,
    command: commands[0] ?? "",
    i: 1,
    of: commands.length,
    files: { done: 0, total: null },
    passed: 0,
    failed: 0,
    pid: process.pid,
    heartbeat: started,
    running: true,
    queued: true,
  }
}

/** The commit a record line names: short enough to read, exact enough to find. */
export async function shortRev(ctx: Ctx, task: Task): Promise<string> {
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "--short", "HEAD"])
  return head.code === 0 ? head.stdout.trim() : "no-commit"
}

/**
 * Each scope's latest run, one record per command: a later run of a scope replaces the earlier one
 * whole, so a command it no longer runs (the Plan's checks changed) leaves no stale red result.
 */
export function latestRuns(records: readonly CheckRecord[]): CheckRecord[] {
  const lastRun = new Map<string, string | undefined>()
  const scopeKey = (check: CheckRecord) => JSON.stringify([check.scope, check.repository])
  for (const check of records) lastRun.set(scopeKey(check), check.check)
  return [
    ...new Map(
      records
        .filter(
          (check) => check.check === undefined || check.check === lastRun.get(scopeKey(check)),
        )
        .map((check) => [JSON.stringify([scopeKey(check), check.command]), check]),
    ).values(),
  ]
}

/** A killed shell can exit before its descendants receive SIGKILL and init reaps them. */
async function awaitStoppedCommandGroup(pid: number, deadline: number): Promise<void> {
  if (process.platform === "win32") return
  for (;;) {
    try {
      process.kill(-pid, 0)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ESRCH") return
      throw cause
    }
    if (Date.now() >= deadline)
      throw new Error("The stopped command's process group still exists at its deadline")
    await Bun.sleep(1)
  }
}

function forceKillProcess(proc: { pid: number; kill: (signal: "SIGKILL") => void }): void {
  try {
    killProcessTree(proc.pid)
  } catch {
    proc.kill("SIGKILL")
  }
}

async function runnerEnv(
  stream: Parameters<CommandRunner>[3],
): Promise<Record<string, string | undefined>> {
  const base = stream?.env ?? process.env
  const login = stream?.isolated ? null : await processLoginPath()
  if (login === null) return base
  return {
    ...base,
    PATH: mergedPath(mergedPath(base.PATH, login), toolchainFolders(base.HOME ?? process.env.HOME)),
  }
}

async function drainPipe(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  state: { output: string; writes: Promise<void> },
  stream: Parameters<CommandRunner>[3],
): Promise<void> {
  const decoder = new TextDecoder()
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    const chunk = decoder.decode(read.value, { stream: true })
    state.output = capturedOutput(state.output, chunk)
    if (stream) {
      state.writes = state.writes.then(() => stream.output(chunk))
      await state.writes
    }
  }
  const tail = decoder.decode()
  state.output = capturedOutput(state.output, tail)
  if (tail && stream) await stream.output(tail)
}

const windows = process.platform === "win32"
const shellArgv = (command: string) =>
  windows ? ["cmd", "/d", "/s", "/c", `"${command}"`] : ["sh", "-c", command]

/** The real runner: the platform's shell, input closed, stopped at the time limit. */
export const shellRunner: CommandRunner = async (command, cwd, timeoutMs, stream) => {
  const started = Date.now()
  const proc = Bun.spawn(shellArgv(command), {
    cwd,
    ...checkProcessOptions(),
    windowsVerbatimArguments: windows,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: await runnerEnv(stream),
  })
  const deadline = Date.now() + timeoutMs
  let timedOut = false
  const readers = [proc.stdout.getReader(), proc.stderr.getReader()]
  const letGo = () => {
    for (const reader of readers) reader.cancel().catch(() => {})
  }
  let last: ReturnType<typeof setTimeout> | undefined
  const timer = setTimeout(() => {
    timedOut = true
    forceKillProcess(proc)
    // Something the command left in a session of its own can hold the output open for good.
    last = setTimeout(letGo, LAST_OUTPUT_MS)
  }, timeoutMs)
  const sink = { output: "", writes: Promise.resolve() }
  const consumers = readers.map((reader) => drainPipe(reader, sink, stream))
  const drained = Promise.all(consumers)
  const endLeft = async () => {
    await proc.exited
    if (timedOut) return undefined
    clearTimeout(timer)
    return endLeftRunning(proc.pid, drained, letGo)
  }
  try {
    const [code, leftRunning] = await Promise.all([proc.exited, endLeft(), drained])
    return {
      exit: timedOut ? null : code,
      ms: Date.now() - started,
      output: sink.output,
      ...(timedOut ? { timedOut: true as const } : {}),
      ...(leftRunning ? { leftRunning } : {}),
    }
  } catch (cause) {
    forceKillProcess(proc)
    letGo()
    await Promise.allSettled([...consumers, proc.exited])
    try {
      await awaitStoppedCommandGroup(proc.pid, Math.min(deadline, Date.now() + 1000))
    } catch (cleanup) {
      throw new AggregateError(
        [cause, cleanup],
        `${String(cause)}; command cleanup did not complete`,
      )
    }
    throw cause
  } finally {
    clearTimeout(timer)
    clearTimeout(last)
  }
}
