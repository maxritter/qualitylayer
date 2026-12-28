// Where the task's agent asks in its own window, the App takes no answer: a page from before, a second
// browser or a side panel is told where to answer. The rule itself is core/task/asked-there.ts.

import { readLive } from "../core/live/read.ts"
import { approvedThere, askedThere, askedThereMessage } from "../core/task/asked-there.ts"
import { openQuestion } from "../core/task/question.ts"
import { readBatch } from "../core/task/question-batch.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"

const signalsOf = (ctx: Ctx, task: Task) => readLive(ctx, task).catch(() => null)

/** Refused while the agent asks this open question itself. A question that is settled asks nobody. */
export async function refuseAskedThere(ctx: Ctx, task: Task, id: string): Promise<Result<null>> {
  const open = [
    await openQuestion(ctx, task),
    ...((await readBatch(ctx, task))?.questions ?? []),
  ].find((question) => question?.id === id)
  if (open == null || !askedThere(task, [open], await signalsOf(ctx, task), ctx.clock.now()))
    return ok(null)
  return err({ code: "held", message: askedThereMessage("question") })
}

/** Refused while the agent asks for the task's approvals itself. */
export async function refuseApprovedThere(ctx: Ctx, task: Task): Promise<Result<null>> {
  if (!approvedThere(task, await signalsOf(ctx, task), ctx.clock.now())) return ok(null)
  return err({ code: "held", message: askedThereMessage("approval") })
}
