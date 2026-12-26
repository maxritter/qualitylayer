// A review-only task's reply: the review's text, what it checks, and where it stands.

import { phaseText } from "#workflow"
import type { Ctx } from "../../ctx.ts"
import { drawPage } from "../factory-runtime/stage-text.ts"
import { quotedBlock } from "../quoted.ts"
import { REVIEW_STOP } from "../stop/names.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { REVIEW_FILE, type ReviewStart } from "./review-only.ts"
import { readReviewRecord, readReviewStart } from "./review-only-task.ts"
import { reviewSourceWords } from "./review-only-text.ts"

type Move = { command: string; does: string; by: "agent" | "person" }

/**
 * The moves a review has: before it is saved, the reviewer and the save; after, posting the comment
 * on a pull request and, on the person's own change, saving again after the fix they asked for.
 */
export function reviewMoves(saved: boolean, start: ReviewStart | null): Move[] {
  if (!saved)
    return [
      {
        command: "qualitylayer review independent --points <file> --checkout <dir>",
        does: "start the fresh reviewer on the points",
        by: "agent",
      },
      {
        command: "qualitylayer review save --file <review.json>",
        does: "save the review",
        by: "agent",
      },
    ]
  const moves: Move[] = []
  if (start?.source.kind === "pull-request")
    moves.push({
      command: "qualitylayer review post",
      does: "post the drafted comment, when the person asks",
      by: "person",
    })
  if (start === null || start.mine)
    moves.push({
      command: "qualitylayer review save --file <review.json>",
      does: "save again after the fix the person asked for",
      by: "agent",
    })
  return moves
}

/** What the person reads on the findings page of a review: the stop has no factory that says it. */
const FINDINGS_ASK =
  "Review what the change does, what holds and what is wrong with it, before you post or fix anything."

const reviewText = (): string =>
  `${(phaseText("review") ?? "").trimEnd()}\n\n${drawPage(REVIEW_STOP, FINDINGS_ASK)}\n`

/** `next` on a review: where it stands and its moves, read only. */
export async function reviewCompass(ctx: Ctx, task: Task) {
  const saved = await readReviewRecord(ctx, task)
  const start = await readReviewStart(ctx, task)
  const what = start === null ? "the change" : reviewSourceWords(start)
  return {
    task: task.slug,
    title: task.title,
    step: null,
    stage: task.stage,
    brief: "qualitylayer review brief",
    moves: reviewMoves(saved !== null, start),
    message:
      saved === null
        ? `A review of ${what}: check it, run the fresh reviewer, then save the review.`
        : `The review of ${what} is saved; the person decides what follows.`,
  }
}

/** What the agent reads of the change: a pull request's title is its author's words, so it comes quoted. */
const startForAgent = (start: ReviewStart | null): ReviewStart | null =>
  start?.source.kind === "pull-request"
    ? { ...start, source: { ...start.source, title: quotedBlock(start.source.title) } }
    : start

export async function reviewBrief(ctx: Ctx, task: Task): Promise<Record<string, unknown>> {
  const start = await readReviewStart(ctx, task)
  const saved = await readReviewRecord(ctx, task)
  const what = start === null ? "the change" : reviewSourceWords(start)
  return {
    task: task.slug,
    type: "review",
    phase: "review",
    stage: task.stage,
    start: startForAgent(start),
    document: taskDocPath(task, "plan"),
    moves: reviewMoves(saved !== null, start),
    ...(saved === null
      ? {
          message: `Reviewing ${what}. No Plan and nothing to approve: check it, then report.`,
          instructions: reviewText(),
        }
      : {
          stop: true,
          file: `${task.dir}/${REVIEW_FILE}`,
          message: `The review of ${what} is saved. Post its comment or fix what fails only when the person asks.`,
          instructions: reviewText(),
        }),
  }
}
