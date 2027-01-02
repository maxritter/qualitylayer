// Whether a command records a decision of the person's: typed at a terminal of their own, or quoted
// by the agent with `--asked` from what they typed in this session, a message or an answer in the
// agent's question dialog, since the decision opened.
// The agent reads whether the words decide it; what is checked here is only that they are the person's.

import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { aboutPart, type LedPart } from "../../core/handoff/part-lead.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { askedInChat, type Said, type Wish, whoDecides } from "../../core/run/person-asked.ts"
import { answeredAnother } from "../../core/task/picked-calls.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"

/** `since`: when the decision opened, for only words from after it count. */
export type Decision = Pick<Wish, "quote" | "what" | "command" | "latest"> & {
  since: number
  /** The part of its large change this session passes the words on for. */
  part?: LedPart | null
}

/**
 * The person's message that decides this, null when they are at a terminal of their own; else why the
 * quoted words are not theirs.
 */
export async function personDecides(
  ctx: Ctx,
  task: Task,
  { part, ...decision }: Decision,
): Promise<Result<Said | null>> {
  const caller = whoDecides(ctx, decision.what)
  if (!caller.ok) return caller
  if (caller.data === null) return ok(null)
  if (part)
    return askedInChat(ctx, caller.data, { ...decision, judged: true, about: aboutPart(ctx, part) })
  const foreign = await foreignBuildLead(ctx, task)
  if (foreign !== null) return foreignLeadRefusal(foreign.message, task.slug)
  const elsewhere = await answeredAnother(ctx, task)
  const wish = { ...decision, about: aboutTask(ctx, task), judged: true, elsewhere }
  return askedInChat(ctx, caller.data, wish)
}
