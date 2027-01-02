import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { readGate } from "../gate/gate-types.ts"
import type { RepoRef } from "../paths.ts"
import {
  appendEvent,
  createTask,
  listTasks,
  loadTask,
  patchReadme,
  readmeFrontmatter,
  type Task,
} from "../task/store.ts"
import { factorySelectionOf, pinFactory } from "./card-factory.ts"
import { type Ledger, record } from "./store.ts"
import type { BoardCard } from "./types.ts"

export function attachTask(c: BoardCard, task: Task) {
  c.task = `${task.repoId}~${task.slug}`
  c.stage = task.stage
  c.state = task.stage === "shipped" ? "shipped" : "active"
  c.status = task.stage === "plan" ? "Planning" : task.stage
}
/**
 * A linked task still in Plan from before tasks kept their cadence takes the board's, both
 * approvals, unless its Plan already waits on a gate under another cadence; a task's own cadence
 * is never changed.
 */
async function pinBoardGates(ctx: Ctx, task: Task): Promise<Task> {
  if (task.stage !== "plan" || task.gateMode !== undefined) return task
  const pending = (await readGate(ctx, task))?.decision === "pending"
  if (pending && (await readConfig(ctx)).gateMode !== "two-gates") return task
  await patchReadme(ctx, task, { gate_mode: "two-gates" })
  return { ...task, gateMode: "two-gates" }
}

/**
 * A part of a large change the person approved with the whole Plan: its own Plan is written and shown,
 * and asks nobody again. Its final approval stays.
 */
export async function coverPlan(ctx: Ctx, task: Task, whole: Task): Promise<Task> {
  if (task.stage !== "plan" || task.gateMode !== "two-gates") return task
  await patchReadme(ctx, task, { gate_mode: "verify-only" })
  const approved_with = `${whole.repoId}~${whole.slug}`
  await appendEvent(ctx, task, {
    event: "task_classified",
    gate_mode: "verify-only",
    approved_with,
  })
  return { ...task, gateMode: "verify-only" }
}

/** The task this very start already made, before the Board knew of it. Another Board may have the same card. */
async function taskMadeBy(ctx: Ctx, repo: RepoRef, start: string) {
  for (const task of await listTasks(ctx, repo))
    if ((await readmeFrontmatter(ctx, task)).board_start === start) return task
  return null
}

export async function provision(
  ctx: Ctx,
  repo: RepoRef,
  card: BoardCard,
  db: Ledger,
  start: string,
): Promise<Task> {
  const slug = card.task?.split("~")[1]
  if (slug) {
    const task = await loadTask(ctx, repo, slug)
    if (!task) throw Error("The linked task is unavailable in this checkout.")
    return pinBoardGates(ctx, task)
  }
  const reused = await taskMadeBy(ctx, repo, start)
  if (reused) {
    attachTask(card, reused)
    return reused
  }
  const factorySelection = factorySelectionOf(repo, card)
  const factoryRun = factorySelection && (await pinFactory(ctx, card, factorySelection))
  const task = await createTask(ctx, repo, card.title, {
    title: card.title,
    answers: "app",
    approvals: "app",
    board: { id: card.id, start },
    ...(factorySelection ? { factory: factorySelection } : {}),
    ...(factoryRun ? { factoryRun } : {}),
  })
  attachTask(card, task)
  record(db, "QualityLayer", `Started ${card.title}`, ctx.clock.now(), card)
  return task
}
