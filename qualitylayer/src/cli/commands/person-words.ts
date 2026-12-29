// Whether a command records a decision of the person's: typed at a terminal of their own, or quoted
// by the agent with `--asked` from a message they typed in this session since the decision opened.

import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { whoDecides } from "../../core/run/person-asked.ts"
import {
  ASK_REFUSAL,
  approvalAsked,
  approves,
  NOT_AN_APPROVAL,
  NOT_THEIRS,
  responseAsked,
} from "../../core/task/prompts.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

/** The person decides at their own terminal, or `words` are theirs since `since`; else why not. */
export async function personDecides(
  ctx: Ctx,
  task: Task,
  words: string | undefined,
  options: { since: number; approving?: boolean; missing: string },
): Promise<Result<{ atTerminal: boolean }>> {
  const caller = whoDecides(ctx, "decides this")
  if (caller.ok && caller.data === null) return ok({ atTerminal: true })
  if (!words?.trim()) return err({ code: "bad_args", message: options.missing })
  if (!caller.ok) return caller
  const foreign = await foreignBuildLead(ctx, task)
  if (foreign !== null) return foreignLeadRefusal(foreign.message, task.slug)
  const session = caller.data?.session ?? null
  const theirs = options.approving
    ? await approvalAsked(ctx, task, session, words, { after: options.since })
    : await responseAsked(ctx, task, session, words, options.since)
  const notApproved = approves(words) ? ASK_REFUSAL : NOT_AN_APPROVAL
  const message = options.approving ? notApproved : NOT_THEIRS
  return theirs ? ok({ atTerminal: false }) : err({ code: "bad_args", message })
}
