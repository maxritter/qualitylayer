import { readCheckRecords } from "../core/checks.ts"
import { folderDoc } from "../core/docs/names.ts"
import { readComments } from "../core/gate/comments.ts"
import { FINAL, type GateFile, lateAnswerAt, lateAnswerLock, readGate } from "../core/gate/gate.ts"
import { reviewTargets } from "../core/gate/revision.ts"
import { readBuildStart } from "../core/git/build-start.ts"
import { agentEntry } from "../core/handoff/prompt.ts"
import type { readStart } from "../core/handoff/start.ts"
import type { DecidedElsewhere } from "../core/items.ts"
import { progressWords, readBuildProgress } from "../core/live/progress.ts"
import { readBackground, readLive, readRefusal } from "../core/live/read.ts"
import { readNeeds } from "../core/need/need.ts"
import type { LaneRow } from "../core/pages/lanes.ts"
import { readVerifyLanes } from "../core/pages/record.ts"
import { checksLaneOf } from "../core/pages/records.ts"
import { planUnwritten } from "../core/plan-proof.ts"
import { lockReason, readRun } from "../core/review/cross.ts"
import { type CheckoutBusy, checkoutBusy } from "../core/run/checkout-busy.ts"
import { listRuns } from "../core/run/registry.ts"
import { readShipRecord } from "../core/ship/choice.ts"
import { type PullRequestLife, pullRequestLife } from "../core/ship/pr-life.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
import { ghInstalled } from "../core/ship/pull-request.ts"
import { openQuestion, type Question, questionsAhead } from "../core/task/question.ts"
import { isCurrentLayout, readSession, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { LiveReport, TaskSummary } from "./api-types.ts"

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
  if (gate.decision !== "pending" || gate.settled === true || gate.target === FINAL) return null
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

export async function closedHow(ctx: Ctx, task: Task): Promise<string> {
  if (task.stage === "abandoned") return "closed without shipping"
  const life = await readPullRequestRecord(ctx, task)
  if (life?.state === "merged")
    return life.number !== null ? `merged · PR #${life.number}` : "merged"
  if (life?.state === "closed") return "closed"
  const record = await readShipRecord(ctx, task)
  if (record?.choice === "pull-request" && record.url !== undefined) {
    const number = /\/pull\/(\d+)/.exec(record.url)?.[1]
    return number !== undefined ? `PR #${number}` : "pull request"
  }
  return record?.choice === "commands" ? "approved, pushed by you" : "approved"
}

async function pullRequestOpening(ctx: Ctx, task: Task): Promise<PullRequestLife | null> {
  const ship = await readShipRecord(ctx, task)
  if (ship?.choice !== "pull-request" || (ship.state !== "opening" && ship.state !== "open"))
    return null
  const number = Number(/\/pull\/(\d+)\/?$/.exec(ship.url ?? "")?.[1] ?? Number.NaN)
  return {
    url: ship.url ?? "",
    number: Number.isFinite(number) ? number : null,
    state: "open",
    head: "",
    base: "",
    branch: task.branch ?? "",
    checks: [],
    threads: [],
    changesRequested: false,
    reviewers: [],
    stats: null,
    readAt: 0,
    followed: ghInstalled(ctx),
    waiting: {
      threads: 0,
      threadIds: [],
      failing: 0,
      changes: false,
      fixReady: false,
      left: false,
      since: null,
    },
  }
}

export async function pullRequestOfSummary(
  ctx: Ctx,
  task: Task,
): Promise<{ pullRequest?: PullRequestLife; waitingSince?: number }> {
  if (task.stage !== "shipped") return {}
  const life = (await pullRequestLife(ctx, task)) ?? (await pullRequestOpening(ctx, task))
  if (life === null) return {}
  const since = life.waiting.since
  return { pullRequest: life, ...(since !== null ? { waitingSince: since } : {}) }
}

const LIVE_BUILD_STATUSES = new Set(["starting", "running", "validated"])

function isLiveBuildRun(run: ReturnType<typeof listRuns>[number], id: string): boolean {
  if (run.purpose.kind !== "task" || run.purpose.phase === "planning") return false
  if (run.task !== id && run.purpose.task !== id) return false
  if (!LIVE_BUILD_STATUSES.has(run.status)) return false
  return !run.pendingHandover?.error
}

export function buildRunLive(ctx: Ctx, id: string): boolean {
  return listRuns(ctx.home).some((run) => isLiveBuildRun(run, id))
}

export function freshHandoverPending(ctx: Ctx, id: string): boolean {
  return listRuns(ctx.home).some((run) => {
    if (run.status !== "running") return false
    const pending = run.pendingHandover
    return pending?.mode === "fresh" && pending.task === id && !pending.error
  })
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

export async function liveReport(ctx: Ctx, task: Task): Promise<LiveReport> {
  let question = await openQuestion(ctx, task).catch(() => null)
  if (task.stage === "plan" && question?.gate === folderDoc("plan") && question.item === undefined)
    question = null
  const progress = await readBuildProgress(ctx, task).catch(() => null)
  return {
    signals: await readLive(ctx, task).catch(() => null),
    backgroundRunning: await readBackground(ctx, task).catch(() => false),
    progress: progress !== null ? { ...progress, words: progressWords(progress) } : null,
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

export async function decidedElsewhereOf(
  ctx: Ctx,
  task: Task,
  gate: GateFile | null,
): Promise<DecidedElsewhere | undefined> {
  if (gate === null || gate.decision === "pending" || gate.by === "cockpit") return undefined
  const decision = gate.decision === "approved" ? "approved" : "changes"
  const targets = reviewTargets(gate.target, task)
  const kept = (await readComments(ctx, task)).filter(
    (c) =>
      c.delivered !== true &&
      c.build === undefined &&
      c.source === undefined &&
      targets.includes(c.doc),
  )
  if (kept.length === 0 && decision === "approved") return undefined
  const session = await readSession(ctx, task)
  return {
    decision,
    by: gate.by ?? "chat",
    where: session !== null ? agentEntry(session.agent).name : "your agent",
    at: gate.decided ?? gate.opened,
    drafts: kept.length,
  }
}

export async function startCheckoutBusy(
  ctx: Ctx,
  task: Task,
): Promise<{ checkoutBusy?: CheckoutBusy | null }> {
  if (!["plan", "implement"].includes(task.stage)) return {}
  if ((await readBuildStart(ctx, task)) !== null) return {}
  return { checkoutBusy: await checkoutBusy(ctx, task) }
}

export async function servedVerifyLanes(ctx: Ctx, task: Task): Promise<LaneRow[]> {
  const lanes = (await readVerifyLanes(ctx, task.runtimeDir))?.lanes ?? []
  if (task.stage === "verify") return lanes
  const checks = await checksLaneOf(ctx, task, await readCheckRecords(ctx, task))
  return lanes.map((lane) => (lane.id === "checks" && checks.result !== "" ? checks : lane))
}
