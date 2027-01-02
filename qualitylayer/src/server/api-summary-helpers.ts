import { partsLock } from "../core/board/task-parts.ts"
import { folderDoc } from "../core/docs/names.ts"
import { countedSlices, slicesOf } from "../core/docs/slices.ts"
import { buildStarted } from "../core/done/build.ts"
import { FINAL, type GateFile, lateAnswerAt, lateAnswerLock, readGate } from "../core/gate/gate.ts"
import type { readStart } from "../core/handoff/start.ts"
import type { LiveSignals } from "../core/live/liveness.ts"
import { readBackground, readLive, readRefusal } from "../core/live/read.ts"
import { readNeeds } from "../core/need/need.ts"
import { planUnwritten } from "../core/plan-proof.ts"
import { lockReason, readRun } from "../core/review/cross.ts"
import { type CheckoutBusy, checkoutBusy } from "../core/run/checkout-busy.ts"
import { openQuestion, type Question, questionsAhead } from "../core/task/question.ts"
import { isCurrentLayout, readEvents, type Task, taskDocPath } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { LiveReport, TaskSummary } from "./api-types.ts"
import { docCache } from "./doc-cache.ts"

export {
  EARLIER_AGENT_NAME,
  filesOf,
  NUMBERED_DOC_NAME,
  planSupport,
  taskDocs,
} from "./api-doc-list.ts"

export function currentTaskGate(ctx: Ctx, task: Task) {
  return isCurrentLayout(task) ? readGate(ctx, task) : null
}

async function approveLock(ctx: Ctx, task: Task, gate: GateFile): Promise<string | null> {
  if (gate.decision !== "pending" || gate.settled === true) return null
  if (gate.target === FINAL) return partsLock(ctx, task).catch(() => null)
  if (gate.waitsFor !== undefined) {
    const run = await readRun(ctx, task, gate.waitsFor)
    if (run !== null) return lockReason(run, ctx.clock.now())
  }
  return gate.target === folderDoc("plan") ? lateAnswerLock(ctx, task) : null
}

export async function planGateLock(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
): Promise<{ locked: string | null; folding?: number }> {
  const locked = await approveLock(ctx, task, gate)
  if (locked === null || gate.target !== folderDoc("plan")) return { locked }
  const at = await lateAnswerAt(ctx, task)
  return at === null ? { locked } : { locked, folding: at }
}

/** Whether an open Plan gate asks for a Plan nobody wrote. */
export async function planGateWritten(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
): Promise<{ unwritten?: true }> {
  if (gate.decision !== "pending" || gate.settled === true || gate.target !== folderDoc("plan"))
    return {}
  return (await planUnwritten(ctx, task)) ? { unwritten: true } : {}
}

export function startChoice(
  start: Awaited<ReturnType<typeof readStart>>,
): Pick<TaskSummary, "start"> {
  if (start === null) return {}
  return {
    start: {
      where: start.where,
      agent: start.agent,
      at: start.at,
      ...(start.compact === true ? { compact: true } : {}),
      ...(start.session !== undefined ? { route: true } : {}),
    },
  }
}

const lookingInto = (question: Question): boolean =>
  question.more?.taken !== undefined && question.more.cancelled === undefined

type Todo = NonNullable<LiveSignals["todo"]>

/** An agent keeps its way through the workflow on its list too: nobody follows a build by that. */
const OWN_WAY = /\bqualitylayer\b|\bfactory\b/i

/** The list of a build: its slices, and where it keeps none what the agent noted since the build began. */
async function buildList(ctx: Ctx, task: Task, own: Todo | undefined): Promise<Todo | undefined> {
  if (task.stage !== "implement") return undefined
  const slices = await docCache.read(ctx, taskDocPath(task, "implement"), "slices", slicesOf)
  // A file is no sign of life: what the agent says now stays the newer word.
  if (slices?.length) return { at: 0, items: countedSlices(slices) }
  const began = (await readEvents(ctx, task)).findLast((event) => event.to === "implement")?.ts
  if (own === undefined || own.at < Number(began ?? 0)) return undefined
  const items = own.items.filter(({ text }) => !OWN_WAY.test(text))
  return items.length > 1 ? { ...own, items } : undefined
}

async function signalsOf(ctx: Ctx, task: Task): Promise<LiveSignals | null> {
  const signals = await readLive(ctx, task).catch(() => null)
  if (signals === null || task.type === "chat" || task.type === "review") return signals
  const { todo: own, ...others } = signals
  const todo = await buildList(ctx, task, own)
  return todo === undefined ? others : { ...others, todo }
}

export async function liveReport(ctx: Ctx, task: Task): Promise<LiveReport> {
  let question = await openQuestion(ctx, task).catch(() => null)
  if (task.stage === "plan" && question?.gate === folderDoc("plan") && question.item === undefined)
    question = null
  return {
    signals: await signalsOf(ctx, task),
    backgroundRunning: await readBackground(ctx, task).catch(() => false),
    needs: await readNeeds(ctx, task),
    refusal: await readRefusal(ctx, task),
    question:
      question !== null
        ? {
            number: question.number,
            text: question.question,
            ahead: questionsAhead(question) ?? null,
            gate: question.gate ?? null,
            ...(question.settles ? { settles: question.settles } : {}),
            front: question.front === true,
            stopped: question.stopped?.at ?? null,
            looking: lookingInto(question),
          }
        : null,
  }
}

export async function startCheckoutBusy(
  ctx: Ctx,
  task: Task,
): Promise<{ checkoutBusy?: CheckoutBusy | null }> {
  if (!["plan", "implement"].includes(task.stage)) return {}
  if (await buildStarted(ctx, task)) return {}
  return { checkoutBusy: await checkoutBusy(ctx, task) }
}
