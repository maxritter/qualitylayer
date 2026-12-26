// Transfer an open task's session ownership to the calling session.
// Reaps dead/lingering hosts automatically; refuses live runs owned by another session unless forced.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { noteCostSession } from "../cost/index.ts"
import { noteBuildLead, readBuildLead } from "../next/build-lead.ts"
import { type RepoRef, resolveBoundRepo } from "../paths.ts"
import { isArchived } from "./archive.ts"
import { bindSession, clearTaskBindings, sessionKey } from "./binding.ts"
import type { Stage } from "./machine.ts"
import {
  appendEvent,
  EARLIER_LAYOUT_REASON,
  isCurrentLayout,
  isTerminal,
  listTasks,
  lostIdentity,
  patchReadme,
  readmeFrontmatter,
  readSession,
  setCheckout,
  type Task,
  touchSession,
} from "./store.ts"
import { settleOtherRuns } from "./takeover-runs.ts"

export type TakeoverOptions = {
  /** Explicitly requested task slug (positional or --task). */
  slug?: string
  /** Stop any genuinely live managed run owned by another session before taking over. */
  force?: boolean
}

export type TakeoverResult = {
  task: string
  stage: Stage
  agent: string
  previous_agent?: string
  stopped_runs?: string[]
  message: string
  then_do: string
}

async function validateTakeoverTarget(ctx: Ctx, task: Task): Promise<Result<Task>> {
  if (!isCurrentLayout(task)) return err({ code: "earlier_layout", message: EARLIER_LAYOUT_REASON })
  if (await isArchived(ctx, task)) {
    return err({
      code: "bad_args",
      message: `Task ${task.slug} is archived. Restore it first with: qualitylayer task restore ${task.slug}`,
    })
  }
  if (isTerminal(task.stage)) {
    return err({
      code: "bad_args",
      message: `Task ${task.slug} is ${task.stage} and cannot be taken over.`,
    })
  }
  return ok(task)
}

async function findNamedTakeoverTask(
  ctx: Ctx,
  repo: RepoRef,
  tasks: Task[],
  named: string,
): Promise<Result<Task>> {
  const found = tasks.find(
    (entry) => entry.slug === named || `${entry.repoId}~${entry.slug}` === named,
  )
  if (!found) {
    const lost = await lostIdentity(ctx, repo)
    if (lost !== null) return err({ code: "task_unreadable", message: lost.message })
    return err({
      code: "no_task",
      message: `No task named ${named} in this repository. \`qualitylayer tasks\` lists them.`,
    })
  }
  return validateTakeoverTarget(ctx, found)
}

async function findSoleOpenTask(ctx: Ctx, tasks: Task[]): Promise<Result<Task>> {
  const open: Task[] = []
  for (const task of tasks) {
    if (!isCurrentLayout(task) || isTerminal(task.stage)) continue
    if (!(await isArchived(ctx, task))) open.push(task)
  }
  if (open.length === 0) return err({ code: "no_task", message: "no open task in this repository" })
  if (open.length > 1) {
    const slugs = open.map((task) => task.slug).join(", ")
    return err({
      code: "bad_args",
      message: `several open tasks exist (${slugs}); name one with: qualitylayer task takeover <task>`,
    })
  }
  return ok(open[0] as Task)
}

async function resolveTakeoverTask(ctx: Ctx, explicit?: string): Promise<Result<Task>> {
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const tasks = await listTasks(ctx, repo.data)
  const named = (explicit ?? ctx.env.get("QUALITYLAYER_TASK"))?.trim()
  return named ? findNamedTakeoverTask(ctx, repo.data, tasks, named) : findSoleOpenTask(ctx, tasks)
}

/** Transfer session ownership of an open task to the calling session. */
export async function takeoverTask(
  ctx: Ctx,
  options: TakeoverOptions = {},
): Promise<Result<TakeoverResult>> {
  const target = await resolveTakeoverTask(ctx, options.slug)
  if (!target.ok) return target
  const task = target.data
  const force = options.force === true
  const settled = await settleOtherRuns(ctx, task, force)
  if (!settled.ok) return settled
  const stoppedRuns = settled.data

  const owningCtx: Ctx = ctx.visitsTask ? { ...ctx, visitsTask: false } : ctx
  const previous = await readSession(owningCtx, task)
  const previousAgent = previous?.agent
  const agent = detectAgent(owningCtx.env)
  const key = sessionKey(owningCtx.env)

  await clearTaskBindings(owningCtx, task, { closeWorking: false })
  await bindSession(owningCtx, task)
  await touchSession(owningCtx, task, agent, "busy")
  if (previous !== null && previous.checkout !== task.repoRoot) {
    await setCheckout(owningCtx, task, task.repoRoot)
  }
  await noteCostSession(owningCtx, task)
  if ((await readBuildLead(owningCtx, task)) !== null) {
    await noteBuildLead(owningCtx, task)
  }

  const fm = await readmeFrontmatter(owningCtx, task)
  if (fm.startup_owner !== undefined && key !== null && fm.startup_owner !== key) {
    await patchReadme(owningCtx, task, { startup_owner: key }, "task_takeover")
  }

  await appendEvent(owningCtx, task, {
    event: "task_taken_over",
    stage: task.stage,
    agent,
    ...(previousAgent ? { previous_agent: previousAgent } : {}),
    ...(stoppedRuns.length > 0 ? { stopped_runs: stoppedRuns } : {}),
    ...(force ? { force: true } : {}),
  })

  const message =
    stoppedRuns.length > 0
      ? `Took over ${task.slug} at ${task.stage} and stopped ${stoppedRuns.length} prior managed ${stoppedRuns.length === 1 ? "run" : "runs"}.`
      : `Took over ${task.slug} at ${task.stage}.`

  return ok({
    task: task.slug,
    stage: task.stage,
    agent,
    ...(previousAgent ? { previous_agent: previousAgent } : {}),
    ...(stoppedRuns.length > 0 ? { stopped_runs: stoppedRuns } : {}),
    message,
    then_do: `qualitylayer next --json --task ${task.slug}`,
  })
}
