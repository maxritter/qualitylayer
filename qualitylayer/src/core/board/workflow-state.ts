// Where a card's task stands in its workflow, as the board shows it: at work, waiting on the person or over.

import type { Ctx } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { stageBlocked, stageGateHold } from "../factory-runtime/stage-hold.ts"
import { openGate } from "../gate/gate-types.ts"
import { shipStatePath } from "../ship/closing-record.ts"
import { landingView } from "../ship/landing.ts"
import { pageDue, recheckRuns } from "../stop/page-due.ts"
import { isArchived } from "../task/archive.ts"
import { openQuestion } from "../task/question-store.ts"
import { readmeFrontmatter, readSession, type Task } from "../task/store.ts"
import type { BoardCard } from "./types.ts"

type WorkflowState = Pick<
  BoardCard,
  "stage" | "state" | "status" | "shipped" | "shippedAt" | "landed"
>

async function shippedState(ctx: Ctx, task: Task): Promise<WorkflowState> {
  const [fm, landing] = await Promise.all([
    readmeFrontmatter(ctx, task),
    landingView(ctx, task).catch(() => null),
  ])
  const shipped = String(fm.shipped ?? "")
  const receipt = await ctx.fs
    .readFile(shipStatePath(task))
    .then((raw) => JSON.parse(raw)?.shipped)
    .catch(() => undefined)
  const shippedAt = Number.isFinite(receipt) ? Number(receipt) : Date.parse(shipped)
  return {
    stage: task.stage,
    state: "shipped",
    status: "Shipped",
    shipped,
    shippedAt: Number.isFinite(shippedAt) ? shippedAt : undefined,
    ...(landing?.state === "landed" ? { landed: true } : {}),
  }
}

function waitingStatus(
  stage: string,
  waits: { question: unknown; gate: unknown; session: { state?: string } | null | undefined },
) {
  if (waits.question) return "Answer a question"
  if (waits.gate) return stage === "plan" ? "Review the Plan" : "Review the change"
  if (waits.session?.state === "waiting")
    return stage === "implement" ? "Start the build" : "Continue task"
  return undefined
}

function activeStatus(stage: string) {
  if (stage === "plan") return "Planning"
  return stage === "verify" ? "Verifying" : "Building"
}

/** The page of the open stop is still being drawn: the agents' work, as on every other surface. */
const drawing = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await pageDue(ctx, task, await readSession(ctx, task))) !== null

/** The open stop is still the agents': they draw its page or check the change again. */
const agentsHold = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await recheckRuns(ctx, task, await readSession(ctx, task))) || (await drawing(ctx, task))

async function waitingNow(ctx: Ctx, task: Task, waits: Parameters<typeof waitingStatus>[1]) {
  const held = waits.gate && !waits.question && (await agentsHold(ctx, task))
  return held ? undefined : waitingStatus(task.stage, waits)
}

/** Since when a factory's own stage calls the person, at its gate or out of fix rounds; null when none does. */
export async function stageCalls(ctx: Ctx, task: Task): Promise<number | null> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const hold = stageGateHold(run) ?? stageBlocked(run)
  return run === null || hold === null || (await drawing(ctx, task)) ? null : run.updatedAt
}

export async function workflowState(ctx: Ctx, task: Task): Promise<WorkflowState> {
  const stage = task.stage
  if ((await isArchived(ctx, task)) || stage === "abandoned")
    return { stage, state: "archived", status: "Archived" }
  if (stage === "shipped") return shippedState(ctx, task)
  const [gate, question, session] = await Promise.all([
    openGate(ctx, task),
    openQuestion(ctx, task),
    readSession(ctx, task),
  ])
  const waiting = await waitingNow(ctx, task, { question, gate, session })
  if (waiting) return { stage, state: "needs-you", status: waiting }
  return { stage, state: "active", status: activeStatus(stage) }
}
