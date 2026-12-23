// `qualitylayer gate wait [--wait-seconds <n>]`: event-driven wait for a gate decision, comments or
// a running review in outside-App sessions, so the agent wakes immediately when the person acts in
// the App or the reviewers finish.

import {
  ownDecision,
  requestWorked,
  taskRequest,
} from "../../core/factory-runtime/person-request.ts"
import { roundFeedback } from "../../core/gate/comment-listing.ts"
import { recoverRound } from "../../core/gate/comment-round.ts"
import { takeReviewQuestions } from "../../core/gate/comments.ts"
import * as gate from "../../core/gate/gate.ts"
import { pollGatePlanState } from "../../core/gate/gate-wait.ts"
import { shipCommand, waitingShips } from "../../core/next/ship.ts"
import { planApprovedReply } from "../../core/next-ship.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { takePlanningComments } from "../../core/planning-comments.ts"
import { PLAN_REVIEW_HANDOFF, readRun, reviewFile } from "../../core/review/cross.ts"
import {
  TASK_GONE,
  taskGone,
  waitForRuntimeChange,
  waitSliceMs,
} from "../../core/run/watch-runtime.ts"
import { reconcilePickerCompletions } from "../../core/task/picker-completion.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs } from "./shared.ts"
import { makeHeldCall, type ShownStop } from "./stop-shown.ts"

const WAIT_USAGE = "usage: qualitylayer gate wait [--wait-seconds <1..540>]"

function parseWaitArgs(rest: string[]): Result<number | undefined> {
  const { positional, flags } = parseArgs(rest, ["wait-seconds"])
  if (positional.length > 0) return err({ code: "bad_args", message: WAIT_USAGE })
  if (flags["wait-seconds"] === undefined) return ok(undefined)
  if (typeof flags["wait-seconds"] !== "string")
    return err({ code: "bad_args", message: "--wait-seconds needs an integer from 1 to 540" })
  const seconds = Number(flags["wait-seconds"])
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 540)
    return err({ code: "bad_args", message: "--wait-seconds must be an integer from 1 to 540" })
  return ok(seconds)
}

async function approvalNotes(ctx: Ctx, task: Task) {
  const notes = await roundFeedback(ctx, task)
  return notes ? { notes } : {}
}

const shipNext = (slug: string) =>
  `The final review was approved in the QualityLayer App. Run \`${shipCommand(slug)} --json\`.`

/**
 * The approval closed the task, so no open one is left to wait on: the wait names its closing step.
 * Null when no approved task waits for that.
 */
export async function closedWait(ctx: Ctx): Promise<Record<string, unknown> | null> {
  const repo = await resolveBoundRepo(ctx)
  const slug = repo.ok ? (await waitingShips(ctx, repo.data))[0]?.slug : undefined
  return slug === undefined
    ? null
    : { decision: "approved", target: gate.FINAL, task: slug, then: shipNext(slug) } // NOSONAR — JSON CLI protocol string field, not a thenable
}

/** The approval's reply: the Plan's stop honours the approval's handover; the final one ships. */
async function approvedReply(
  ctx: Ctx,
  task: Task,
  approved: gate.GateFile,
): Promise<Record<string, unknown>> {
  if (approved.target === gate.FINAL)
    return {
      then: shipNext(task.slug), // NOSONAR — JSON CLI protocol string field, not a thenable
    }
  // Approve ▾ › Choose where to build: the person starts the build from the App.
  if (approved.handover === "manual")
    return {
      then: "The Plan was approved in the QualityLayer App; the person chooses there where the build runs. End your turn without running `qualitylayer build start`.", // NOSONAR — JSON CLI protocol string field, not a thenable
    }
  // The wait wakes on the saved decision, often before its settle has moved the task to Implement:
  // apply it here (settle runs once and waits for one in progress), so the stop honours the handover.
  if (approved.settled !== true) await gate.settle(ctx, task, approved).catch(() => null)
  const stop = await planApprovedReply(ctx, task)
  if (stop === null)
    return {
      then: `The Plan was approved in the QualityLayer App. Run \`qualitylayer build start --task ${task.slug} --json\` to start implementing.`, // NOSONAR — JSON CLI protocol string field, not a thenable
    }
  return { ...stop, then: stop.instructions } // NOSONAR — JSON CLI protocol string field, not a thenable
}

/**
 * No gate is open, but the step's review runs (the Plan's after `plan draft`, the change's second
 * opinion in Verify): wait for it (null), then hand its findings over.
 */
async function reviewWithoutGate(ctx: Ctx, task: Task): Promise<Record<string, unknown> | null> {
  const point = task.stage === "plan" ? "plan" : task.stage === "verify" ? "verify" : null
  const run = point === null ? null : await readRun(ctx, task, point)
  if (point === null || run === null)
    return {
      decision: "none",
      target: task.stage,
      then: "No gate is open. Run `qualitylayer next --json`.", // NOSONAR — JSON CLI protocol string field, not a thenable
    }
  if (run.state === "running") return null
  const file = reviewFile(task, point)
  return {
    decision: "review-ready",
    target: point,
    file,
    then:
      point === "plan"
        ? `${PLAN_REVIEW_HANDOFF} Its findings are in ${file}.` // NOSONAR — JSON CLI protocol string field, not a thenable
        : `The second opinion on the change is in ${file}. Run \`qualitylayer next --json\`.`,
  }
}

/**
 * A decision the session already acted on: gate.json keeps the Plan's approval through Verify, and
 * a decision older than the step's review run was taken before the review this session waits for.
 */
async function heardBefore(ctx: Ctx, task: Task, current: gate.GateFile): Promise<boolean> {
  if (current.decision === "pending") return false
  if (current.target !== gate.FINAL && task.stage === "verify") return true
  if (current.target === gate.FINAL && current.decision === "changes" && current.settled)
    if (await requestWorked(ctx, task)) return true
  const point = task.stage === "plan" ? "plan" : task.stage === "verify" ? "verify" : null
  const run = point === null ? null : await readRun(ctx, task, point)
  return run !== null && current.decided !== undefined && run.started > current.decided
}

/** The person's decision handed over once, or null while the gate still waits for one. */
async function decidedReply(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile,
): Promise<Record<string, unknown> | null> {
  if (current.decision === "approved") {
    return {
      decision: "approved",
      target: current.target,
      ...(current.asked ? { remark: current.asked } : {}),
      ...(await approvedReply(ctx, task, current)),
      ...(await approvalNotes(ctx, task)),
    }
  }
  if (current.decision !== "changes") return null
  // The wait wakes on the saved decision, often before its settle has sent the task back: apply it here.
  const final = current.target === gate.FINAL
  if (final && current.settled !== true) await gate.settle(ctx, task, current).catch(() => null)
  const asked = await taskRequest(ctx, task)
  const remark = current.requestChanges?.text ?? current.asked
  return {
    decision: "changes",
    target: current.target,
    ...(remark && !asked?.includes(remark) ? { remark } : {}),
    ...(asked === null ? {} : { message: asked }),
    then:
      asked !== null
        ? "Run `qualitylayer next --json` for this stage's moves."
        : final
          ? 'Changes were requested in the QualityLayer App. Run `qualitylayer comments list --json`, apply each comment test first, answer each with `qualitylayer comments resolve <id> --answer "<what changed>"`, then run `qualitylayer verify recheck`.' // NOSONAR — JSON CLI protocol string field, not a thenable
          : "Changes were requested in the QualityLayer App. Run `qualitylayer comments list --json` to read the feedback and address it.",
  }
}

/** Comments the person left while the gate waits, taken so they are handed over once. */
async function commentsReply(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile,
): Promise<Record<string, unknown> | null> {
  const comments =
    current.target === gate.FINAL
      ? await takeReviewQuestions(ctx, task)
      : await takePlanningComments(ctx, task)
  if (comments.length === 0) return null
  return {
    decision: "comments",
    target: current.target,
    comments,
    then:
      current.target === gate.FINAL
        ? 'The person asked about lines of the change: answer each with `qualitylayer comments resolve <id> --answer "<your answer>"` (a question changes no code), then run `qualitylayer gate wait --json` again.' // NOSONAR — JSON CLI protocol string field, not a thenable
        : "The person left comments in the QualityLayer App. Run `qualitylayer comments list --json`, address each comment, and update the gate.",
  }
}

async function checkGateWait(ctx: Ctx, task: Task): Promise<Record<string, unknown> | null> {
  if (await taskGone(ctx, task))
    return {
      decision: "none",
      target: task.stage,
      then: TASK_GONE,
    } // NOSONAR — JSON CLI protocol string field, not a thenable
  await reconcilePickerCompletions(ctx, task).catch(() => {})
  const own = await ownDecision(ctx, task)
  if (own) return own.waiting ? null : own
  const current = await gate.readGate(ctx, task)
  if (current === null || (await heardBefore(ctx, task, current)))
    return reviewWithoutGate(ctx, task)
  if (!current.settled) await recoverRound(ctx, task, current)
  const decided = await decidedReply(ctx, task, current)
  if (decided !== null) return decided
  // The Plan's reviewers are done, or a late answer waits to be folded in.
  const planState = await pollGatePlanState(ctx, task, current)
  if (planState !== null) return planState.ok ? { target: current.target, ...planState.data } : null
  if (current.waitsFor === "verify" && (await readRun(ctx, task, "verify"))?.state !== "running")
    return {
      decision: "review-ready",
      target: current.target,
      file: reviewFile(task, "verify"),
      then: `The second opinion on the change is in ${reviewFile(task, "verify")}. Run \`qualitylayer next --json\`.`, // NOSONAR — JSON CLI protocol string field, not a thenable
    }
  return commentsReply(ctx, task, current)
}

/** The wait's own words, after where the person reads the stop while the call to it did not arrive. */
const missedCall = (missed: ShownStop | null, then: string) =>
  missed === null
    ? { then } // NOSONAR — JSON CLI protocol string field, not a thenable
    : { url: missed.url, then: `${missed.words} ${then}` } // NOSONAR — JSON CLI protocol string field, not a thenable

export async function waitGateCmd(ctx: Ctx, task: Task, rest: string[]): Promise<Result<unknown>> {
  const seconds = parseWaitArgs(rest)
  if (!seconds.ok) return seconds
  const missed = await makeHeldCall(ctx, task).catch(() => null)
  const resolved = await waitForRuntimeChange(
    task.runtimeDir,
    () => checkGateWait(ctx, task),
    waitSliceMs(ctx, seconds.data),
  )
  if (resolved !== null) return ok(resolved)
  const read = await gate.readGate(ctx, task)
  const current = read !== null && (await heardBefore(ctx, task, read)) ? null : read
  const what =
    current === null || current.waitsFor !== undefined
      ? "the review"
      : "the person's decision in the QualityLayer App"
  return ok({
    status: "waiting",
    waiting: true,
    gate: current?.target ?? task.stage,
    ...missedCall(
      missed,
      `Still waiting for ${what}. Run \`qualitylayer gate wait --json\` again.`,
    ), // NOSONAR — JSON CLI protocol string field, not a thenable
  })
}
