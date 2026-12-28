// `task start`'s three ways in: a request at Plan (or a Chat), a plan the person already has, and a
// review. `taskStart` in next.ts picks the way; each reply leaves through `finish`.

import { type Ctx, ok, type Result } from "../ctx.ts"
import { type SharedStart, startFromDesign } from "../server/task-design.ts"
import type { Answers } from "./config-values.ts"
import { factoryStartPayload } from "./factory-runtime/stage-compass.ts"
import { flowStepOf } from "./flow.ts"
import { movesOf } from "./next/moves.ts"
import { planPayload, planText } from "./next/plan.ts"
import type { NextPayload } from "./next/shared.ts"
import { waitingShips } from "./next/ship.ts"
import { askPlaceFirst, startedPayload } from "./next/start.ts"
import { finish } from "./next.ts"
import { onceText } from "./next-brief.ts"
import type { RepoRef } from "./paths.ts"
import { reviewBrief } from "./review/review-only-brief.ts"
import { startReviewTask } from "./review/review-only-start.ts"
import { adoptPlan } from "./share/open-plan.ts"
import { type OriginalSource, originalFile } from "./task/adoption.ts"
import { titleForAgent } from "./task/adoption-context.ts"
import { startTask } from "./task/startup.ts"
import type { Task, TaskType } from "./task/store.ts"

type Reply = Promise<Result<NextPayload>>

export type StartOptions = {
  type?: TaskType
  title?: string
  answers?: Answers
  /** A start by a script: no agent session takes the task; it waits on Home. */
  script?: boolean
  /** The person's own plan, kept as given; the Plan maps it. */
  fromPlan?: OriginalSource
  /** The page someone shared that the task builds from, and the person's words beside it. */
  design?: { words: string; start: SharedStart }
}

/**
 * `task start --from-plan <file|->`: a task from a plan the person already has. The plan is kept as
 * given (task/adoption.ts) and the task enters the Plan, which maps it. Sending the same plan again
 * from this session continues the task it started.
 */
export async function startFromPlan(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
  options: StartOptions,
): Reply {
  const adopted = await adoptPlan(ctx, repo, source, {
    type: options.type === "feature" || options.type === "bugfix" ? options.type : undefined,
    title: options.title,
    ...startTaskOptions(options),
  })
  if (!adopted.ok) return adopted
  const { task, created } = adopted.data
  const message = `${created ? "Started a new task" : "Continuing the task"} from your existing plan: ${task.slug}. The plan is kept exactly as given in ${await originalFile(ctx, task)}; the Plan maps it.`
  if (options.script === true)
    return ok({ ...waitingAtPlan(task), title: await titleForAgent(ctx, task), message })
  const payload = await planPayload(ctx, task)
  const raw = {
    ...payload,
    ...(created ? { created: true } : { already: true }),
    message,
    ...(await askPlaceFirst(ctx, task, String(payload.instructions ?? ""), message)),
  }
  const deduped = await onceText(ctx, task, "plan", raw, {
    setAlready: false,
    baseText: planText(task),
  })
  return finish(ctx, task, "task start", ok(deduped))
}

/** The answers and script mark `startTask` takes from a start's options, each only when given. */
function startTaskOptions(options: StartOptions) {
  return {
    ...(options.answers !== undefined ? { answers: options.answers } : {}),
    ...(options.script === true ? { script: true as const } : {}),
  }
}

/** A script's start waits on Home for an agent: the reply names the task and its step. */
function scriptedStart(task: Task, step: string | null): NextPayload {
  return { task: task.slug, id: `${task.repoId}~${task.slug}`, title: task.title, step }
}

const waitingAtPlan = (task: Task): NextPayload => ({
  ...scriptedStart(task, "plan"),
  moves: movesOf({ stage: "plan", gate: "none" }),
})

/**
 * `task start --type review ["<pull request link>"]`: what it checks is found first, so a link gh cannot
 * read starts no task; then the review's text.
 */
export async function startReview(
  ctx: Ctx,
  repo: RepoRef,
  request: string,
  options: StartOptions,
): Reply {
  const started = await startReviewTask(ctx, repo, request, {
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...startTaskOptions(options),
  })
  if (!started.ok) return started
  const { task, created } = started.data
  // A script's start waits on Home for an agent, as any task a script starts.
  if (options.script === true) return ok(scriptedStart(task, null))
  return finish(
    ctx,
    task,
    "task start",
    ok({ ...(await reviewBrief(ctx, task)), ...(created ? { created: true } : { already: true }) }),
  )
}

/** A request at Plan, or a Chat: its brief, and the place question when nothing is chosen. */
export async function startWorkflowTask(
  ctx: Ctx,
  repo: RepoRef,
  request: string,
  options: StartOptions,
): Reply {
  const asked = {
    ...(options.type !== undefined ? { type: options.type } : {}),
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...startTaskOptions(options),
  }
  const started = await (options.design
    ? startFromDesign(ctx, repo, options.design, asked)
    : startTask(ctx, repo, request, asked))
  if (!started.ok) return started
  const { task, created } = started.data
  const chat = task.type === "chat"
  // A factory that starts at a stage of its own (Bugfix's Reproduce) answers with that stage.
  const own = chat ? null : await factoryStartPayload(ctx, task, created)
  if (own !== null)
    return options.script === true
      ? ok({ ...scriptedStart(task, flowStepOf(task.stage)), ...own })
      : finish(ctx, task, "task start", ok(own))
  if (options.script === true)
    return ok(
      chat
        ? { ...scriptedStart(task, "chat"), moves: movesOf({ stage: "chat" }) }
        : waitingAtPlan(task),
    )
  const payload = await startedPayload(ctx, repo, task, created)
  const waiting = (await waitingShips(ctx, repo)).map(({ slug }) => ({
    task: slug,
    command: `qualitylayer ship --task ${slug}`,
  }))
  const deduped = chat
    ? payload
    : await onceText(ctx, task, "plan", payload, { setAlready: false, baseText: planText(task) })
  return finish(
    ctx,
    task,
    "task start",
    ok(waiting.length ? { ...deduped, ship_waiting: waiting } : deduped),
  )
}
