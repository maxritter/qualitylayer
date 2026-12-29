// `done` while a factory's own stage holds the task, and the factory's words for the stages ahead.

import type { Ctx, Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { DoneOptions, DoneReply } from "../done/types.ts"
import type { Task } from "../task/store.ts"

/** Completes the stage at work; null when a Standard step holds the task. */
export async function doneOwnStage(
  _ctx: Ctx,
  _task: Task,
  _given: DoneOptions,
): Promise<Result<DoneReply> | null> {
  return null
}

/** The factory's words for the stage at work and the Standard stages after it, up to the next stop. */
export function wordsAhead(_run: ResolvedFactoryRun): string {
  return ""
}
