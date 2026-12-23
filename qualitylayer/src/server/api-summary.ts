import { adoptionSummary } from "../core/approved-basis.ts"
import { readConfig } from "../core/config.ts"
import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { prRules } from "../core/factory-runtime/pull-request.ts"
import { stageBlocked, stageGateHold } from "../core/factory-runtime/stage-hold.ts"
import { readStart } from "../core/handoff/start.ts"
import { activity } from "../core/helpers.ts"
import { KIND_LABEL, parseTicketLink } from "../core/integrations/links.ts"
import { type Item, openCount } from "../core/items.ts"
import { needsOf } from "../core/needs.ts"
import { runTaskLeaseKey } from "../core/run/lease.ts"
import { readPendingWakes } from "../core/run/pending-wake.ts"
import { listRuns } from "../core/run/registry.ts"
import { landingView } from "../core/ship/landing.ts"
import { pageDueField } from "../core/stop/page-due.ts"
import { isArchived, readArchivedAt } from "../core/task/archive.ts"
import { readHandback } from "../core/task/handback.ts"
import { taskItems } from "../core/task/items.ts"
import { batchStrip, readBatch } from "../core/task/question-batch.ts"
import { approvalsOf } from "../core/task/sides.ts"
import {
  isCurrentLayout,
  isTerminal,
  readSession,
  type Session,
  type Task,
} from "../core/task/store.ts"
import { readVerifyMode } from "../core/task/verify-mode.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { listProjects, locate, projectTasks, taskBroken } from "./api-projects.ts"
import { factoryIdentityOf, factorySummaryOf } from "./api-summary-factory.ts"
import {
  currentTaskGate,
  filesOf,
  liveReport,
  pullRequestOfSummary,
  startChoice,
} from "./api-summary-helpers.ts"
import {
  buildClosingSummary,
  buildReviewGateSummary,
  readOutlineProgress,
  resolveTaskAction,
  summariseChatTask,
} from "./api-summary-parts.ts"
import type { Project, TaskSummary } from "./api-types.ts"
import { cachedFrontmatter } from "./doc-cache.ts"

async function pendingWakeOf(
  ctx: Ctx,
  task: Task,
): Promise<TaskSummary["pendingWake"] | undefined> {
  if (isTerminal(task.stage)) return undefined
  const key = `${task.repoId}~${task.slug}`
  const wakes = await readPendingWakes(ctx, task)
  const taskRuns = listRuns(ctx.home)
    .filter((run) => runTaskLeaseKey(run) === key)
    .sort(
      (a, b) =>
        (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0) ||
        b.generation - a.generation ||
        b.id.localeCompare(a.id),
    )
  const erroredRun =
    taskRuns.find(
      (run) => run.pendingHandover?.task === key && Boolean(run.pendingHandover.error),
    ) ?? null
  const error = erroredRun?.pendingHandover?.error
  if (wakes.length === 0 && !error) return undefined
  const oldest = wakes[0]
  const since =
    oldest?.createdAt ??
    (erroredRun?.pendingHandover?.requestedAt
      ? Date.parse(erroredRun.pendingHandover.requestedAt) || ctx.clock.now()
      : ctx.clock.now())
  return {
    count: wakes.length,
    since,
    trigger: oldest?.trigger.kind ?? "gate-approved",
    ...(error ? { error } : {}),
  }
}

async function buildSummaryExtras(
  ctx: Ctx,
  task: Task,
  action: TaskSummary["action"],
  pending: boolean,
  waiting: Item[],
) {
  const handback = await readHandback(ctx, task)
  const batch = task.stage === "plan" && !pending ? await readBatch(ctx, task) : null
  const pendingWake = await pendingWakeOf(ctx, task)
  return {
    ...(await adoptionSummary(ctx, task)),
    ...(await pullRequestOfSummary(ctx, task)),
    ...(task.stage === "shipped" ? { landing: await landingView(ctx, task) } : {}),
    ...(handback !== null
      ? { handedBack: { reason: handback.reason, prompt: handback.prompt, words: handback.words } }
      : {}),
    ...(action === "implement" ? startChoice(await readStart(ctx, task)) : {}),
    openItems: batch?.questions.length ?? openCount(waiting),
    needs: batch ? [] : needsOf(waiting),
    ...(batch ? { batch: await batchStrip(ctx, task) } : {}),
    ...(isTerminal(task.stage) ? {} : { live: await liveReport(ctx, task) }),
    ...(pendingWake ? { pendingWake } : {}),
  }
}

function ticketOf(from: unknown): TaskSummary["ticket"] {
  const link = typeof from === "string" ? parseTicketLink(from) : null
  if (link === null) return undefined
  return { kind: link.kind, label: `${KIND_LABEL[link.kind]} ${link.ref}`, url: link.url }
}

/** Since when the person's move is open: the gate's, the task's action, or the factory's own stage. */
function waitingSinceOf(at: {
  gate: TaskSummary["gate"]
  pending: boolean
  action: TaskSummary["action"]
  session: Session | null
  heldSince: number | null
}): number | null {
  if (at.pending && at.gate !== null) return at.gate.opened
  return at.action !== null ? (at.session?.since ?? null) : at.heldSince
}

export async function summarise(
  ctx: Ctx,
  project: Project,
  task: Task,
  items?: Item[],
): Promise<TaskSummary> {
  const archived = await isArchived(ctx, task)
  const archivedAt = archived ? await readArchivedAt(ctx, task) : undefined
  const archive = { archived, ...(archivedAt !== undefined ? { archivedAt } : {}) }
  if (task.type === "chat" || task.type === "review")
    return summariseChatTask(ctx, project, task, archive)
  const gateFile = await currentTaskGate(ctx, task)
  const gate = await buildReviewGateSummary(ctx, task, gateFile)
  const factoryRun =
    task.layout === "factory-v1"
      ? await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
      : null
  const [session, readme, config, { pending, action }] = await Promise.all([
    readSession(ctx, task),
    cachedFrontmatter(ctx, task),
    readConfig(ctx),
    resolveTaskAction(ctx, project, task, gate, factoryRun),
  ])
  const effectiveGateMode = task.gateMode ?? config.gateMode
  const allWaiting =
    items ?? (pending || task.stage === "plan" ? await taskItems(ctx, task, gateFile) : [])
  const waiting = allWaiting.filter(
    (i) => !(i.children !== undefined && openCount(i.children) === 0),
  )
  const hold = stageGateHold(factoryRun) ?? stageBlocked(factoryRun)
  const heldSince = hold === null ? null : (factoryRun?.updatedAt ?? null)
  const waitingSince = waitingSinceOf({ gate, pending, action, session, heldSince })
  const ticket = ticketOf(readme.from)
  const identity = factoryIdentityOf(task, factoryRun)
  const factorySummary = factorySummaryOf(task, factoryRun)
  const extras = await buildSummaryExtras(ctx, task, action, pending, waiting)
  const waits = pending || hold !== null
  return {
    ...identity,
    prPolicy: prRules(factoryRun),
    id: `${project.id}~${task.slug}`,
    project: project.id,
    projectName: project.name,
    slug: task.slug,
    title: task.title,
    request: typeof readme.request === "string" ? readme.request : task.title,
    type: task.type,
    gateMode: effectiveGateMode,
    ...(ticket ? { ticket } : {}),
    ...(isCurrentLayout(task) ? {} : { earlier: true as const }),
    ...(factorySummary ? { factory: factorySummary } : {}),
    files: await filesOf(ctx, task, project.name),
    answers: task.answers,
    approvals: approvalsOf(task),
    overrides: task.overrides,
    stage: task.stage,
    iterations: task.iterations,
    created: task.created,
    dir: task.dir,
    gate,
    session,
    checkout: task.repoRoot,
    progress: await readOutlineProgress(ctx, task),
    helpers: await activity(ctx, task),
    ...archive,
    branch: task.branch ?? null,
    verifyMode: await readVerifyMode(ctx, task),
    action,
    waitingSince,
    closing: await buildClosingSummary(ctx, task),
    ...extras,
    ...(await pageDueField(ctx, task, { waits, session, signals: extras.live?.signals })),
  }
}

export async function listAllTasks(ctx: Ctx, projectId?: string): Promise<TaskSummary[]> {
  const summaries: TaskSummary[] = []
  for (const project of await listProjects(ctx)) {
    if (projectId !== undefined && projectId !== "" && project.id !== projectId) continue
    for (const task of await projectTasks(ctx, project)) {
      try {
        summaries.push(await summarise(ctx, project, task))
      } catch (error) {
        taskBroken(ctx, task.dir, error)
      }
    }
  }
  return summaries.sort((a, b) => b.created - a.created)
}

export async function taskSummary(ctx: Ctx, id: string): Promise<Result<TaskSummary>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  return ok(await summarise(ctx, found.data.project, found.data.task))
}

export async function anyOpenGate(ctx: Ctx): Promise<boolean> {
  const tasks = await listAllTasks(ctx)
  if (tasks.some((t) => t.gate !== null && t.gate.decision === "pending" && !t.gate.settled)) {
    return true
  }
  for (const project of await listProjects(ctx)) {
    for (const task of await projectTasks(ctx, project)) {
      if (task.layout !== "factory-v1") continue
      const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
      if (run?.status === "waiting-human") return true
    }
  }
  return false
}
