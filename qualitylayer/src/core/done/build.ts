// The build's records: what the checkout held when the Plan was approved, who builds, and the move of a
// task to the checkout its code stands in. Nobody declares a build: the approval starts it, and the
// session that works on it leads it.

import { adoptPlan } from "#engine"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { implementLogPath } from "../docs/build-log.ts"
import { readBuildStart, recordBuildStart } from "../git/build-start.ts"
import { noteBuildLead } from "../next/build-lead.ts"
import { recordApproval, recordHandoff } from "../next/implement.ts"
import { refused } from "../next/refusal.ts"
import type { RepoRef } from "../paths.ts"
import { appendEvent, resolveTask, type Task } from "../task/store.ts"

/** The Plan is approved: the base, the branch and what lay in the checkout before the build, once. */
export async function recordApprovedBuild(ctx: Ctx, task: Task): Promise<void> {
  await recordApproval(ctx, task)
  await recordHandoff(ctx, task)
  if (await buildStarted(ctx, task)) return
  await recordBuildStart(ctx, task)
  await appendEvent(ctx, task, { event: "implement_started", agent: detectAgent(ctx.env) })
}

/** This session builds the task from now on. */
export async function noteBuilder(ctx: Ctx, task: Task): Promise<void> {
  await noteBuildLead(ctx, task)
}

/** Whether the build began: its start is on record. */
export async function buildStarted(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir"> & Partial<Pick<Task, "dir">>,
): Promise<boolean> {
  if ((await readBuildStart(ctx, task)) !== null) return true
  // Until version 17: a build of 16.0 whose start Git could not read has its log alone.
  return task.dir !== undefined && ctx.fs.exists(implementLogPath({ dir: task.dir }))
}

/** The task lives in this checkout from now on: its documents come from the one that has them. */
export async function takeTaskHere(
  ctx: Ctx,
  repo: RepoRef,
  slug: string | null,
): Promise<Result<Task>> {
  const adopted = await adoptPlan(ctx, repo, slug)
  if (!adopted.ok) return adopted
  const task = await resolveTask(ctx, repo)
  return task === null
    ? refused("No open task in this repository.", [
        { what: "a task", move: 'qualitylayer task start "<request>"' },
      ])
    : ok(task)
}
