// The build lead: the session that took the approved Plan's build. It builds and
// verifies the task; another session that names the task is told where the build runs. The App, the
// status line and the waits read the same record.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { sessionKey } from "../task/binding.ts"
import type { Task } from "../task/store.ts"

/** Who leads the build: the session's key (null when its agent names none), since and last seen. */
export type BuildLead = { session: string | null; since: number; heartbeat: number }

export const buildLeadPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "build-lead.json")

/** This session leads the build from now on; its first `since` is kept across calls. */
export async function noteBuildLead(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<void> {
  const before = await readBuildLead(ctx, task)
  const session = sessionKey(ctx.env)
  const now = ctx.clock.now()
  const lead: BuildLead = {
    session,
    since: before !== null && before.session === session ? before.since : now,
    heartbeat: now,
  }
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(buildLeadPath(task), `${JSON.stringify(lead)}\n`)
}

export async function readBuildLead(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<BuildLead | null> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(buildLeadPath(task))) as Partial<BuildLead>
    const since = typeof parsed.since === "number" ? parsed.since : 0
    return {
      session: typeof parsed.session === "string" ? parsed.session : null,
      since,
      heartbeat: typeof parsed.heartbeat === "number" ? parsed.heartbeat : since,
    }
  } catch {
    return null
  }
}

/**
 * The lead, when it is another session; null when the build is free or this session's own. No clock
 * decides it: a session that should take the build over says so (`task takeover`).
 */
export async function otherBuildLead(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<BuildLead | null> {
  const lead = await readBuildLead(ctx, task)
  const mine = sessionKey(ctx.env)
  if (lead === null || lead.session === null || mine === null || lead.session === mine) return null
  return lead
}
