// The rounds of the independent review a task holds, as the pages, the exports and `done` read them.

import type { Ctx } from "../../ctx.ts"
import { readRounds } from "../done/rounds.ts"
import type { Task } from "../task/store.ts"
import type { Iteration, Verdict } from "./build-log-iterations.ts"
import { sectionText } from "./section-text.ts"

export { type Iteration, sectionText, type Verdict }

export type BuildLog = { verification: Iteration[] }

type LogTask = Pick<Task, "dir"> & Partial<Pick<Task, "runtimeDir">>

export async function readBuildRecord(ctx: Ctx, task: LogTask): Promise<BuildLog> {
  return { verification: await readRounds(ctx, task) }
}

export function lastIteration(log: Pick<BuildLog, "verification">): Iteration | null {
  return log.verification.at(-1) ?? null
}

/**
 * The last round QualityLayer read and counted (`n` up to the task's `iterations`). One
 * written after it is not evidence yet.
 */
function lastCountedIteration(
  log: Pick<BuildLog, "verification">,
  counted: number,
): Iteration | null {
  return log.verification.findLast((iteration) => iteration.n <= counted) ?? null
}

/**
 * The round a page shows: the last counted one while the agents work in Verify, the last one
 * recorded once the person reviews the change or Verify has ended.
 */
export function readableIteration(
  log: Pick<BuildLog, "verification">,
  task: { stage: string; iterations: number },
  reviewing: boolean,
): Iteration | null {
  return task.stage === "verify" && !reviewing
    ? lastCountedIteration(log, task.iterations)
    : lastIteration(log)
}
