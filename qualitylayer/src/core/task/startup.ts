// One startup journal per real session. It reserves a task before writing its Plan file, so an
// exact retry of the same request continues that task instead of starting a second one.
import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { FactoryLaunchSelection, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { detectAgent } from "../agents/detect.ts"
import { readConfig } from "../config.ts"
import type { Answers } from "../config-values.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"
import { placeFor } from "./answers.ts"
import { sessionKey } from "./binding.ts"
import { factoryTaskType, resolveTaskLaunch } from "./factory-start.ts"
import { isOneStepType } from "./kinds.ts"
import { askPlace } from "./question-app.ts"
import {
  createTask,
  loadTask,
  readmeFrontmatter,
  reserveTaskSlug,
  type Task,
  type TaskType,
  taskTitle,
  touchSession,
} from "./store.ts"

type Startup = {
  owner: string
  repoId: string
  root: string
  slug: string
  words: string
  title: string
  type: TaskType
  answers?: Answers
  factory?: FactoryLaunchSelection
  complete: boolean
}
const validSlug = (slug: unknown): slug is string =>
  typeof slug === "string" && /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
const bad = (message: string) => err({ code: "bad_args", message })

const TASK_TYPES = new Set<string>(["feature", "bugfix", "chat", "review"])
const ANSWER_PLACES = new Set<string>(["app", "terminal"])

function validRecord(value: Startup, key: string, repo: RepoRef): boolean {
  if (!value || value.owner !== key || value.repoId !== repo.id || value.root !== repo.root)
    return false
  if (!validSlug(value.slug) || typeof value.words !== "string" || typeof value.title !== "string")
    return false
  if (!TASK_TYPES.has(value.type) || typeof value.complete !== "boolean") return false
  return value.answers === undefined || ANSWER_PLACES.has(value.answers)
}

async function startScriptTask(
  ctx: Ctx,
  repo: RepoRef,
  params: {
    request: string
    title: string
    type: TaskType
    answers?: Answers
    factory?: FactoryLaunchSelection
    factoryRun?: ResolvedFactoryRun
    origin?: "existing-plan"
  },
): Promise<Result<{ task: Task; created: boolean }>> {
  // Whatever session the script runs in neither owns the task nor is asked about it, and an
  // identical call is a second task. No session is attached to answer in a terminal, so the task
  // asks in the App, on a server with no screen too, unless the person chose a place themselves.
  const config = await readConfig(ctx)
  const place =
    params.answers !== undefined || config.answerPlaceChosen
      ? placeFor(config, ctx.env, params.answers, undefined, "unknown")
      : { answers: "app" as const, approvals: "app" as const }
  const task = await createTask(ctx, repo, params.request, {
    title: params.title,
    type: params.type,
    answers: place.answers,
    approvals: place.approvals,
    ...(params.factory ? { factory: params.factory } : {}),
    ...(params.factoryRun ? { factoryRun: params.factoryRun } : {}),
    ...(params.origin ? { origin: params.origin } : {}),
  })
  return ok({ task, created: true })
}

async function readStartupJournal(
  ctx: Ctx,
  journal: string,
  key: string,
  repo: RepoRef,
): Promise<Result<Startup | null>> {
  if (!(await ctx.fs.exists(journal))) return ok(null)
  let previous: Startup
  try {
    previous = JSON.parse(await ctx.fs.readFile(journal)) as Startup
  } catch {
    return bad("startup journal is unreadable; no task was overwritten")
  }
  return validRecord(previous, key, repo)
    ? ok(previous)
    : bad("startup journal has an invalid task or owner; no task was overwritten")
}

function sameFactorySelection(
  a: FactoryLaunchSelection | undefined,
  b: FactoryLaunchSelection | undefined,
): boolean {
  if (a === undefined && b === undefined) return true
  if (a === undefined || b === undefined) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

const isStarting = (task: Task | null, type: TaskType): boolean =>
  task?.type === type && (task.stage === "plan" || task.stage === "chat")

async function shouldRetryStartup(
  ctx: Ctx,
  repo: RepoRef,
  params: {
    project: string
    key: string
    previous: Startup | null
    request: string
    type: TaskType
    factory?: FactoryLaunchSelection
  },
): Promise<boolean> {
  const { previous, request, type, project, key, factory } = params
  if (!previous || previous.words !== request || previous.type !== type) return false
  if (!sameFactorySelection(previous.factory, factory)) return false
  if (!previous.complete) return true
  if (!isStarting(await loadTask(ctx, repo, previous.slug), type)) return false
  const binding = await ctx.fs
    .readFile(join(project, "sessions", `${key}.json`))
    .then((text) => JSON.parse(text) as { slug?: string })
    .catch(() => null)
  return binding?.slug === previous.slug
}

async function startLockedSessionTask(
  ctx: Ctx,
  repo: RepoRef,
  params: {
    key: string
    project: string
    journal: string
    request: string
    title: string
    type: TaskType
    answers?: Answers
    factory?: FactoryLaunchSelection
    factoryRun?: ResolvedFactoryRun
    origin: { origin?: "existing-plan" }
    finish: (task: Task, created: boolean) => Promise<Result<{ task: Task; created: boolean }>>
  },
): Promise<Result<{ task: Task; created: boolean }>> {
  const loaded = await readStartupJournal(ctx, params.journal, params.key, repo)
  if (!loaded.ok) return loaded
  const previous = loaded.data
  const retry = await shouldRetryStartup(ctx, repo, {
    project: params.project,
    key: params.key,
    previous,
    request: params.request,
    type: params.type,
    factory: params.factory,
  })
  const record: Startup =
    retry && previous
      ? previous
      : {
          owner: params.key,
          repoId: repo.id,
          root: repo.root,
          slug: await reserveTaskSlug(ctx, repo, params.title),
          words: params.request,
          title: params.title,
          type: params.type,
          answers: params.answers,
          ...(params.factory ? { factory: params.factory } : {}),
          complete: false,
        }
  await ctx.fs.mkdir(join(params.project, "sessions"))
  await ctx.fs.atomicWrite(params.journal, `${JSON.stringify(record, null, 2)}\n`)
  const existed = await loadTask(ctx, repo, record.slug)
  const task = await createTask(ctx, repo, record.words, {
    title: record.title,
    type: record.type,
    answers: record.answers,
    ...(params.factory ? { factory: params.factory } : {}),
    ...(params.factoryRun ? { factoryRun: params.factoryRun } : {}),
    reservation: { slug: record.slug, owner: params.key },
    ...params.origin,
  })
  const fm = await readmeFrontmatter(ctx, task)
  if (fm.startup_owner !== params.key)
    return err({ code: "not_owner", message: "reserved task belongs to another session" })
  await touchSession(ctx, task, detectAgent(ctx.env))
  record.complete = true
  await ctx.fs.atomicWrite(params.journal, `${JSON.stringify(record, null, 2)}\n`)
  return params.finish(task, existed === null)
}

/** Starts a session's task under the project's startup lock, so an exact retry finds its journal. */
async function startSessionTask(
  ctx: Ctx,
  repo: RepoRef,
  params: Omit<Parameters<typeof startLockedSessionTask>[2], "project" | "journal">,
): Promise<Result<{ task: Task; created: boolean }>> {
  const project = projectRuntimeDir(ctx, repo.id)
  const journal = join(project, "sessions", `${params.key}.startup.json`)
  try {
    return await ctx.fs.withLock(join(project, "startup.lock"), () =>
      startLockedSessionTask(ctx, repo, { ...params, project, journal }),
    )
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

type StartOptions = {
  title?: string
  type?: TaskType
  answers?: Answers
  factory?: FactoryLaunchSelection
  factoryRun?: ResolvedFactoryRun
  origin?: "existing-plan"
  /** A start by script (`task start`): no agent session takes the task, so it waits on Home. */
  script?: true
  noApprovals?: true
}

/** The options with the factory the task starts on; a one-step task has none. */
async function withLaunch(
  ctx: Ctx,
  repo: RepoRef,
  options: StartOptions,
): Promise<Result<StartOptions & { type: TaskType }>> {
  const type = options.type ?? "feature"
  if (isOneStepType(type)) return ok({ ...options, type })
  try {
    const launched = { ...options, ...(await resolveTaskLaunch(ctx, repo, options)) }
    return ok({ ...launched, type: factoryTaskType(launched.factoryRun, type) })
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}

/** New requests and exact startup retries share canonical creation. No session: no retry claim. */
export async function startTask(
  ctx: Ctx,
  repo: RepoRef,
  words: string,
  asked: StartOptions = {},
): Promise<Result<{ task: Task; created: boolean }>> {
  const key = sessionKey(ctx.env)
  const launched = await withLaunch(ctx, repo, asked)
  if (!launched.ok) return launched
  const options = launched.data
  const { type } = options
  const request = words.trim()
  const title = taskTitle(request, options.title)
  const origin = options.origin ? { origin: options.origin } : {}
  if (options.script)
    return startScriptTask(ctx, repo, {
      request,
      title,
      type,
      answers: options.answers,
      factory: options.factory,
      factoryRun: options.factoryRun,
      ...origin,
    })
  // With nothing chosen, a workflow task started in an agent first asks where to answer from now on.
  const ask =
    !isOneStepType(type) &&
    !options.noApprovals &&
    placeFor(await readConfig(ctx), ctx.env, options.answers).ask
  const finish = async (task: Task, created: boolean) => {
    if (ask && created && !task.factory?.background) await askPlace(ctx, task, detectAgent(ctx.env))
    return ok({ task, created })
  }
  if (!key) {
    const task = await createTask(ctx, repo, request, {
      title,
      type,
      answers: options.answers,
      ...(options.factory ? { factory: options.factory } : {}),
      ...(options.factoryRun ? { factoryRun: options.factoryRun } : {}),
      ...origin,
    })
    await touchSession(ctx, task, detectAgent(ctx.env))
    return finish(task, true)
  }
  return startSessionTask(ctx, repo, {
    key,
    request,
    title,
    type,
    answers: options.answers,
    factory: options.factory,
    factoryRun: options.factoryRun,
    origin,
    finish,
  })
}
