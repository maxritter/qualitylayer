// Transfer an open task's session ownership to the calling session, which gets the task's one text.
// Reaps dead/lingering hosts automatically; refuses live runs owned by another session unless forced.

import { join } from "node:path"
import { messageOf, moveStateOf } from "#engine"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { noteCostSession } from "../cost/index.ts"
import { noteBuilder, takeTaskHere } from "../done/build.ts"
import { stageStands } from "../factory-runtime/stage-compass.ts"
import { flowStepOf } from "../flow.ts"
import { ownStep } from "../live/record.ts"
import { BUILD_STAGES } from "../next/shared.ts"
import { applyDecision, wrongCheckout } from "../next-build.ts"
import { type RepoRef, resolveBoundRepo, taskRuntimeDir } from "../paths.ts"
import { taskTextReply } from "../task-text.ts"
import { isArchived } from "./archive.ts"
import { bindSession, boundSlug, clearTaskBindings, sessionKey } from "./binding.ts"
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
  then_do?: string
  phase?: string
  instructions?: string
}

/** Refuses, or stops, the runs another session still has on the task. */
type Free = (task: Task) => Promise<Result<unknown>>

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
  free: Free,
): Promise<Result<Task>> {
  const found = tasks.find(
    (entry) => entry.slug === named || `${entry.repoId}~${entry.slug}` === named,
  )
  // The task's documents are in another checkout of this repository: they come to this one.
  const slug = found?.slug ?? named.split("~").at(-1) ?? named
  const elsewhere = !found || (await wrongCheckout(ctx, found)) !== null
  if (elsewhere && (await heldElsewhere(ctx, repo, slug)))
    return takeTaskHere(ctx, repo, slug, free)
  const lost = found ? null : await lostIdentity(ctx, repo)
  if (lost !== null) return err({ code: "task_unreadable", message: lost.message })
  if (!found)
    return err({
      code: "no_task",
      message: `No task named ${named} in this repository. \`qualitylayer tasks\` lists them.`,
    })
  return validateTakeoverTarget(ctx, found)
}

/** The task this session already works on. */
function ownSlug(ctx: Ctx, repo: RepoRef): string | null {
  const key = sessionKey(ctx.env)
  return key === null ? null : boundSlug(ctx, repo.id, key)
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

/** Whether another checkout of this repository holds an approved task by this name. */
const heldElsewhere = (ctx: Ctx, repo: RepoRef, slug: string): Promise<boolean> =>
  ctx.fs.exists(join(taskRuntimeDir(ctx, repo.id, slug), "handoff.json"))

async function resolveTakeoverTask(
  ctx: Ctx,
  explicit: string | undefined,
  free: Free,
): Promise<Result<Task>> {
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const tasks = await listTasks(ctx, repo.data)
  const named = (explicit ?? ctx.env.get("QUALITYLAYER_TASK"))?.trim()
  const own = named ?? ownSlug(ctx, repo.data)
  return own
    ? findNamedTakeoverTask(ctx, repo.data, tasks, own, free)
    : findSoleOpenTask(ctx, tasks)
}

const SOURCES =
  "Before you change the approach, open the sources the Plan rests on; a summary is not the source."

/** What the session that takes a task works by: the task's one text, and where it stands. */
async function textOf(ctx: Ctx, task: Task, message: string): Promise<Record<string, unknown>> {
  if (flowStepOf(task.stage) === null || task.type === "review")
    return { then_do: `qualitylayer next --json --task ${task.slug}` }
  const { state } = await moveStateOf(ctx, task)
  const stands = (await stageStands(ctx, task)) ?? messageOf(task, state)
  return taskTextReply(ctx, task, `${message} ${SOURCES} ${stands}`)
}

/** Transfer session ownership of an open task to the calling session. */
export async function takeoverTask(
  ctx: Ctx,
  options: TakeoverOptions = {},
): Promise<Result<TakeoverResult>> {
  const force = options.force === true
  const target = await resolveTakeoverTask(ctx, options.slug, (task) =>
    settleOtherRuns(ctx, task, force),
  )
  if (!target.ok) return target
  const settled = await settleOtherRuns(ctx, target.data, force)
  if (!settled.ok) return settled
  const stoppedRuns = settled.data
  // What the person decided meanwhile counts first: an approved Plan is taken as its build.
  const applied = await applyDecision(ctx, target.data)
  if (!applied.ok) return applied
  const { task } = applied.data

  const owningCtx: Ctx = ctx.visitsTask ? { ...ctx, visitsTask: false } : ctx
  const previous = await readSession(owningCtx, task)
  const previousAgent = previous?.agent
  const agent = detectAgent(owningCtx.env)
  const key = sessionKey(owningCtx.env)

  await clearTaskBindings(owningCtx, task, { closeWorking: false })
  await bindSession(owningCtx, task)
  await ownStep(owningCtx, task)
  await touchSession(owningCtx, task, agent, "busy")
  if (previous !== null && previous.checkout !== task.repoRoot) {
    await setCheckout(owningCtx, task, task.repoRoot)
  }
  await noteCostSession(owningCtx, task)
  if (BUILD_STAGES.includes(task.stage) && task.type !== "review")
    await noteBuilder(owningCtx, task)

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
    ...(await textOf(owningCtx, task, message)),
  })
}
