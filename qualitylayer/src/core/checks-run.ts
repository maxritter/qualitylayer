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
  type CheckScope,
  type CommandRunner,
  checkTimeoutMs,
  initialProgress,
  lockPath,
  scopeName,
  shellRunner,
} from "./checks-runner.ts"
import { buildIsolatedJudge, noCommandsError, prepareLockedCheckContext } from "./checks-setup.ts"
import { scanLine } from "./code-quality/scanners/scan.ts"
import { runTaskScans } from "./code-quality/scanners/task-scans.ts"
import { checkoutContent } from "./git/checkout-content.ts"
import { implementRepository } from "./git/implement-repository.ts"
import { currentBranch } from "./git/repo.ts"
import { CHECKS_ALL_KIND, recordDuration } from "./helper-history.ts"
import { selectedReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"

async function finalizeCheckRun(
  ctx: Ctx,
  task: Task,
  params: {
    scope: CheckScope
    state: RunLoopState
    results: CheckResult[]
    initialRecords: number
    commandsBegan: number
    branch: string | null
    rev: string
    scanned: Awaited<ReturnType<typeof runTaskScans>> | null
    unavailableInputs: Set<string>
  },
): Promise<Result<CheckReply>> {
  const {
    scope,
    state,
    results,
    initialRecords,
    commandsBegan,
    branch,
    rev,
    scanned,
    unavailableInputs,
  } = params
  const external = state.additionalRoot !== undefined
  if (scanned !== null)
    for (const result of scanned.results)
      state.lines.push(`- scans · ${scanned.head.slice(0, 7)} · ${scanLine(result)}`)
  const receipt = state.records.slice(initialRecords).map(({ branch: _branch, ...row }) => ({
    ...row,
    ...(external ? { repository: state.additionalRoot } : {}),
    ...(branch === null ? {} : { branch }),
  }))
  await saveCheckReceipt(ctx, task, state.checkId, receipt, state.lines)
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
    scope.kind === "all" &&
    results.length > 0 &&
    results.every((r) => r.ran && r.reused !== true && r.passed)
  if (allFreshPassed) await recordDuration(ctx, CHECKS_ALL_KIND, ctx.clock.now() - commandsBegan)
  const yourself = results.filter((r) => !r.ran).map((r) => r.command)
  const messages = buildCheckReplyMessages({
    scope,
    whose: state.whose,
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
    ...(external ? { repository: state.additionalRoot } : {}),
    revision: external ? state.revision : rev,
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
    scope: CheckScope
    runner: CommandRunner
    checkId: string
    repository?: string
    candidateId?: string
    skipScans: boolean
    progress: CheckProgress
    flushWrites: () => Promise<void>
  },
): Promise<Result<CheckReply>> {
  const { scope, runner, checkId, repository, candidateId, skipScans, progress, flushWrites } =
    params
  const prep = await prepareLockedCheckContext(ctx, task, { scope, repository, candidateId })
  if (!prep.ok) return prep
  const { checkout, additionalRoot, commands, rev, base, head, revision, workingTree } = prep.data
  const external = additionalRoot !== undefined
  const branch = scope.kind === "all" ? await currentBranch(ctx, task.repoRoot) : null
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
  const scans =
    scope.kind === "all" && !candidateId && !skipScans
      ? runTaskScans(ctx, task)
      : Promise.resolve(null)
  const whose = scope.kind === "all" ? "task" : "slice"
  const { judge, hasOwnScope } = await buildIsolatedJudge(ctx, task, {
    scope,
    runner,
    skipIsolation: Boolean(candidateId) || external,
    whose,
  })
  const records = await readCheckRecords(ctx, task)
  const initialRecords = records.length
  const unavailableInputs = new Set<string>()
  const state: RunLoopState = {
    checkId,
    name: scopeName(scope),
    base,
    head,
    revision,
    workingTree,
    logs,
    additionalRoot,
    hasCandidate: Boolean(candidateId),
    whose,
    hasOwnScope,
    progress,
    records,
    lines: [],
    isolatedFiles: new Set<string>(),
    strayFiles: new Set<string>(),
    isolatedCommands: [],
    unsettledCommands: new Set<string>(),
    rerunNotes: [],
    failed: [],
    changedWhileRunning: false,
    running: null,
    finish,
    keysOf: async (command: string) => {
      const [keys, content] = await Promise.all([
        checkKeys(ctx, checkout, command, {
          unavailable: (reason) => unavailableInputs.add(reason),
          external,
        }),
        checkoutContent(ctx, checkout.repoRoot),
      ])
      return keys && { ...keys, content }
    },
    judge,
  }
  try {
    await executeCheckCommands(ctx, task, checkout, commands, { state, runner })
  } catch (error) {
    recordInterruptedCommand(ctx, state, results, error)
  } finally {
    await flushWrites()
  }
  inPlanOrder(commands.now, state, { results, initialRecords })
  return finalizeCheckRun(ctx, task, {
    scope,
    state,
    results,
    initialRecords,
    commandsBegan,
    branch,
    rev,
    scanned: await scans,
    unavailableInputs,
  })
}

/**
 * Run a scope's approved commands and record each: one after another, those that only read beside them.
 * Two checks of one task never run at the same time.
 */
export async function runCheck(
  ctx: Ctx,
  task: Task,
  scope: CheckScope,
  runner: CommandRunner = shellRunner,
  options: string | { checkId?: string; repository?: string; skipScans?: boolean } = {},
): Promise<Result<CheckReply>> {
  const {
    checkId = randomUUID(),
    repository,
    skipScans = false,
  } = typeof options === "string" ? { checkId: options } : options
  const candidate = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  if (candidate) task = { ...task, repoRoot: candidate.choice.checkout }
  if (repository !== undefined) {
    const allowed = await implementRepository(ctx, task, repository)
    if (!allowed.ok) return allowed
  }
  const found = await commandsFor(ctx, task, scope)
  if (!found.ok) return found
  if (found.data.now.length === 0) return noCommandsError(scope)
  await ctx.fs.mkdir(task.runtimeDir)
  const name = scopeName(scope)
  const wait = {
    waitMs: Math.max(CHECK_LOCK_WAIT_MS, checkTimeoutMs(ctx) + 5 * 60_000),
    label: `check ${name}`,
    onWait: (line: string) => process.stderr.write(`${line}\n`),
  }
  const progress = initialProgress(ctx, checkId, name, found.data.now)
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
          scope,
          runner,
          checkId,
          repository,
          candidateId: candidate?.id,
          skipScans,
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
