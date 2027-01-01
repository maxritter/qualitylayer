// Whether the page of the stop that waits for the person is still to come: begun, broken, or older than
// the code, while an agent is at work. Where none was begun nothing is waited for: they read the
// document. It decides only when they are called (drawing.ts), never whether they may decide.

import type { Ctx } from "../../ctx.ts"
import { readGate } from "../gate/gate-types.ts"
import { activity } from "../helpers-activity.ts"
import type { LiveSignals } from "../live/liveness.ts"
import { readBackground, readLive } from "../live/read.ts"
import type { Session, Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { agentDraws, goesOn, workedOn } from "./drawing.ts"
import { lookAtStopPage } from "./page.ts"
import { pageOlderThan } from "./record.ts"
import { stopState } from "./standing.ts"
import { currentStop, type Stop, taskStops } from "./stops.ts"

/** Since when the stop is open. */
export type PageDue = { since: number }

type OpenStop = PageDue & { stop: Stop }

/** The stop that waits for the person now, and since when; null while none does. */
export async function openStopOf(ctx: Ctx, task: Task): Promise<OpenStop | null> {
  // A review that is saved waits for the person only once its agent rests (ui/model-lists.ts).
  if (task.type === "review") return null
  const stop = await currentStop(ctx, task)
  if (stop === null) return null
  const { run } = await taskStops(ctx, task)
  if ((await stopState(ctx, task, stop, run)) !== "open") return null
  const documents = stop.surface === "plan" || stop.surface === "verify"
  const since = documents ? (await readGate(ctx, task))?.opened : run?.updatedAt
  return since === undefined ? null : { stop, since }
}

/** The page that is due, or null: it stands, there is none, the stop is not open, or no agent is at work on it. */
export async function pageDue(
  ctx: Ctx,
  task: Task,
  session: Session | null,
  signals?: LiveSignals | null,
): Promise<PageDue | null> {
  const open = await openStopOf(ctx, task)
  if (open === null || open.stop.noPage) return null
  const { stop, since } = open
  // Before the page and the code are read: most tasks that wait have no agent at work.
  const live = signals === undefined ? await readLive(ctx, task).catch(() => null) : signals
  if (!agentDraws(live, session, since, ctx.clock.now())) return null
  const { page, file } = await lookAtStopPage(ctx, task, stop.id)
  // A page that was begun, or is broken, is on its way; one nobody began is none.
  if (page === null) return file === undefined ? null : { since }
  return (await pageOlderThan(ctx, task, stop, page)) === null ? null : { since }
}

/**
 * An agent checks the finished change again, or goes on with it before it asks; one that only moved since
 * its review waits for the person.
 */
export async function recheckRuns(ctx: Ctx, task: Task, session: Session | null): Promise<boolean> {
  const mode = await readVerifyMode(ctx, task)
  if (mode !== "rechecking" && mode !== "yours") return false
  const [signals, helpers, gate, backgroundRunning] = await Promise.all([
    readLive(ctx, task).catch(() => null),
    activity(ctx, task),
    readGate(ctx, task),
    readBackground(ctx, task).catch(() => false),
  ])
  const now = ctx.clock.now()
  if (mode === "rechecking" && workedOn({ signals, session, helpers }, now)) return true
  return goesOn({ ...task, gate, session, helpers, live: { signals, backgroundRunning } }, now)
}

/** `pageDue` for the task's summary, read only for one that waits for the person: no other has a stop open. */
export async function pageDueField(
  ctx: Ctx,
  task: Task,
  at: { waits: boolean; session: Session | null; signals: LiveSignals | null | undefined },
): Promise<{ pageDue?: PageDue }> {
  const due = at.waits ? await pageDue(ctx, task, at.session, at.signals) : null
  return due ? { pageDue: due } : {}
}
