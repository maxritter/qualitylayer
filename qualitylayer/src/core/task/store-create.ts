// Creates a task: its slug, its Plan file with the front matter, its runtime folder and, on a factory,
// its pinned run.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryLaunchSelection,
  FactorySpec,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { readConfig } from "../config.ts"
import type { Answers } from "../config-values.ts"
import { type Frontmatter, parseDoc, withFrontmatter } from "../docs/frontmatter.ts"
import { FACTORY_LAYOUT } from "../docs/names.ts"
import { checksSection, newPlan } from "../docs/plan-file.ts"
import {
  bindStagedFactoryPin,
  readTaskFactoryRun,
  stageFactoryPin,
} from "../factory-runtime/pin-store.ts"
import { advanceFactoryRun } from "../factory-runtime/reducer.ts"
import { type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { answerModeStamp, approvalModeStamp } from "./answer-mode.ts"
import { placeFor } from "./answers.ts"
import { factoryTaskType, resolveTaskLaunch } from "./factory-start.ts"
import { isOneStepType } from "./kinds.ts"
import { knownChecks } from "./known-checks.ts"
import type { Task, TaskType } from "./store.ts"
import {
  factoryFields,
  firstStage,
  pinnedGateMode,
  pinnedLayout,
  plansNothing,
} from "./store-create-factory.ts"
import { readmePath } from "./store-paths.ts"
import { registerProject } from "./store-project.ts"
import { claimTaskReservation } from "./store-reservation.ts"
import { appendEvent } from "./store-session.ts"
import { slugify, taskTitle } from "./store-title.ts"

async function uniqueSlug(ctx: Ctx, repo: RepoRef, base: string): Promise<string> {
  let slug = base
  for (let n = 2; ; n++) {
    const taken =
      (await ctx.fs.exists(taskDir(repo.root, slug))) ||
      (await ctx.fs.exists(taskRuntimeDir(ctx, repo.id, slug)))
    if (!taken) return slug
    slug = `${base}-${n}`
  }
}

export type CreateOptions = {
  /** The card, and the key of the one start of it that makes this task here. */
  board?: { id: string; start?: string }
  factory?: FactoryLaunchSelection
  /** Pre-pinned immutable factory run to bind atomically into `factory.lock.json` after reservation. */
  factoryRun?: ResolvedFactoryRun
  /** Both sides from a flag or an App start; unset, the chosen rows, CI or the agent decide. */
  answers?: Answers
  /** Approvals on their own side, as the place question's pick may set them. */
  approvals?: Answers
  type?: TaskType
  title?: string
  /** A startup journal reserved this filename for this session. */
  reservation?: { slug: string; owner: string }
  /** The task starts from a plan the person already has; its Plan maps that original. */
  origin?: "existing-plan"
}

export async function reserveTaskSlug(ctx: Ctx, repo: RepoRef, title: string): Promise<string> {
  const date = new Date(ctx.clock.now()).toISOString().slice(0, 10)
  return uniqueSlug(ctx, repo, `${date}-${slugify(title)}`)
}

function quoteRequest(request: string): string {
  // A line's leading `>` marks stay a quote inside the quote (a ticket's text arrives quoted); the
  // rest is shown as typed.
  return request
    .split("\n")
    .map((line) => {
      const marks = /^(?:> ?)*/.exec(line)?.[0] ?? ""
      const rest = line.slice(marks.length)
      return `> ${marks}${rest
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/([\\`*_[\]#])/g, "\\$1")}`
    })
    .join("\n")
}

type Untouched = { request: string; kind: NewFile; factory?: FactorySpec | undefined }

/** A new Plan's words: the agreement to fill in, or the request alone where nobody writes one. */
async function newBody(
  ctx: Ctx,
  repo: RepoRef,
  { title }: Pick<Task, "title">,
  { request, kind, factory }: Untouched,
): Promise<string> {
  const checks = kind === "words" ? [] : await knownChecks(ctx, repo, factory)
  if (kind === "agreement") return newPlan(title, checks)
  const words = `# ${title}\n\n## Your request\n\n${quoteRequest(request)}\n`
  return `${words}${kind === "checks" ? `\n${checksSection(checks)}` : ""}`
}

/** What a task on this run starts with. */
const startOf = (run: ResolvedFactoryRun, request: string): Untouched => ({
  request,
  kind: plansNothing(run) ? "checks" : "agreement",
  factory: run.pinnedSpec,
})

/** A Chat that becomes a task gets the agreement in place of its words; the front matter stays. */
export async function writeAgreement(ctx: Ctx, task: Task): Promise<void> {
  const path = readmePath(task)
  const { frontmatter } = parseDoc(await ctx.fs.readFile(path))
  const checks = await knownChecks(ctx, { id: task.repoId, root: task.repoRoot, commonDir: "" })
  await ctx.fs.atomicWrite(path, withFrontmatter(frontmatter ?? {}, newPlan(task.title, checks)))
}

/** What a new task's file holds: the agreement, the request with the checks to run, or the request. */
type NewFile = "agreement" | "checks" | "words"

/** A task as it is made: its cadence and layout are always known. */
type NewTask = Task & Required<Pick<Task, "gateMode" | "layout">>

const boardFields = (board: CreateOptions["board"]): Frontmatter =>
  board?.start ? { board_start: board.start } : {}

function newTaskFrontmatter(
  ctx: Ctx,
  task: NewTask,
  request: string,
  options: CreateOptions,
): Frontmatter {
  const { answers, approvals, title } = task
  return {
    answers,
    ...answerModeStamp(ctx, null, answers, "initial"),
    ...(approvals ? { approvals, ...approvalModeStamp(ctx, null, approvals, "initial") } : {}),
    title,
    // A Chat is renamed after its first reply; what the person wrote stays.
    ...(request !== title || task.type === "chat" ? { request } : {}),
    type: task.type,
    ui: false,
    overrides: [],
    stage: task.stage,
    iterations: 0,
    gate: null,
    ...(options.origin ? { origin: options.origin } : {}),
    created: task.created,
    ...(options.reservation ? { startup_owner: options.reservation.owner } : {}),
    gate_mode: task.gateMode,
    ...boardFields(options.board),
    layout: task.layout,
    ...factoryFields(task.factory),
  }
}

/** Binds the staged pin to the task made for it and starts the run. */
async function startPinnedRun(ctx: Ctx, task: Task, launchId: string): Promise<void> {
  const bound = await bindStagedFactoryPin(ctx, task.repoId, launchId, { taskSlug: task.slug })
  const started = await advanceFactoryRun(ctx, task.runtimeDir, {
    inputId: `start:${bound.record.run.runId}`,
    expectedRevision: 0,
    taskType: task.type,
    event: { type: "start" },
  })
  if (!started.ok) throw new Error(started.message)
}

/**
 * The agent's pick for a task New task left to it: the same task, pinned to that factory. Its Plan file is
 * written anew for the factory, so only while nobody wrote in it; null where somebody did.
 */
export async function repinTask(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  options: Parameters<typeof resolveTaskLaunch>[2],
): Promise<Task | null> {
  const run = (await resolveTaskLaunch(ctx, repo, options)).factoryRun
  if (run.factoryId === task.factory?.id) return task
  const before = await readTaskFactoryRun(ctx, task.runtimeDir)
  const path = readmePath(task)
  const { frontmatter: kept, body } = parseDoc(await ctx.fs.readFile(path))
  const request = typeof kept?.request === "string" ? kept.request : task.title
  const words = before && (await newBody(ctx, repo, task, startOf(before, request)))
  if (body.replaceAll("\r\n", "\n").trim() !== words?.trim()) return null
  const next: NewTask = {
    ...task,
    ...pinnedLayout(run),
    type: factoryTaskType(run, task.type),
    stage: firstStage(run, false),
    gateMode: pinnedGateMode(run),
  }
  const staged = await stageFactoryPin(ctx, run)
  const frontmatter = {
    ...kept,
    type: next.type,
    stage: next.stage,
    gate_mode: next.gateMode,
    ...factoryFields(next.factory),
  }
  const fresh = await newBody(ctx, repo, next, startOf(run, request))
  await ctx.fs.writeFile(path, withFrontmatter(frontmatter, fresh))
  await startPinnedRun(ctx, next, staged.launchId)
  await appendEvent(ctx, next, { event: "factory_chosen", factoryId: run.factoryId })
  return next
}

export async function createTask(
  ctx: Ctx,
  repo: RepoRef,
  words: string,
  options: CreateOptions = {},
): Promise<Task> {
  const request = words.trim()
  const title = taskTitle(request, options.title)
  const created = ctx.clock.now()
  const reserved = options.reservation
  if (reserved) {
    const existing = await claimTaskReservation(ctx, repo, reserved, request)
    if (existing !== null) return existing
  }
  const oneStep = isOneStepType(options.type ?? "feature")
  const run = oneStep ? undefined : (await resolveTaskLaunch(ctx, repo, options)).factoryRun
  const type = factoryTaskType(run, options.type ?? "feature")
  const slug = reserved?.slug ?? (await reserveTaskSlug(ctx, repo, title))
  const runtimeDir = taskRuntimeDir(ctx, repo.id, slug)
  const dir = taskDir(repo.root, slug)
  const config = await readConfig(ctx)
  // Nobody looks for a background run in the App: what its agent still asks, it asks in its own chat.
  const background = run?.pinnedSpec.background === true
  const place = placeFor(config, ctx.env, background ? "terminal" : options.answers)
  const { answers } = place
  const approvals = background ? answers : (options.approvals ?? place.approvals)
  const pinned = run ? pinnedGateMode(run) : config.gateMode
  const task: NewTask = {
    answers,
    ...(approvals !== answers ? { approvals } : {}),
    slug,
    title,
    type,
    ui: false,
    overrides: [],
    stage: firstStage(run, oneStep),
    iterations: 0,
    ...(options.origin ? { origin: options.origin } : {}),
    ...pinnedLayout(run),
    // A task keeps the approval cadence it started with; a board card always takes both approvals.
    gateMode: options.board ? "two-gates" : pinned,
    created,
    repoRoot: repo.root,
    repoId: repo.id,
    dir,
    runtimeDir,
  }
  // Stage immutable `factory.lock.json` BEFORE task folder creation so crashes leave no half-bound pin.
  const staged = run ? await stageFactoryPin(ctx, run) : null
  await ctx.fs.mkdir(dir)
  // Rounds an agent repeats leave nothing for Git to list: the folder ignores itself.
  if (background) await ctx.fs.writeFile(join(dir, ".gitignore"), "*\n")
  await ctx.fs.mkdir(runtimeDir)
  await registerProject(ctx, repo)
  const start = run ? startOf(run, request) : { request, kind: "words" as const }
  await ctx.fs.writeFile(
    readmePath(task),
    withFrontmatter(
      newTaskFrontmatter(ctx, task, request, options),
      await newBody(ctx, repo, task, start),
    ),
  )
  if (staged !== null) await startPinnedRun(ctx, task, staged.launchId)
  const { factory } = task
  await appendEvent(ctx, task, {
    event: "task_created",
    type: task.type,
    ...(factory
      ? { layout: FACTORY_LAYOUT, factoryId: factory.id, factoryRunId: factory.runId }
      : {}),
  })
  return task
}
