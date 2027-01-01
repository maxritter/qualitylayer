// What works on this computer now, as the reason to keep it awake: an agent in a session, a factory's round
// or its report. Looking starts no process.

import { isNativeAgent } from "../core/agents/ids.ts"
import { agentName } from "../core/board/search.ts"
import { knownProjectIds } from "../core/factory-runtime/enabled-automations.ts"
import { type ProcessAtWork, readSchedulerState } from "../core/factory-runtime/scheduler-state.ts"
import { recordLiveness } from "../core/process-info.ts"
import { untouchedRun } from "../core/run/bind.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { listedRun } from "../core/run/listed-run.ts"
import { nativeProcess } from "../core/run/processes.ts"
import { listRuns, readRun } from "../core/run/registry.ts"
import { sessionVerdict } from "../core/run/sessions-view.ts"
import type { Ctx } from "../ctx.ts"
import { describeRun } from "./agent-sessions.ts"
import { hostMayLive } from "./machines/idle-rule.ts"

/** The session found at work, kept so that the next look asks it first and names it without reading its task. */
export type Worker = { run: string; reason: string }

const isAtWork = async (ctx: Ctx, run: RunRecord): Promise<boolean> =>
  listedRun(run) &&
  hostMayLive(run) &&
  // A plain session nobody has typed into has ended no turn, and does nothing.
  !(run.purpose.kind === "terminal" && untouchedRun(run)) &&
  (await sessionVerdict(ctx, run)).state === "working"

function* lastWorkerFirst(ctx: Ctx, last: Worker | null): Generator<RunRecord> {
  const run = last === null ? null : readRun(ctx.home, last.run)
  if (run !== null) yield run
  yield* listRuns(ctx.home)
}

export async function workingSession(ctx: Ctx, last: Worker | null): Promise<Worker | null> {
  for (const run of lastWorkerFirst(ctx, last)) {
    if (!(await isAtWork(ctx, run))) continue
    if (run.id === last?.run) return last
    const { task } = await describeRun(ctx)(run)
    const agent = isNativeAgent(run.agent) ? agentName(run.agent) : "An agent"
    return { run: run.id, reason: `${agent} works on “${task}”.` }
  }
  return null
}

/** `recordLiveness` with the process's start read from the system itself, not through `ps`. */
function processWorks({ pid, ...rest }: ProcessAtWork = {}): boolean {
  if (pid === undefined) return false
  const starts = new Map<number, string>()
  try {
    const start = nativeProcess(pid)?.processStart
    if (start !== undefined) starts.set(pid, start)
  } catch {
    // Unreadable is not ended: it goes on, as for its scheduler.
  }
  return recordLiveness({ ...rest, pid }, starts) !== "dead"
}

export async function workingFactory(ctx: Ctx): Promise<string | null> {
  for (const projectId of await knownProjectIds(ctx)) {
    const { entries } = await readSchedulerState(ctx, projectId)
    for (const [key, { round, report }] of Object.entries(entries)) {
      const factory = `The factory ${key.split("::")[1]}`
      if (processWorks(round)) return `${factory} works in the background.`
      if (processWorks(report)) return `${factory} writes a report.`
    }
  }
  return null
}
