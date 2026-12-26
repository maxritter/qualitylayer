// Creates a task: its slug, its Plan file with the front matter, its runtime folder and, on a factory,
// its pinned run.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryLaunchSelection, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { readConfig } from "../config.ts"
import type { Answers, GateMode } from "../config-values.ts"
import { type Frontmatter, withFrontmatter } from "../docs/frontmatter.ts"
import { AGENTS_DIR, agentFileOf, FACTORY_LAYOUT, folderDoc, LAYOUT } from "../docs/names.ts"
import { agentsTemplateFor, schemaForDoc, templateFrom } from "../docs/schema.ts"
import { bindStagedFactoryPin, stageFactoryPin } from "../factory-runtime/pin-store.ts"
import { advanceFactoryRun } from "../factory-runtime/reducer.ts"
import { GATE_MODES } from "../flow.ts"
import { type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { answerModeStamp, approvalModeStamp } from "./answer-mode.ts"
import { placeFor } from "./answers.ts"
import { factoryTaskType, resolveTaskLaunch } from "./factory-start.ts"
import { isOneStepType } from "./kinds.ts"
import type { Stage } from "./stages.ts"
import type { Task, TaskType } from "./store.ts"
import { readmePath } from "./store-paths.ts"
import { registerProject } from "./store-project.ts"
import { claimTaskReservation } from "./store-reservation.ts"
import { appendEvent } from "./store-session.ts"
import { slugify, taskTitle, withoutBareSlots } from "./store-title.ts"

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
  board?: { id: string; from?: string }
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
  /**
   * The task starts from a plan the person already has: its Plan file starts as the task's record only
   * (front matter and Your request, as a Chat's); the Plan then maps the original.
   */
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

async function writeNewTaskFiles(
  ctx: Ctx,
  task: Task,
  { frontmatter, request, plain }: { frontmatter: Frontmatter; request: string; plain: boolean },
): Promise<void> {
  const quoted = quoteRequest(request)
  const withRequest = (text: string): string =>
    text.replace(
      /(## Your request\n)(?:\n<!-- fill: [\s\S]*? -->)?/,
      (_match, heading: string) => `${heading}\n${quoted}\n`,
    )
  const schema = plain ? undefined : schemaForDoc(folderDoc("plan"), { type: task.type })
  const body =
    schema === undefined
      ? `# ${task.title}\n\n## Your request\n`
      : withoutBareSlots(templateFrom(schema, task.title))
  await ctx.fs.writeFile(readmePath(task), withFrontmatter(frontmatter, withRequest(body)))
  const agents = plain ? undefined : agentsTemplateFor(folderDoc("plan"), task, task.title)
  if (agents !== undefined) {
    await ctx.fs.mkdir(join(task.dir, AGENTS_DIR))
    await ctx.fs.writeFile(join(task.dir, agentFileOf("plan")), withRequest(agents))
  }
}

/** The approval cadence a factory's run was pinned with. */
function pinnedGateMode({ parameters }: ResolvedFactoryRun): GateMode {
  const planApproval = parameters.planApproval?.value
  if (planApproval === "ask") return "two-gates"
  if (planApproval === "skip")
    return parameters.finalApproval?.value === "skip" ? "autonomous" : "verify-only"
  const cadence = parameters.approvalCadence?.value
  return GATE_MODES.find((mode) => mode === cadence) ?? "two-gates"
}

function firstStage(run: ResolvedFactoryRun | undefined, oneStep: boolean): Stage {
  if (oneStep) return "chat"
  const start = run?.pinnedSpec.blueprint.start[0]?.stage
  return (start && run?.pinnedSpec.blueprint.stages[start]?.stepProjection) || "plan"
}

/** A task as it is made: its cadence and layout are always known. */
type NewTask = Task & Required<Pick<Task, "gateMode" | "layout">>

const pinnedLayout = (run: ResolvedFactoryRun | undefined): Pick<NewTask, "layout" | "factory"> =>
  run
    ? {
        layout: FACTORY_LAYOUT,
        factory: { id: run.factoryId, runId: run.runId, definitionDigest: run.definitionDigest },
      }
    : { layout: LAYOUT }

const factoryFields = (factory: Task["factory"]): Frontmatter =>
  factory
    ? {
        factory_id: factory.id,
        factory_run_id: factory.runId,
        ...(factory.definitionDigest ? { factory_digest: factory.definitionDigest } : {}),
      }
    : {}

const boardFields = (board: CreateOptions["board"]): Frontmatter =>
  board ? { board_card: board.id, ...(board.from ? { from: board.from } : {}) } : {}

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
    event: { type: "start" },
  })
  if (!started.ok) throw new Error(started.message)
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
  const place = placeFor(config, ctx.env, options.answers)
  const { answers } = place
  const approvals = options.approvals ?? place.approvals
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
  await ctx.fs.mkdir(runtimeDir)
  await registerProject(ctx, repo)
  const plain = oneStep || options.origin === "existing-plan"
  await writeNewTaskFiles(ctx, task, {
    frontmatter: newTaskFrontmatter(ctx, task, request, options),
    request,
    plain,
  })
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
