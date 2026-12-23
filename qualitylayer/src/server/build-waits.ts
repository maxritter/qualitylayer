// Whether an approved Plan still waits for its build, for every start nobody clicked: a schedule that
// fires and `build start` from the command line.

import { implementLogPath } from "../core/docs/build-log.ts"
import { readBuildLead } from "../core/next/build-lead.ts"
import { listRuns } from "../core/run/registry.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api-locate.ts"

/** The App's own "build started" test (resolveTaskAction): an implement log or a build lead. */
export async function buildStartedElsewhere(ctx: Ctx, taskId: string): Promise<boolean> {
  const located = await locate(ctx, taskId)
  if (!located.ok) return false
  const { task } = located.data
  if (["verify", "shipped", "abandoned"].includes(task.stage)) return true
  return (await ctx.fs.exists(implementLogPath(task))) || (await readBuildLead(ctx, task)) !== null
}

const COMING_UP = ["validated", "starting", "running"]

/** A build session of the task that the App has up, or is bringing up. */
const buildRuns = (ctx: Ctx, taskId: string): boolean =>
  listRuns(ctx.home).some(
    ({ status, purpose }) =>
      COMING_UP.includes(status) &&
      purpose.kind === "task" &&
      purpose.task === taskId &&
      purpose.phase !== "planning",
  )

/** Refuses a second build beside the one another session leads. */
export async function assertBuildWaits(ctx: Ctx, taskId: string): Promise<void> {
  if (buildRuns(ctx, taskId) || (await buildStartedElsewhere(ctx, taskId)))
    throw new Error(
      "The build of this task has already started. `qualitylayer sessions list` shows its session.",
    )
}
