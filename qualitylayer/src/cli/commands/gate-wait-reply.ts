// What `qualitylayer gate wait` hands over: the person's decision, their comments, or a review that
// finished.

import { requestWorked, taskRequest } from "../../core/factory-runtime/person-request.ts"
import { roundFeedback } from "../../core/gate/comment-listing.ts"
import { recoverRound } from "../../core/gate/comment-round.ts"
import { ANSWER_EACH } from "../../core/gate/comment-types.ts"
import { takeArtifactReview } from "../../core/gate/comment-workers.ts"
import { takeReviewQuestions } from "../../core/gate/comments.ts"
import * as gate from "../../core/gate/gate.ts"
import { pollGatePlanState } from "../../core/gate/gate-wait.ts"
import { afterApproval } from "../../core/next/after-approval.ts"
import { planApprovedReply } from "../../core/next-ship.ts"
import { takePlanningComments } from "../../core/planning-comments.ts"
import { PLAN_REVIEW_HANDOFF, readRun, reviewFile } from "../../core/review/cross.ts"
import type { Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"

type Reply = Record<string, unknown>

async function approvalNotes(ctx: Ctx, task: Task) {
  const notes = await roundFeedback(ctx, task)
  return notes ? { notes } : {}
}

/** The final approval, heard: `then_do` always says what is left, also where that is nothing. */
export async function finalReply(ctx: Ctx, task: Task): Promise<Reply> {
  const { message, then_do: next } = await afterApproval(ctx, task)
  return { then_do: next === undefined ? message : `${message} Run \`${next}\`.` }
}

/** The approval's reply: the Plan's stop honours the approval's handover; the final one ships. */
async function approvedReply(ctx: Ctx, task: Task, approved: gate.GateFile): Promise<Reply> {
  if (approved.target === gate.FINAL) {
    if (approved.settled !== true) await gate.settle(ctx, task, approved).catch(() => null)
    return finalReply(ctx, task)
  }
  // Approve ▾ › Choose where to build: the person starts the build from the App.
  if (approved.handover === "manual")
    return {
      then_do:
        "The Plan was approved in the QualityLayer App; the person chooses there where the build runs. End your turn.",
    }
  // The wait wakes on the saved decision, and `settled` stands in it before the task has moved to
  // Implement: settling applies it once and waits for one in progress, so the stop honours the handover.
  await gate.settle(ctx, task, approved).catch(() => null)
  const stop = await planApprovedReply(ctx, task)
  if (stop === null)
    return {
      then_do: `The Plan was approved in the QualityLayer App. Build it and test it, then run \`qualitylayer done --task ${task.slug}\`.`,
    }
  return stop
}

/** The step whose review a wait may be for; other steps have none. */
function reviewPoint(task: Task): "plan" | "verify" | null {
  return task.stage === "plan" || task.stage === "verify" ? task.stage : null
}

const secondOpinionIn = (file: string): string =>
  `The second opinion on the change is in ${file}. Run \`qualitylayer next --json\`.`

function secondOpinionReply(task: Task, current: gate.GateFile): Reply {
  const file = reviewFile(task, "verify")
  return { decision: "review-ready", target: current.target, file, then_do: secondOpinionIn(file) }
}

/**
 * No gate is open, but the step's review runs (the Plan's after `plan draft`, the change's second
 * opinion in Verify): wait for it (null), then hand its findings over.
 */
export async function reviewWithoutGate(ctx: Ctx, task: Task): Promise<Reply | null> {
  const point = reviewPoint(task)
  const run = point === null ? null : await readRun(ctx, task, point)
  if (point === null || run === null)
    return {
      decision: "none",
      target: task.stage,
      then_do: "No gate is open. Run `qualitylayer next --json`.",
    }
  if (run.state === "running") return null
  const file = reviewFile(task, point)
  return {
    decision: "review-ready",
    target: point,
    file,
    then_do:
      point === "plan"
        ? `${PLAN_REVIEW_HANDOFF} Its findings are in ${file}.`
        : secondOpinionIn(file),
  }
}

/**
 * A decision the session already acted on: gate.json keeps the Plan's approval through Verify, and
 * a decision older than the step's review run was taken before the review this session waits for.
 */
export async function heardBefore(ctx: Ctx, task: Task, current: gate.GateFile): Promise<boolean> {
  if (current.decision === "pending") return false
  if (current.target !== gate.FINAL && task.stage === "verify") return true
  if (current.target === gate.FINAL && current.decision === "changes" && current.settled)
    if (await requestWorked(ctx, task)) return true
  const point = reviewPoint(task)
  const run = point === null ? null : await readRun(ctx, task, point)
  return run !== null && current.decided !== undefined && run.started > current.decided
}

/** The person's decision handed over once, or null while the gate still waits for one. */
async function decidedReply(ctx: Ctx, task: Task, current: gate.GateFile): Promise<Reply | null> {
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
    then_do:
      asked !== null
        ? "Run `qualitylayer next --json` for this stage's moves."
        : final
          ? 'Changes were requested in the QualityLayer App. Run `qualitylayer comments list --json`, apply each comment test first, answer each with `qualitylayer comments resolve <id> --answer "<what changed>"`, then run `qualitylayer done`.'
          : "Changes were requested in the QualityLayer App. Run `qualitylayer comments list --json` to read the feedback and address it.",
  }
}

/** Comments the person left while the gate waits, taken so they are handed over once. */
async function commentsReply(ctx: Ctx, task: Task, current: gate.GateFile): Promise<Reply | null> {
  const onArtifacts = await takeArtifactReview(ctx, task)
  if (onArtifacts.length > 0)
    return {
      decision: "comments",
      target: current.target,
      comments: onArtifacts,
      then_do: `The person sent this on an artifact. ${ANSWER_EACH} Then run \`qualitylayer gate wait --json\` again.`,
    }
  const comments =
    current.target === gate.FINAL
      ? await takeReviewQuestions(ctx, task)
      : await takePlanningComments(ctx, task)
  if (comments.length === 0) return null
  return {
    decision: "comments",
    target: current.target,
    comments,
    then_do:
      current.target === gate.FINAL
        ? 'The person asked about lines of the change: answer each with `qualitylayer comments resolve <id> --answer "<your answer>"` (a question changes no code), then run `qualitylayer gate wait --json` again.'
        : "The person left comments in the QualityLayer App. Run `qualitylayer comments list --json`, address each comment, and update the gate.",
  }
}

/** What an open gate has for the session: a decision, a finished review or comments; null waits on. */
export async function standingGateReply(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile,
): Promise<Reply | null> {
  if (!current.settled) await recoverRound(ctx, task, current)
  const decided = await decidedReply(ctx, task, current)
  if (decided !== null) return decided
  // The Plan's reviewers are done, or a late answer waits to be folded in.
  const planState = await pollGatePlanState(ctx, task, current)
  if (planState !== null) return planState.ok ? { target: current.target, ...planState.data } : null
  if (current.waitsFor === "verify" && (await readRun(ctx, task, "verify"))?.state !== "running")
    return secondOpinionReply(task, current)
  return commentsReply(ctx, task, current)
}
