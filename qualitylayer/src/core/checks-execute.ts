// Single-command execution with retry-on-save and record emission for `runCheck`.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { boundedLog } from "./bounded-log.ts"
import { progressParser } from "./check-progress.ts"
import type { CheckedSource } from "./checks-keys.ts"
import { failedLine, notRunReason, runOutcome } from "./checks-messages.ts"
import type { RunLoopState } from "./checks-records.ts"
import { checkTimeoutMs, type Ran } from "./checks-runner.ts"
import { ranBeside } from "./git/beside.ts"
import { leftRunningWords } from "./left-running.ts"
import type { Task } from "./task/store.ts"

export {
  type RunLoopState,
  recordInterruptedCommand,
  recordRefusedCommand,
  tryReusePrevious,
} from "./checks-records.ts"

type AttemptResult = {
  ran: Ran
  notRun: string | null
  exitCode: number | null
  keys: CheckedSource | null
  stable: boolean
  moved: boolean
  /** What the checkout held from start to end; null where it changed or a clean copy was judged. */
  content: string | null
  foreign: string
}

async function runSingleAttempt(
  ctx: Ctx,
  checkout: Task,
  state: RunLoopState,
  params: {
    command: string
    log: string
    timeoutMs: number
    before: CheckedSource | null
    /** The run itself, when it already took place beside another check. */
    done?: Ran
    earlier: string
    append: (chunk: string) => Promise<void>
    parse: (chunk: string) => void
  },
): Promise<AttemptResult> {
  const { command, log, timeoutMs, before, earlier, append, parse } = params
  const ran =
    params.done ??
    (await state.judge(command, checkout.repoRoot, timeoutMs, {
      output: async (chunk: string) => {
        await append(chunk)
        parse(chunk)
      },
    }))
  if (state.running !== null) state.running.ran = ran
  for (const file of ran.isolated ?? []) state.isolatedFiles.add(file)
  for (const file of ran.strays ?? []) state.strayFiles.add(file)
  if (ran.isolated !== undefined) state.isolatedCommands.push(command)
  await ctx.fs.writeFile(log, `${earlier}${ran.output}`)
  const verdict = ran.first ? { ...ran, output: ran.output.slice(ran.first.output.length) } : ran
  const notRun =
    ran.first === undefined
      ? await notRunReason(ctx, command, checkout.repoRoot, verdict)
      : ran.notRun === undefined
        ? "the run on the clean copy did not say whether it did its work"
        : ran.notRun
  const exitCode = ran.timedOut ? null : notRun !== null && ran.exit === 0 ? 1 : ran.exit
  const after = await state.keysOf(command)
  const afterKey = after?.key ?? null
  const startKey = before?.key ?? null
  return {
    ran,
    notRun,
    exitCode,
    keys: before,
    stable: startKey !== null && startKey === afterKey,
    moved: startKey !== null && afterKey !== null && startKey !== afterKey,
    content:
      ran.isolated === undefined && before?.content === after?.content
        ? (before?.content ?? null)
        : null,
    foreign: ranBeside(before?.foreign ?? "", after?.foreign),
  }
}

function outcomeSummaryText(
  ran: Ran,
  unsettled: boolean,
  notRun: string | null,
  timeoutMs: number,
): string {
  if (unsettled) return `not established: ${notRun}`
  if (notRun !== null) return `failed: ${notRun}`
  if (ran.timedOut) return `stopped at the time limit (${timeoutMs}ms)`
  return ran.exit === null ? "stopped without an exit result" : `exit ${ran.exit}`
}

function leftRunningNote(ran: Ran): string {
  if (ran.leftRunning === undefined) return ""
  return ` · ${leftRunningWords(ran.leftRunning).replace("It", "it").replace(/\.$/, "")}`
}

function isolatedCopyNote(ran: Ran): string {
  if (ran.isolated === undefined) return ""
  const count = ran.isolated.length
  const files = `${ran.isolated.slice(0, 5).join(", ")}${count > 5 ? ", …" : ""}`
  return ` · on a clean copy of HEAD plus this task's own files (in the checkout: ${runOutcome(ran.first ?? ran, null)}; left out ${count} file${count === 1 ? "" : "s"} that ${count === 1 ? "is" : "are"} not this task's: ${files})`
}

async function recordOutcomeNotes(
  ctx: Ctx,
  task: Task,
  state: RunLoopState,
  params: {
    command: string
    ran: Ran
    unsettled: boolean
    notRun: string | null
    exitCode: number | null
    firstMoved: { outcome: string } | null
    moved: boolean
  },
): Promise<void> {
  const { command, ran, unsettled, notRun, exitCode, firstMoved, moved } = params
  if (unsettled) {
    state.unsettledCommands.add(command)
    state.failed.push(
      `\`${command}\`: no result is established, because ${notRun?.replace(", so no result is established", "")}. This is not a failure of the code. Run the check again when no edit of this task's files is in progress.`,
    )
  } else if (exitCode !== 0) {
    const firstNotRun = ran.first
      ? await notRunReason(ctx, command, task.repoRoot, { ...ran.first, ms: 0 })
      : null
    state.failed.push(failedLine(command, ran, notRun, firstNotRun))
  }
  if (firstMoved !== null && !unsettled)
    state.rerunNotes.push(
      `\`${command}\` was run again, because this task's files were saved during its first run (${firstMoved.outcome}); the second run is the result.`,
    )
  if (moved && exitCode === 0) state.changedWhileRunning = true
}

function buildExecutedRecord(
  ctx: Ctx,
  state: RunLoopState,
  params: {
    command: string
    log: string
    run: AttemptResult
    exitCode: number | null
    notRun: string | null
    timeout: { timedOut?: true; timeoutMs?: number }
  },
) {
  const { command, log, run, exitCode, notRun, timeout } = params
  const { ran, keys: ranKeys } = run
  return {
    ...(ranKeys?.key && run.stable
      ? {
          key: ranKeys.key,
          inputs: ranKeys.inputs,
          ...(run.content !== null ? { content: run.content, tools: ranKeys.tools } : {}),
        }
      : {}),
    check: state.checkId,
    ...(state.head !== undefined ? { head: state.head } : {}),
    scope: state.name,
    command,
    exit: exitCode,
    revision: state.revision,
    at: ctx.clock.now(),
    ran: true,
    ms: ran.ms,
    log,
    ...timeout,
    ...(ran.isolated !== undefined ? { leftOut: ran.isolated } : { foreign: run.foreign }),
    ...(ran.isolated === undefined && state.beside.length > 0 ? { beside: state.beside } : {}),
    ...(ran.strays !== undefined ? { strays: ran.strays } : {}),
    ...(notRun !== null ? { notRun } : {}),
  }
}

async function appendOutcomeRecord(
  ctx: Ctx,
  task: Task,
  state: RunLoopState,
  params: {
    command: string
    log: string
    timeoutMs: number
    run: AttemptResult
    firstMoved: { outcome: string } | null
  },
): Promise<void> {
  const { command, log, timeoutMs, run, firstMoved } = params
  const { ran } = run
  const unsettled = firstMoved !== null && run.moved && run.exitCode !== 0
  const notRun = unsettled
    ? `this task's files were saved while it ran, on both runs, so no result is established (first run: ${firstMoved.outcome}; second run: ${runOutcome(ran, run.notRun)})`
    : run.notRun
  const exitCode = unsettled ? null : run.exitCode
  const timeout = ran.timedOut ? { timedOut: true as const, timeoutMs } : {}
  const secs = Math.round(ran.ms / 100) / 10
  state.finish({
    command,
    ran: true,
    exit: exitCode,
    secs,
    log,
    passed: exitCode === 0,
    ...timeout,
    ...(notRun !== null ? { notRun } : {}),
    ...(ran.leftRunning ? { leftRunning: ran.leftRunning } : {}),
  })
  const checkedTree =
    ran.isolated === undefined ? state.workingTree : `isolated copy (${state.base})`
  const text = outcomeSummaryText(ran, unsettled, notRun, timeoutMs)
  state.lines.push(
    `- ${state.name} · ${checkedTree} · \`${command}\` · ${text} · ${secs}s${leftRunningNote(ran)}${isolatedCopyNote(ran)}`,
  )
  await recordOutcomeNotes(ctx, task, state, {
    command,
    ran,
    unsettled,
    notRun,
    exitCode,
    firstMoved,
    moved: run.moved,
  })
  state.records.push(
    buildExecutedRecord(ctx, state, { command, log, run, exitCode, notRun, timeout }),
  )
}

export async function runAndRecordCommand(
  ctx: Ctx,
  task: Task,
  checkout: Task,
  state: RunLoopState,
  params: { index: number; command: string; keys: CheckedSource | null; ran?: Ran },
): Promise<void> {
  const { index, command, keys } = params
  const log = join(state.logs, `${state.checkId}-${index + 1}.log`)
  await ctx.fs.writeFile(log, "")
  state.running = { log }
  const parse = progressParser(state.progress, () => ctx.clock.now())
  const append = boundedLog(ctx, log)
  const timeoutMs = checkTimeoutMs(ctx)
  let run = await runSingleAttempt(ctx, checkout, state, {
    command,
    log,
    timeoutMs,
    before: keys,
    ...(params.ran ? { done: params.ran } : {}),
    earlier: "",
    append,
    parse,
  })
  const firstMoved =
    run.moved && run.exitCode !== 0 && !run.ran.timedOut
      ? { outcome: runOutcome(run.ran, run.notRun) }
      : null
  if (firstMoved !== null) {
    const header = `\n--- run again: this task's files were saved while the run above was going (${firstMoved.outcome}) ---\n`
    const earlier = `${run.ran.output}${header}`
    await ctx.fs.writeFile(log, earlier)
    run = await runSingleAttempt(ctx, checkout, state, {
      command,
      log,
      timeoutMs,
      before: await state.keysOf(command),
      earlier,
      append,
      parse,
    })
  }
  await appendOutcomeRecord(ctx, task, state, { command, log, timeoutMs, run, firstMoved })
}
