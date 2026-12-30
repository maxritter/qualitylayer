// The build lead: the session that took the approved Plan's build. It builds and
// verifies the task; another session that names the task is told where the build runs. The App, the
// status line and the waits read the same record.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readJson } from "../live/read-files.ts"
import { liveDir, type ProcessRow } from "../live/record.ts"
import { pidAlive } from "../self.ts"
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

/** Whether the agent of this session is known to have ended: what it led is then anybody's to go on with. */
async function hasEnded(ctx: Ctx, task: Pick<Task, "runtimeDir">, session: string) {
  const row = await readJson<ProcessRow>(
    ctx,
    join(liveDir(task.runtimeDir), session, "process.json"),
  )
  return typeof row?.pid === "number" && !pidAlive(row.pid)
}

/**
 * The lead, when it is another session that still runs; null when the build is free or this session's
 * own. No clock decides it: a session that should take a running one's build says so (`task takeover`).
 */
export async function otherBuildLead(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  mine: string | null = sessionKey(ctx.env),
): Promise<BuildLead | null> {
  const lead = await readBuildLead(ctx, task)
  if (lead === null || lead.session === null || mine === null || lead.session === mine) return null
  return (await hasEnded(ctx, task, lead.session)) ? null : lead
}
