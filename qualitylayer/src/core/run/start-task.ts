import { type Ctx, err, ok } from "../../ctx.ts"
import { readStart, startFromDesign } from "../../server/task-design.ts"
import { keepLink, linkedRequest, taskFromLink } from "../integrations/start.ts"
import { SHARED_DESIGN_ASK, SHARED_PLAN_ASK } from "../interaction-docs/attachment-rules.ts"
import { type RepoRef, resolveRepo } from "../paths.ts"
import { startReviewTask } from "../review/review-only-start.ts"
import { adoptPlan } from "../share/open-plan.ts"
import { PASTED_PLAN_FILE } from "../task/adoption.ts"
import { withTaskLaunch } from "../task/factory-start.ts"
import { startTask } from "../task/startup.ts"
import { loadTask, type Task } from "../task/store.ts"
import type { RunRecord } from "./contracts.ts"
import { refreshRunLeases } from "./lease.ts"

const nativeIdentity = new Set([
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDECODE",
  "CODEX_THREAD_ID",
  "CODEX_SESSION_ID",
  "PI_SESSION_ID",
  "OPENCODE_SESSION_ID",
  "QUALITYLAYER_TASK",
])

function startupContext(ctx: Ctx, run: RunRecord, cwd: string): Ctx {
  return {
    ...ctx,
    env: {
      cwd: () => cwd,
      get: (name) => {
        if (name === "QUALITYLAYER_SESSION") return `app-run:${run.id}`
        if (name === "QUALITYLAYER_AGENT") return run.agent
        return nativeIdentity.has(name) ? undefined : ctx.env.get(name)
      },
    },
  }
}

async function loadExistingPlanningTask(
  startup: Ctx,
  repo: RepoRef,
  run: RunRecord,
): Promise<Task> {
  const slug = (run.task ?? "").split("~").at(-1) ?? ""
  const found = await loadTask(startup, repo, slug)
  if (!found || run.task !== `${repo.id}~${found.slug}` || found.runtimeDir !== run.taskRuntimeDir)
    throw new Error("This run's allocated task does not belong to its recorded checkout")
  return found
}

async function createPlanningTask(
  startup: Ctx,
  repo: RepoRef,
  run: RunRecord & { purpose: Extract<RunRecord["purpose"], { kind: "new-task" }> },
): Promise<Task> {
  if (run.factory) startup = await withTaskLaunch(startup, repo, { factory: run.factory })
  const fromPlan = run.purpose.fromPlan
  const original =
    fromPlan === undefined ? undefined : run.launchFiles?.find((file) => file.name === fromPlan)
  if (fromPlan !== undefined && original === undefined)
    throw new Error("The plan this task starts from is not among the launch's files")
  // A task from the person's own plan is adopted (its original kept as given, the Plan next);
  // any other new task starts at Discuss through the same startup journal.
  const created =
    original !== undefined
      ? await adoptPlan(startup, repo, await planSource(startup, original), {
          title: run.purpose.title,
          type: run.purpose.type === "bugfix" ? "bugfix" : "feature",
          answers: run.settings?.answers,
          words: wordsBeside(run.purpose.request, SHARED_PLAN_ASK),
        })
      : await startNewTask(startup, repo, run)
  if (!created.ok) throw new Error(created.error.message)
  return created.data.task
}

type NewTaskRun = RunRecord & { purpose: Extract<RunRecord["purpose"], { kind: "new-task" }> }

/** What the person wrote beside a plan or a page somebody shared. */
const wordsBeside = (request: string, ask: string): string =>
  request.startsWith(ask) ? request.slice(ask.length).trim() : ""

/** A task that builds from the shared page among the launch's files. */
async function startDesignTask(
  startup: Ctx,
  repo: RepoRef,
  { purpose, settings, launchFiles }: NewTaskRun,
): ReturnType<typeof startTask> {
  const file = launchFiles?.find(({ name }) => name === purpose.design)
  if (file === undefined)
    throw new Error("The page this task builds from is not among the launch's files")
  const start = await readStart(await startup.fs.readFile(file.path))
  if (!start.ok) return start
  const words = wordsBeside(purpose.request, SHARED_DESIGN_ASK)
  return startFromDesign(
    startup,
    repo,
    { words, start: start.data },
    {
      ...(purpose.title !== undefined ? { title: purpose.title } : {}),
      type: purpose.type === "bugfix" ? "bugfix" : "feature",
      answers: settings?.answers,
    },
  )
}

/** The person's own plan as the launch carries it: pasted bytes or a file. */
async function planSource(startup: Ctx, original: { name: string; path: string }) {
  if (original.name !== PASTED_PLAN_FILE)
    return { kind: "file" as const, path: original.path, uploaded: true }
  const bytes = startup.fs.readBytes
    ? await startup.fs.readBytes(original.path)
    : new TextEncoder().encode(await startup.fs.readFile(original.path))
  return { kind: "pasted" as const, bytes }
}

/** A new task; a review reads what it reviews and records it before its agent starts, as the CLI's start. */
async function startNewTask(startup: Ctx, repo: RepoRef, run: NewTaskRun) {
  const { purpose, settings } = run
  if (purpose.type === "review")
    return startReviewTask(startup, repo, purpose.request, {
      ...(purpose.title !== undefined ? { title: purpose.title } : {}),
      ...(settings?.answers !== undefined ? { answers: settings.answers } : {}),
    })
  if (purpose.design !== undefined) return startDesignTask(startup, repo, run)
  if (purpose.from !== undefined) return startLinkedTask(startup, repo, run, purpose.from)
  return startTask(startup, repo, purpose.request, {
    title: purpose.title,
    type: purpose.type,
    answers: settings?.answers,
  })
}

/** A start from a ticket link: the ticket gives the request, and one link has one open task. */
async function startLinkedTask(
  startup: Ctx,
  repo: RepoRef,
  { purpose, settings, factory }: NewTaskRun,
  from: string,
): Promise<Awaited<ReturnType<typeof startTask>>> {
  const type = purpose.type === "bugfix" ? "bugfix" : "feature"
  const linked = await linkedRequest(startup, from, purpose.request, { type })
  if (!linked.ok) return linked
  const open = await taskFromLink(startup, repo, linked.data.from)
  // Its plan goes on in the same checkout; a chosen factory cannot change a task that is already pinned.
  if (open?.stage === "plan" && open.repoRoot === repo.root && factory === undefined)
    return ok({ task: open, created: false })
  if (open !== null)
    return err({
      code: "bad_args",
      message: `“${open.title}” already works on this link. Open that task, or finish it first.`,
    })
  const started = await startTask(startup, repo, linked.data.request, {
    title: purpose.title ?? linked.data.title,
    type,
    answers: settings?.answers,
  })
  if (started.ok) {
    const { from, read } = linked.data
    await keepLink(startup, started.data.task, from, read)
  }
  return started
}

/** The server reserves through the same retry journal as CLI intake, owned by this run. */
export async function allocatePlanningTask(ctx: Ctx, run: RunRecord, cwd: string): Promise<Task> {
  if (run.purpose.kind !== "new-task") throw new Error("Only a new planning run allocates a task")
  const startup = startupContext(ctx, run, cwd)
  const repo = await resolveRepo(startup)
  if (!repo.ok) throw new Error(repo.error.message)
  if (run.task) return loadExistingPlanningTask(startup, repo.data, run)
  const task = await createPlanningTask(
    startup,
    repo.data,
    run as RunRecord & { purpose: Extract<RunRecord["purpose"], { kind: "new-task" }> },
  )
  await refreshRunLeases(ctx, run, {
    task: `${task.repoId}~${task.slug}`,
    taskRuntimeDir: task.runtimeDir,
  })
  return task
}
