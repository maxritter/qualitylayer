// "Build it", said of a page the person had in front of them: the page becomes the Plan as it is, and
// their words approve that version of it and nothing else.

import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { agentSession } from "../agents/detect.ts"
import { showStopPage } from "../stop/decision.ts"
import { currentStop, planStop } from "../stop/stops.ts"
import { loadTask, type Task } from "../task/store.ts"
import { leaveListToAgent } from "./added-points.ts"
import { record } from "./gate-record.ts"
import { PLAN_TARGET, writeGate } from "./gate-types.ts"
import { lockPath } from "./lock.ts"
import { gateRevision } from "./revision.ts"

/**
 * Approve the Plan's page with the words the person said of it. Whoever calls this knows that they saw
 * this version (task/adoption-shown.ts). Null where the task does not stand at a Plan with a page.
 */
export async function approvePage(ctx: Ctx, task: Task, asked: string): Promise<Task | null> {
  const stop = await planStop(ctx, task)
  if (stop === null || stop.id !== (await currentStop(ctx, task))?.id) return null
  if ((await showStopPage(ctx, task, stop)) === null) return null
  await leaveListToAgent(ctx, task)
  const revision = await gateRevision(ctx, task, PLAN_TARGET)
  // Nobody is asked, so no event says that an approval opened.
  await ctx.fs.withLock(lockPath(task), () =>
    writeGate(ctx, task, {
      id: randomUUID(),
      revision,
      target: PLAN_TARGET,
      opened: ctx.clock.now(),
      decision: "pending",
      session: agentSession(ctx.env),
    }),
  )
  const approved = await record(ctx, task, "approved", { asked })
  const now = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
  return approved.ok && now?.stage === "implement" ? now : null
}
