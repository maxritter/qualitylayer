// Whether the person asked for the pull request `ship create` opens.

import { FINAL, readGate, settle } from "../../core/gate/gate.ts"
import { requestPicked } from "../../core/gate/request-picked.ts"
import { ledPart, saidToLead } from "../../core/handoff/part-lead.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { personAsked, whoDecides } from "../../core/run/person-asked.ts"
import { askableSince } from "../../core/ship/publish-gate.ts"
import { picksFromRecord } from "../../core/task/picker-completion.ts"
import type { Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { requireOwnTask } from "./shared.ts"
import { shownTask } from "./ship-status.ts"

/**
 * An approval the person just gave in this session's dialog, applied: the click may stand in the client's
 * record only, or its hook may be closing the task at this moment.
 */
async function approvalTaken(ctx: Ctx, task: Task): Promise<void> {
  await picksFromRecord(ctx, task)
  const gate = await readGate(ctx, task)
  if (gate?.target === FINAL && gate.decision === "approved") await settle(ctx, task, gate)
}

/**
 * The task as its page shows it, once the person asked for its pull request: by the choice that opens
 * it in the dialog of this session, or in words of theirs. One that is open already (`opened`) they may
 * have asked for at any time since the task began.
 */
export async function askedFor(ctx: Ctx, quote: string | undefined, opened = false) {
  const part = await ledPart(ctx)
  const own = part ? null : await requireOwnTask(ctx)
  if (own?.ok && own.data.stage !== "shipped") await approvalTaken(ctx, own.data)
  const shown = await shownTask(ctx, part?.task)
  if (!shown.ok) return shown
  const { task } = shown.data
  const what = opened ? "names the task's pull request" : "creates a pull request"
  const caller = whoDecides(ctx, what)
  if (caller.ok && caller.data !== null && (await requestPicked(ctx, task, caller.data)))
    return shown
  const allowed = await personAsked(ctx, {
    quote,
    what,
    ...(part ? saidToLead(ctx, part) : { about: aboutTask(ctx, task) }),
    since: opened && !part ? task.created : await askableSince(ctx, task),
    judged: true,
  })
  return allowed.ok ? shown : allowed
}
