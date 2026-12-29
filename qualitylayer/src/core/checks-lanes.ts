// The order a scope's commands run in: one after another, and beside them the ones that only read.

import type { Ctx } from "../ctx.ts"
import { writeCheckProgress } from "./check-progress.ts"
import { recordRefusedCommand, runAndRecordCommand, tryReusePrevious } from "./checks-execute.ts"
import type { CheckedSource } from "./checks-keys.ts"
import { notRunReason } from "./checks-messages.ts"
import { onlyReads } from "./checks-readers.ts"
import { previousPass, type RunLoopState } from "./checks-records.ts"
import { type CheckResult, type CommandRunner, checkTimeoutMs, type Ran } from "./checks-runner.ts"
import type { Task } from "./task/store.ts"

/** How many checks run at once, the one whose turn it is among them. */
const LANES = 3

type Beside = { keys: CheckedSource; ran: Ran }

/**
 * Starts the checks that only read, as long as they stand before every other one: what follows a build
 * may need what it writes. Each settles with its clean pass, or with null: then it runs again alone.
 */
async function startReaders(
  ctx: Ctx,
  checkout: Task,
  commands: string[],
  { state, runner }: { state: RunLoopState; runner: CommandRunner },
): Promise<Map<string, Promise<Beside | null>>> {
  if (commands.length < 2) return new Map()
  const cwd = checkout.repoRoot
  const readers: string[] = []
  for (const command of commands) {
    if (!(await onlyReads(ctx, cwd, command))) break
    readers.push(command)
  }
  const started = new Map(readers.map((each) => [each, Promise.withResolvers<Beside | null>()]))
  const run = async (command: string): Promise<Beside | null> => {
    const keys = await state.keysOf(command)
    if (keys === null || previousPass(state, command, keys) !== null) return null
    const ran = await runner(command, cwd, checkTimeoutMs(ctx))
    const passed = ran.exit === 0 && (await notRunReason(ctx, command, cwd, ran)) === null
    return passed ? { keys, ran } : null
  }
  const queue = [...started]
  const lane = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift())
      next[1].resolve(await run(next[0]).catch(() => null))
  }
  for (let n = readers.length < commands.length ? 1 : 0; n < LANES; n++) void lane()
  return new Map([...started].map(([command, { promise }]) => [command, promise]))
}

export async function executeCheckCommands(
  ctx: Ctx,
  task: Task,
  checkout: Task,
  commands: { now: string[]; approved: string[] | null },
  { state, runner }: { state: RunLoopState; runner: CommandRunner },
): Promise<void> {
  const approved = commands.now.filter((command) => commands.approved?.includes(command))
  const readers = await startReaders(ctx, checkout, approved, { state, runner })
  const order = commands.now.filter((command) => !readers.has(command))
  try {
    for (const [i, command] of [...order, ...readers.keys()].entries()) {
      state.running = null
      delete state.progress.queued
      Object.assign(state.progress, {
        command,
        i: i + 1,
        of: commands.now.length,
        updated: ctx.clock.now(),
        files: { done: 0, total: null },
        passed: 0,
        failed: 0,
        reused: false,
      })
      await writeCheckProgress(ctx, task, state.progress)
      if (!approved.includes(command)) {
        recordRefusedCommand(ctx, state, command)
        await state.save()
        continue
      }
      const beside = (await readers.get(command)) ?? null
      const keys = beside?.keys ?? (await state.keysOf(command))
      if (tryReusePrevious(ctx, state, command, keys)) {
        await state.save()
        continue
      }
      const index = commands.now.indexOf(command)
      await runAndRecordCommand(ctx, task, checkout, state, {
        ...{ index, command, keys },
        ...(beside ? { ran: beside.ran } : {}),
      })
      await state.save()
    }
  } finally {
    await Promise.all(readers.values())
  }
}

/** The results, their records and their lines in the order the Plan names the checks. */
export function inPlanOrder(
  commands: string[],
  state: RunLoopState,
  { results, initialRecords }: { results: CheckResult[]; initialRecords: number },
): void {
  const byPlan = (a: { command: string }, b: { command: string }) =>
    commands.indexOf(a.command) - commands.indexOf(b.command)
  // Each command left one record and one line, in the order they ended.
  const rows = state.records
    .splice(initialRecords)
    .map((record, at) => ({ record, command: record.command, line: state.lines[at] ?? "" }))
    .sort(byPlan)
  state.records.push(...rows.map(({ record }) => record))
  state.lines.splice(0, rows.length, ...rows.map(({ line }) => line))
  results.sort(byPlan)
  state.progress.results?.sort(byPlan)
}
