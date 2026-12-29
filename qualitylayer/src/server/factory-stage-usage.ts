// What each stage of a factory's run took: the agents' working time and every token they used. Both
// come from the cost ledger Home already keeps per task, so listing runs opens no transcript.

import type { LedgerCall } from "../core/cost/ledger.ts"
import { readLedger } from "../core/cost/ledger.ts"
import { activeMs } from "../core/cost/task-cost-buckets.ts"
import { ownValue } from "../core/own-value.ts"
import { taskRuntimeDir } from "../core/paths.ts"
import type { Ctx } from "../ctx.ts"
import type { FactoryRunRow, FactoryStageUsage, StageAttemptRecord } from "../factory-contracts.ts"

const tokensOf = (call: LedgerCall): number =>
  call.input + call.output + call.cacheRead + call.cacheWrite

const tokensIn = (calls: readonly LedgerCall[]) => ({
  tokens: calls.reduce((sum, call) => sum + tokensOf(call), 0),
  cached: calls.reduce((sum, call) => sum + call.cacheRead, 0),
})

/** The whole run, from its start to its last stage's end: several stages may end within one call. */
function runUsage(attempts: readonly StageAttemptRecord[], calls: readonly LedgerCall[]) {
  const from = Math.min(...attempts.map((attempt) => attempt.startedAt))
  const until = Math.max(...attempts.map((attempt) => attempt.endedAt ?? Number.POSITIVE_INFINITY))
  // The call that ended the run answers after it: its tokens belong to the run too.
  const next = calls.flatMap(({ at }) => (at !== null && at >= until ? [at] : []))
  const last = next.length > 0 ? Math.min(...next) : until
  const own = calls.filter(({ at }) => at !== null && at >= from && at <= last)
  return { ms: activeMs(own.flatMap(({ at }) => at ?? [])), ...tokensIn(own) }
}

/** A stage's own time where no agent call was read: a stage of commands has none. */
function attemptUsage(attempt: StageAttemptRecord, calls: readonly LedgerCall[]) {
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
    const { ms, tokens, cached } = attemptUsage(attempt, calls)
    const before = ownValue(usage, attempt.stageId) ?? { ms: 0, tokens: 0, cached: 0 }
    usage[attempt.stageId] = {
      ms: before.ms + ms,
      tokens: before.tokens + tokens,
      cached: before.cached + cached,
    }
  }
  return usage
}

/** One read of the ledger for a whole list of runs. */
export async function stageUsageReader(ctx: Ctx) {
  const byTask = Map.groupBy(await readLedger(ctx), (call) => call.task)
  return (projectId: string, run: Pick<FactoryRunRow, "taskSlug" | "attempts">) => {
    const calls = run.taskSlug
      ? (byTask.get(taskRuntimeDir(ctx, projectId, run.taskSlug)) ?? [])
      : []
    return {
      stageUsage: stageUsage(run.attempts, calls),
      ...(run.attempts.length > 0 ? { usage: runUsage(run.attempts, calls) } : {}),
    }
  }
}
