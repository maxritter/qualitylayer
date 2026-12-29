// What each stage of a factory's run took: the agents' working time and every token they used. A round
// recorded its agents' own figures; every other run has them in the cost ledger Home already keeps per
// task, so listing runs opens no transcript.

import { join } from "node:path"
import { taskCost } from "../core/cost/index.ts"
import type { LedgerCall } from "../core/cost/ledger.ts"
import { readLedger, readTaskLedger } from "../core/cost/ledger.ts"
import { activeMs } from "../core/cost/task-cost-buckets.ts"
import { ownValue } from "../core/own-value.ts"
import { taskRuntimeDir } from "../core/paths.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { FactoryRunRow, FactoryStageUsage, StageAttemptRecord } from "../factory-contracts.ts"

const tokensOf = (call: LedgerCall): number =>
  call.input + call.output + call.cacheRead + call.cacheWrite

const tokensIn = (calls: readonly LedgerCall[]) => ({
  tokens: calls.reduce((sum, call) => sum + tokensOf(call), 0),
  cached: calls.reduce((sum, call) => sum + call.cacheRead, 0),
  output: calls.reduce((sum, call) => sum + call.output, 0),
})

const added = (a: FactoryStageUsage, b: FactoryStageUsage): FactoryStageUsage => ({
  ms: a.ms + b.ms,
  tokens: a.tokens + b.tokens,
  cached: a.cached + b.cached,
  ...(a.output === undefined && b.output === undefined
    ? {}
    : { output: (a.output ?? 0) + (b.output ?? 0) }),
})

const NONE: FactoryStageUsage = { ms: 0, tokens: 0, cached: 0 }

/** The whole run, from its start to its last stage's end: several stages may end within one call. */
function runUsage(
  attempts: readonly StageAttemptRecord[],
  calls: readonly LedgerCall[],
): FactoryStageUsage {
  if (attempts.some(({ usage }) => usage))
    return attempts.reduce((sum, attempt) => added(sum, attemptUsage(attempt, [])), NONE)
  const from = Math.min(...attempts.map((attempt) => attempt.startedAt))
  const until = Math.max(...attempts.map((attempt) => attempt.endedAt ?? Number.POSITIVE_INFINITY))
  // The call that ended the run answers after it: its tokens belong to the run too.
  const next = calls.flatMap(({ at }) => (at !== null && at >= until ? [at] : []))
  const last = next.length > 0 ? Math.min(...next) : until
  const own = calls.filter(({ at }) => at !== null && at >= from && at <= last)
  return { ms: activeMs(own.flatMap(({ at }) => at ?? [])), ...tokensIn(own) }
}

/** A stage's own time where no agent call was read: a stage of commands has none. */
function attemptUsage(
  attempt: StageAttemptRecord,
  calls: readonly LedgerCall[],
): FactoryStageUsage {
  if (attempt.usage) {
    const { fresh, cached, output, ms } = attempt.usage
    return { ms, tokens: fresh + cached + output, cached, output }
  }
  const until = attempt.endedAt ?? 0
  const own = calls.filter(({ at }) => at !== null && at >= attempt.startedAt && at < until)
  const times = own.flatMap(({ at }) => at ?? [])
  const waited = attempt.gates.some(
    (gate) => gate.state !== "skipped" && gate.decidedBy !== "parameter",
  )
  return {
    ms: own.length || waited ? activeMs(times) : (attempt.durationMs ?? 0),
    ...tokensIn(own),
  }
}

/** Every finished stage of a run, its visits added up; the one still running has no figure yet. */
export function stageUsage(
  attempts: readonly StageAttemptRecord[],
  calls: readonly LedgerCall[],
): Record<string, FactoryStageUsage> {
  const usage: Record<string, FactoryStageUsage> = {}
  const open = new Set(attempts.filter((a) => a.endedAt === null).map((a) => a.stageId))
  for (const attempt of attempts) {
    if (open.has(attempt.stageId)) continue
    const before = ownValue(usage, attempt.stageId) ?? NONE
    usage[attempt.stageId] = added(before, attemptUsage(attempt, calls))
  }
  return usage
}

/** An agent answers the command that ended its run by then, or its record holds no such answer. */
const LAST_ANSWER_MS = 10 * 60_000

/**
 * The calls of a background run that is over. Home shows no such run, so the ledger holds what somebody
 * read of it while it ran, if anything: the agents' records are read once more after its last call, and
 * the task's own folder keeps that they were.
 */
async function backgroundCalls(
  ctx: Ctx,
  task: Task,
  ended: number,
  known: LedgerCall[],
): Promise<LedgerCall[]> {
  const read = join(task.runtimeDir, "run-usage-read")
  if (await ctx.fs.exists(read)) return known
  try {
    await taskCost(ctx, task)
    const { rows } = await readTaskLedger(ctx, task.runtimeDir)
    const answered = rows.some(({ at }) => at !== null && at >= ended)
    if (answered || ctx.clock.now() - ended > LAST_ANSWER_MS) await ctx.fs.writeFile(read, "")
    return rows
  } catch {
    return known
  }
}

/** One read of the ledger for a whole list of runs. */
export async function stageUsageReader(ctx: Ctx) {
  const byTask = Map.groupBy(await readLedger(ctx), (call) => call.task)
  return async (
    projectId: string,
    run: Pick<FactoryRunRow, "taskSlug" | "attempts">,
    task: Task | null,
  ) => {
    const known = run.taskSlug
      ? (byTask.get(taskRuntimeDir(ctx, projectId, run.taskSlug)) ?? [])
      : []
    const over = run.attempts.length > 0 && run.attempts.every(({ endedAt }) => endedAt !== null)
    const recorded = run.attempts.some(({ usage }) => usage)
    const calls =
      over && !recorded && task?.factory?.background
        ? await backgroundCalls(
            ctx,
            task,
            Math.max(...run.attempts.map(({ endedAt }) => endedAt ?? 0)),
            known,
          )
        : known
    return {
      stageUsage: stageUsage(run.attempts, calls),
      ...(run.attempts.length > 0 ? { usage: runUsage(run.attempts, calls) } : {}),
    }
  }
}
