// The task store. A task's Plan file (docs/plans/<task>/01-plan.md) carries everything durable in
// its frontmatter; the runtime folder under ~/.qualitylayer carries what only matters while a
// session is alive. A folder without a Plan file (or an earlier task's 01-discuss.md) is not a task.

import type { Ctx } from "../../ctx.ts"
import type { Answers, GateMode } from "../config-values.ts"
import { type Frontmatter, parseDoc, patchFrontmatter } from "../docs/frontmatter.ts"
import { FACTORY_LAYOUT } from "../docs/names.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { advanceFactoryRun } from "../factory-runtime/reducer.ts"
import { standardDecides } from "../factory-runtime/stage-hold.ts"
import { answerModeStamp, approvalModeStamp } from "./answer-mode.ts"
import { standingOf } from "./factory-transition.ts"
import { type TaskType, taskTypeOf } from "./kinds.ts"
// Type-only import: store must not import machine values (machine imports store).
import type { Stage } from "./machine.ts"
import { TERMINAL_STAGES } from "./stages.ts"
import { readmePath } from "./store-paths.ts"

export { createTask, reserveTaskSlug } from "./store-create.ts"
export {
  listTasks,
  loadTask,
  lostIdentity,
  restoreLostIdentity,
  TaskUnreadable,
} from "./store-identity.ts"
export { planDetailsText, readmePath, taskDocPath } from "./store-paths.ts"
export { registerProject } from "./store-project.ts"
export { resolveBoundTask, resolveTask } from "./store-resolve.ts"
export {
  appendEvent,
  keepAlive,
  readEvents,
  readSession,
  type Session,
  setCheckout,
  touchSession,
} from "./store-session.ts"
export { slugify, taskTitle, titleInFull } from "./store-title.ts"

export type { TaskType }

export type Task = {
  answers: Answers
  /** Where the task's approvals happen; unset, they follow `answers` (`approvalsOf`). */
  approvals?: Answers
  slug: string
  title: string
  type: TaskType
  /** The task changes a user interface; the Plan must then embed a mockup. */
  ui: boolean
  /** The task's approval cadence, Settings › Workflow › gateMode when it started; tasks older than that follow Settings. */
  gateMode?: GateMode
  /** The user's words recorded as switches of the scaling rules, e.g. `+security`, `-checkpoint`. */
  overrides: string[]
  stage: Stage
  iterations: number
  /** The branch the user had checked out when the work started; QualityLayer never switches it. */
  branch?: string
  /**
   * The task started from a plan the person already had (`task start --from-plan`): its original is
   * kept as `original-plan.md` and the Plan maps the original (adoption.ts).
   */
  origin?: "existing-plan"
  /**
   * Made with an earlier workflow (seven or five steps: its identity file is `01-discuss.md`, or its
   * layout is not `three`): listed, opened as plain files, never continued, approved or rewritten.
   * Absent on every task made now; read it through `isCurrentLayout`.
   */
  earlier?: true
  /** Task layout version (`three` for v15 tasks, `factory-v1` for pinned factory runs). */
  layout?: "three" | "factory-v1"
  /** Pinned factory metadata for `layout: "factory-v1"` tasks. */
  factory?: {
    id: string
    runId: string
    definitionDigest?: string
    background?: true
    /** Why the agent took it (`task start --why`). */
    why?: string
  }
  created: number
  repoRoot: string
  repoId: string
  /** Folder holding the documents: docs/plans/<slug>. */
  dir: string
  /** Absolute path of the CLI-owned runtime folder for this task. */
  runtimeDir: string
}

/** Four-way task layout classification evaluated before v15 workflow logic. */
export type TaskLayoutKind = "earlier" | "one-step" | "three" | "factory-v1"

/** Classify a task into earlier 7-step, v15 one-step (Chat/Review), v15 3-step, or factory-v1. */
export function classifyTaskLayout(
  task: Pick<Task, "earlier" | "type" | "layout">,
): TaskLayoutKind {
  if (task.earlier === true) return "earlier"
  if (task.layout === FACTORY_LAYOUT) return "factory-v1"
  if (task.type === "chat" || task.type === "review") return "one-step"
  return "three"
}

/** Whether the task is of this workflow; an earlier task is read, never written. */
export const isCurrentLayout = (task: Pick<Task, "earlier">): boolean => task.earlier !== true

/** What the CLI and the App say of an earlier task. */
export const EARLIER_LAYOUT_REASON =
  "Made with the earlier seven-step workflow; it cannot be continued. Its files stay as they are: open them in Files, or start a new task."

export function isTerminal(stage: Stage): boolean {
  return TERMINAL_STAGES.includes(stage)
}

/** Stamp a new stage into the README frontmatter. Only advance() calls this. */
export async function saveStage(
  ctx: Ctx,
  task: Task,
  stage: Stage,
  type?: TaskType,
): Promise<Task> {
  await patchReadme(ctx, task, { stage, ...(type === undefined ? {} : { type }) })
  return { ...task, stage, type: type ?? taskTypeOf((await readmeFrontmatter(ctx, task)).type) }
}

export async function patchReadme(
  ctx: Ctx,
  task: Pick<Task, "dir"> & Partial<Pick<Task, "runtimeDir" | "layout" | "stage">>,
  patch: Frontmatter,
  source = "unknown",
): Promise<void> {
  const path = readmePath(task)
  const markdown = await ctx.fs.readFile(path)
  const before = parseDoc(markdown).frontmatter
  if (task.layout === "factory-v1" && task.runtimeDir && "gate" in patch)
    await syncFactoryGate(ctx, task.runtimeDir, patch.gate)
  const side = (value: unknown) => (value === "app" || value === "terminal" ? value : null)
  const previous = before?.answers === "terminal" ? "terminal" : "app"
  const value = side(patch.answers)
  // Approvals without a side of their own (none, or null) follow the questions' side.
  const own = side(before?.approvals)
  const previousApprovals = own ?? previous
  const approvals = ("approvals" in patch ? side(patch.approvals) : own) ?? value ?? previous
  await ctx.fs.atomicWrite(
    path,
    patchFrontmatter(markdown, {
      ...patch,
      ...(value !== null && value !== previous
        ? answerModeStamp(ctx, previous, value, source)
        : {}),
      ...(approvals !== previousApprovals
        ? approvalModeStamp(ctx, previousApprovals, approvals, source)
        : {}),
    }),
    { followSymlink: true },
  )
}

/** Why the agent took the task's factory, kept with the factory in the Plan's front matter. */
export async function writeFactoryWhy(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  why: string,
): Promise<void> {
  const path = readmePath(task)
  await ctx.fs.atomicWrite(
    path,
    patchFrontmatter(await ctx.fs.readFile(path), { factory_why: why }),
  )
}

export async function readmeFrontmatter(ctx: Ctx, task: Pick<Task, "dir">): Promise<Frontmatter> {
  const path = readmePath(task)
  if (!(await ctx.fs.exists(path))) return {}
  return parseDoc(await ctx.fs.readFile(path)).frontmatter ?? {}
}

/**
 * The Plan's or the final gate opened: the run waits at it too. The person's decision reaches the run
 * through machine.ts, which moves the task with it. A stage's own gate is never opened here.
 */
async function syncFactoryGate(ctx: Ctx, runtimeDir: string, value: unknown) {
  if (typeof value !== "string") return
  const run = await readTaskFactoryRun(ctx, runtimeDir)
  const { attempt: active, stage, gate } = standingOf(run)
  if (run?.status !== "running" || !active || !stage) return
  if (gate?.kind !== "approve" || !standardDecides(stage, gate)) return
  const waiting = await advanceFactoryRun(ctx, runtimeDir, {
    expectedRevision: run.revision,
    inputId: `gate-open:${active.attemptId}`,
    event: { type: "stage.completed", attemptId: active.attemptId },
  })
  if (!waiting.ok) throw new Error(waiting.message)
}
