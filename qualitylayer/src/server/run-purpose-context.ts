import { realpathSync } from "node:fs"
import { resolve } from "node:path"
import { folderDoc } from "../core/docs/names.ts"
import { beginFactoryDraft } from "../core/factory/draft.ts"
import { readGate } from "../core/gate/gate.ts"
import type { FactoryPurpose, RunPurpose, RunRecord, StartRequest } from "../core/run/contracts.ts"
import { isArchived } from "../core/task/archive.ts"
import { readSession, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api.ts"
import type { resolveArtifactAgentContext } from "./artifact-agent.ts"
import { resolveCheckout } from "./factory-helpers.ts"
import {
  type ArtifactStart,
  artifactContext,
  type NewTaskStart,
  newTaskContext,
  type TerminalStart,
  terminalContext,
} from "./run-purpose-context-terminal.ts"

type ResolvedArtifact = Extract<
  Awaited<ReturnType<typeof resolveArtifactAgentContext>>,
  { ok: true }
>["data"]
export type LaunchContext = {
  cwd: string
  works: "checkout" | "branch" | "worktree"
  task?: Task
  planGate?: NonNullable<Awaited<ReturnType<typeof readGate>>>
  artifact?: ResolvedArtifact
  terminalArtifactBinding?: RunRecord["artifactBinding"]
  factoryDraftDir?: string
}
type TaskStart = StartRequest & { purpose: Extract<RunPurpose, { kind: "task" }> }

async function planningTaskContext(
  ctx: Ctx,
  request: TaskStart,
  task: Task,
): Promise<LaunchContext> {
  if (!["chat", "plan"].includes(task.stage))
    throw new Error("Planning is finished; start the approved build instead")
  const cwd = realpathSync(
    task.stage === "chat"
      ? ((await readSession(ctx, task))?.checkout ?? task.repoRoot)
      : task.repoRoot,
  )
  if (request.cwd && realpathSync(resolve(request.cwd)) !== cwd)
    throw new Error("Planning continues in this task's recorded checkout")
  if (request.works && request.works !== "checkout")
    throw new Error("An existing plan continues in its recorded checkout")
  return { cwd, task, works: "checkout" as const }
}

async function buildTaskContext(
  ctx: Ctx,
  request: TaskStart,
  task: Task,
  retry?: RunRecord,
): Promise<LaunchContext> {
  if (!["implement", "plan", "verify", "shipped"].includes(task.stage))
    throw new Error("The task must have an approved build to continue")
  const planGate = await buildPlanGate(ctx, task)
  const cwd = realpathSync(task.repoRoot)
  if (
    request.cwd &&
    realpathSync(resolve(request.cwd)) !== cwd &&
    !keptTaskWorktree(retry, request.cwd, cwd)
  )
    throw new Error("This task's build stays in its recorded checkout")
  const works = request.works ?? "checkout"
  if (!["checkout", "branch", "worktree"].includes(works))
    throw new Error("Choose this checkout, a new branch or a new worktree")
  return { cwd, task, planGate, works: works as "checkout" | "branch" | "worktree" }
}

async function buildPlanGate(ctx: Ctx, task: Task) {
  if (task.stage !== "plan") return undefined
  const gate = await readGate(ctx, task)
  if (
    !gate ||
    gate.target !== folderDoc("plan") ||
    gate.decision !== "approved" ||
    gate.settled === true
  )
    throw new Error("The Plan must be approved before starting its build")
  return gate
}

function keptTaskWorktree(retry: RunRecord | undefined, source: string, cwd: string): boolean {
  return retry?.sourceCheckout === source && retry.worktreePath === cwd && retry.cwd === cwd
}

async function taskContext(
  ctx: Ctx,
  request: TaskStart,
  retry?: RunRecord,
): Promise<LaunchContext> {
  const found = await locate(ctx, request.purpose.task)
  if (!found.ok) throw new Error(found.error.message)
  const task = found.data.task
  if (await isArchived(ctx, task))
    throw new Error("Restore this archived task before starting its agent")
  return task.stage === "chat" || request.purpose.phase === "planning"
    ? planningTaskContext(ctx, request, task)
    : buildTaskContext(ctx, request, task, retry)
}

/** The agent starts in the repository the factory belongs to; what it edits is the draft beside it. */
async function factoryContext(
  ctx: Ctx,
  request: StartRequest,
  purpose: FactoryPurpose,
): Promise<LaunchContext> {
  if (request.works && request.works !== "checkout")
    throw new Error("A factory is changed in its own checkout")
  const checkout = await resolveCheckout(ctx, purpose.project, purpose.checkout)
  if (!checkout) throw new Error("This factory's repository is not on this computer")
  const cwd = realpathSync(checkout.root)
  if (request.cwd && realpathSync(resolve(request.cwd)) !== cwd)
    throw new Error("This factory belongs to another checkout")
  return {
    cwd,
    works: "checkout",
    factoryDraftDir: await beginFactoryDraft(ctx, checkout, purpose.factory),
  }
}

export function purposeContext(
  ctx: Ctx,
  request: StartRequest,
  retry?: RunRecord,
): Promise<LaunchContext> {
  switch (request.purpose.kind) {
    case "task":
      return taskContext(ctx, request as TaskStart, retry)
    case "artifact":
      return artifactContext(ctx, request as ArtifactStart)
    case "factory":
      return factoryContext(ctx, request, request.purpose)
    case "terminal":
      return terminalContext(ctx, request as TerminalStart)
    case "new-task":
      return newTaskContext(ctx, request as NewTaskStart)
  }
}
