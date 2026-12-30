// Whether the finished change waits for the person. Only a command of theirs, or their own words to
// one, lets it go without them, and only for that task: no setting does, and nothing the agent writes.

import type { Ctx } from "../../ctx.ts"
import { readEvents, type Task } from "../task/store.ts"

/** What a command records in the task's events. */
export type FinalApproval = "ask" | "skip"

/** The person's message that let it go, and since when their words count for it. */
export type LetGo = { since: number; asked?: string }

export async function finalLetGo(ctx: Ctx, task: Task): Promise<LetGo | null> {
  const last = (await readEvents(ctx, task)).findLast((event) => event.final_approval !== undefined)
  if (last?.final_approval !== "skip") return null
  const { asked, said_at: said, ts } = last
  return {
    since: Number(said ?? ts),
    ...(typeof asked === "string" ? { asked } : {}),
  }
}
