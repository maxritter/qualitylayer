// The build's records: what the checkout held when the Plan was approved, who builds, and the move of a
// task to the checkout its code stands in. Nobody declares a build: the approval opens it, and the
// session that works on it leads it.

import { adoptPlan } from "#engine"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { readBuildStart, recordBuildStart } from "../git/build-start.ts"
import { finishPlannerForOutsideBuild } from "../handoff/outside.ts"
import { ownStep } from "../live/record.ts"
import { noteBuildLead, readBuildLead } from "../next/build-lead.ts"
import { recordApproval, recordHandoff } from "../next/implement.ts"
import { refused } from "../next/refusal.ts"
import type { RepoRef } from "../paths.ts"
import { managed } from "../run/bind.ts"
import type { RunRecord } from "../run/contracts.ts"
import { dropWakes } from "../run/pending-wake.ts"
import { clearPendingHandover, tryPromoteForImplement } from "../run/promote-build.ts"
import { listRuns } from "../run/registry.ts"
import {
  appendEvent,
  loadTask,
  resolveTask,
  setCheckout,
  type Task,
  touchSession,
} from "../task/store.ts"

/** The Plan is approved: the base, the branch and what lay in the checkout before the build, once. */
export async function recordApprovedBuild(ctx: Ctx, task: Task): Promise<void> {
  await recordApproval(ctx, task)
  await recordHandoff(ctx, task)
  if ((await readBuildStart(ctx, task)) === null) await recordBuildStart(ctx, task)
}

/** This session builds the task from now on. */
export async function noteBuilder(ctx: Ctx, task: Task): Promise<void> {
  const first = !(await buildStarted(ctx, task))
  const agent = detectAgent(ctx.env)
  // Admission succeeds before a new builder is published.
  await touchSession(ctx, task, agent)
  await noteBuildLead(ctx, task)
  await ownStep(ctx, task)
  await setCheckout(ctx, task, task.repoRoot)
  if (!first) return
  // The App's planner goes on as the build; a planner this session replaces is finished.
  const run = managed(ctx)
  if (run !== null)
    await tryPromoteForImplement(ctx, clearPendingHandover(ctx, run), `${task.repoId}~${task.slug}`)
  await finishPlannerForOutsideBuild(ctx, task)
  await dropWakes(ctx, task, "build-start", ({ kind }) => kind === "gate-approved")
  await appendEvent(ctx, task, { event: "implement_started", agent })
}

/** Whether a session took the build. The approval alone starts none. */
export async function buildStarted(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<boolean> {
  return (await readBuildLead(ctx, task)) !== null
}

const COMING_UP = new Set(["starting", "running", "validated"])

/** A session of the App builds the task or comes up to, or its planner hands the build to a fresh one. */
const buildComesUp = (run: RunRecord, id: string): boolean => {
  const { purpose, status, pendingHandover } = run
  if (pendingHandover?.error) return false
  if (status === "running" && pendingHandover?.mode === "fresh" && pendingHandover.task === id)
    return true
  const builds = purpose.kind === "task" && purpose.phase !== "planning"
  return builds && COMING_UP.has(status) && (run.task === id || purpose.task === id)
}

/** Nobody took the approved Plan's build and no session comes up for it: it waits for the person. */
export async function buildWaits(ctx: Ctx, task: Task): Promise<boolean> {
  const id = `${task.repoId}~${task.slug}`
  if (listRuns(ctx.home).some((run) => buildComesUp(run, id))) return false
  return !(await buildStarted(ctx, task))
}

/**
 * The task lives in this checkout from now on: its documents come from the one that has them. `free`
 * lets a session that takes the task over do so; without it another session's build is left alone.
 */
export async function takeTaskHere(
  ctx: Ctx,
  repo: RepoRef,
  slug: string | null,
  free?: (task: Task) => Promise<Result<unknown>>,
): Promise<Result<Task>> {
  const adopted = await adoptPlan(ctx, repo, slug, free)
  if (!adopted.ok) return adopted
  const task = slug === null ? await resolveTask(ctx, repo) : await loadTask(ctx, repo, slug)
  return task === null
    ? refused("No open task in this repository.", [
        { what: "a task", move: 'qualitylayer task start "<request>"' },
      ])
    : ok(task)
}
