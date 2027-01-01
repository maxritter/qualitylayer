// Orchestrating a locked check run (`runCheck`) across approved commands.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { type CheckProgress, type CommandResult, writeCheckProgress } from "./check-progress.ts"
import { materializeChecksRecord, readCheckRecords, saveCheckReceipt } from "./check-receipts.ts"
import { commandsFor } from "./checks-commands.ts"
import { type RunLoopState, recordInterruptedCommand } from "./checks-execute.ts"
import { checkKeys } from "./checks-keys.ts"
import { executeCheckCommands, inPlanOrder } from "./checks-lanes.ts"
import { buildCheckReplyMessages } from "./checks-messages.ts"
import {
  CHECK_LOCK_WAIT_MS,
  type CheckReply,
  type CheckResult,
  type CommandRunner,
  checkTimeoutMs,
  initialProgress,
  lockPath,
  shellRunner,
} from "./checks-runner.ts"
import { isolatedRunner, noCommandsError, prepareLockedCheckContext } from "./checks-setup.ts"
import { besideDigest } from "./git/beside.ts"
import { checkoutContent } from "./git/checkout-content.ts"
import { currentBranch } from "./git/repo.ts"
import { besideChange } from "./git/task-change.ts"
import { CHECKS_ALL_KIND, recordDuration } from "./helper-history.ts"
import type { Task } from "./task/store.ts"

async function finalizeCheckRun(
  ctx: Ctx,
  task: Task,
  params: {
    state: RunLoopState
    results: CheckResult[]
    commandsBegan: number
    rev: string
    unavailableInputs: Set<string>
  },
): Promise<Result<CheckReply>> {
  const { state, results, commandsBegan, rev, unavailableInputs } = params
  await state.save()
  Object.assign(state.progress, {
    running: false,
    ended: ctx.clock.now(),
    exit: results.find((r) => !r.passed)?.exit ?? (results.every((r) => r.passed) ? 0 : null),
  })
  await writeCheckProgress(ctx, task, state.progress)
  const projectionProblem = await materializeChecksRecord(ctx, task).then(
    () => [],
    (cause: unknown) => [
      `The check receipt was saved, but records/checks.md could not be written. ${String(cause)}`,
    ],
  )
  const allFreshPassed =
    results.length > 0 && results.every((r) => r.ran && r.reused !== true && r.passed)
  if (allFreshPassed) await recordDuration(ctx, CHECKS_ALL_KIND, ctx.clock.now() - commandsBegan)
  const yourself = results.filter((r) => !r.ran).map((r) => r.command)
  const messages = buildCheckReplyMessages({
    results,
    projectionProblem,
    isolatedCommands: state.isolatedCommands,
    isolatedFiles: state.isolatedFiles,
    strayFiles: state.strayFiles,
    unsettledCommands: state.unsettledCommands,
    rerunNotes: state.rerunNotes,
    failed: state.failed,
    yourself,
    unavailableInputs,
    changedWhileRunning: state.changedWhileRunning,
  })
  return ok({
    scope: state.name,
    revision: rev,
    passed: results.every((r) => r.passed),
    results,
    ...(yourself.length > 0 ? { run_yourself: yourself } : {}),
    ...(messages.length > 0 ? { message: messages.join(" ") } : {}),
  })
}

async function runCheckInsideLock(
  ctx: Ctx,
  task: Task,
  params: {
    runner: CommandRunner
    checkId: string
    progress: CheckProgress
    flushWrites: () => Promise<void>
  },
): Promise<Result<CheckReply>> {
  const { runner, checkId, progress, flushWrites } = params
  const prep = await prepareLockedCheckContext(ctx, task)
  if (!prep.ok) return prep
  const { commands, rev, base, head, revision, workingTree } = prep.data
  const branch = await currentBranch(ctx, task.repoRoot)
  const logs = join(task.runtimeDir, "checks")
  await ctx.fs.mkdir(logs)
  const results: CheckResult[] = []
  progress.results = []
  const finish = (result: CheckResult) => {
    results.push(result)
    const done: CommandResult = {
      command: result.command,
      ran: result.ran,
      passed: result.passed,
      ...(result.timedOut ? { timedOut: true, timeoutMs: result.timeoutMs } : {}),
    }
    progress.results?.push(result.reused ? { ...done, reused: true } : done)
  }
  const commandsBegan = ctx.clock.now()
  const records = await readCheckRecords(ctx, task)
  const initialRecords = records.length
  const unavailableInputs = new Set<string>()
  const state: RunLoopState = {
    checkId,
    name: "all",
    base,
    head,
    revision,
    workingTree,
    logs,
    progress,
    records,
    lines: [],
    beside: await besideChange(ctx, task),
    isolatedFiles: new Set<string>(),
    strayFiles: new Set<string>(),
    isolatedCommands: [],
    unsettledCommands: new Set<string>(),
    rerunNotes: [],
    failed: [],
    changedWhileRunning: false,
    running: null,
    finish,
    save: () => {
      const rows = records.slice(initialRecords).map(({ branch: _branch, ...row }) => ({
        ...row,
        ...(branch === null ? {} : { branch }),
      }))
      return saveCheckReceipt(ctx, task, checkId, rows, state.lines)
    },
    keysOf: async (command: string) => {
      const [keys, content, foreign] = await Promise.all([
        checkKeys(ctx, task, command, { unavailable: (reason) => unavailableInputs.add(reason) }),
        checkoutContent(ctx, task.repoRoot),
        besideDigest(ctx, task),
      ])
      return keys && { ...keys, content, foreign }
    },
    judge: await isolatedRunner(ctx, task, runner),
  }
  try {
    await executeCheckCommands(ctx, task, task, commands, { state, runner })
  } catch (error) {
    recordInterruptedCommand(ctx, state, results, error)
  } finally {
    await flushWrites()
  }
  inPlanOrder(commands.now, state, { results, initialRecords })
  return finalizeCheckRun(ctx, task, {
    state,
    results,
    commandsBegan,
    rev,
    unavailableInputs,
  })
}

/**
 * Run the approved project checks and record each: one after another, those that only read beside them.
 * Two checks of one task never run at the same time.
 */
export async function runCheck(
  ctx: Ctx,
  task: Task,
  runner: CommandRunner = shellRunner,
): Promise<Result<CheckReply>> {
  const checkId = randomUUID()
  const found = await commandsFor(ctx, task)
  if (!found.ok) return found
  if (found.data.now.length === 0) return noCommandsError()
  await ctx.fs.mkdir(task.runtimeDir)
  const wait = {
    waitMs: Math.max(CHECK_LOCK_WAIT_MS, checkTimeoutMs(ctx) + 5 * 60_000),
    label: "check all",
    onWait: (line: string) => process.stderr.write(`${line}\n`),
  }
  const progress = initialProgress(ctx, checkId, found.data.now)
  await writeCheckProgress(ctx, task, progress)
  let writes = Promise.resolve()
  const beat = setInterval(() => {
    if (!progress.running) return
    progress.heartbeat = ctx.clock.now()
    writes = writes.then(() => writeCheckProgress(ctx, task, progress))
  }, 2000)
  try {
    return await ctx.fs.withLock(
      lockPath(task),
      () =>
        runCheckInsideLock(ctx, task, {
          runner,
          checkId,
          progress,
          flushWrites: () => writes,
        }),
      wait,
    )
  } finally {
    clearInterval(beat)
    await writes
    if (progress.running) {
      Object.assign(progress, {
        running: false,
        exit: null,
        ended: ctx.clock.now(),
        notRun: "worker stopped",
      })
      await writeCheckProgress(ctx, task, progress)
    }
  }
}
