// Whether a command records a decision of the person's: typed at a terminal of their own, or quoted
// by the agent with `--asked` from a message they typed in this session since the decision opened.
// The agent reads whether the words decide it; what is checked here is only that they are the person's.

import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { askedInChat, type Said, type Wish, whoDecides } from "../../core/run/person-asked.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"

/** `since`: when the decision opened, for only words from after it count. */
export type Decision = Pick<Wish, "quote" | "what"> & { since: number }

/**
 * The person's message that decides this, null when they are at a terminal of their own; else why the
 * quoted words are not theirs.
 */
export async function personDecides(
  ctx: Ctx,
  task: Task,
  decision: Decision,
): Promise<Result<Said | null>> {
  const caller = whoDecides(ctx, decision.what)
  if (!caller.ok) return caller
  if (caller.data === null) return ok(null)
  const foreign = await foreignBuildLead(ctx, task)
  if (foreign !== null) return foreignLeadRefusal(foreign.message, task.slug)
  return askedInChat(ctx, caller.data, { ...decision, about: aboutTask(ctx, task), judged: true })
}
