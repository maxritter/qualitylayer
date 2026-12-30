// `qualitylayer comments list | take | resolve <id…|all>`.

import { folderDoc } from "../../core/docs/names.ts"
import { listedComments } from "../../core/gate/comment-listing.ts"
import { ANSWER, ANSWER_EACH } from "../../core/gate/comment-types.ts"
import { takeArtifactReview } from "../../core/gate/comment-workers.ts"
import {
  COMMENT_PLACEMENT_THEN_DO,
  commentPlaces,
  readComments,
  resolveComments,
  take,
  takeFresh,
} from "../../core/gate/comments.ts"
import { readGate } from "../../core/gate/gate.ts"
import { attachmentHint } from "../../core/interaction-docs/attachments.ts"
import { dropCommentWakes } from "../../core/run/pending-wake.ts"
import type { Task } from "../../core/task/store.ts"
import { asComment, takeTeam } from "../../core/team/comments.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

async function takeOpenGateComments(
  ctx: Ctx,
  task: Task,
  target: string,
  team: ReturnType<typeof asComment>[],
): Promise<Result<unknown>> {
  const isFinal = target === "final"
  const review = await takeArtifactReview(ctx, task)
  const comments = isFinal
    ? [...(await takeFresh(ctx, task, [folderDoc("verify"), "final"])), ...review, ...team]
    : [...review, ...team]
  return ok({
    comments: await commentPlaces(ctx, task, comments),
    ...attachmentHint(comments),
    message: isFinal
      ? "Sent comments on the Verify document are included here; draft item answers wait for the decision."
      : 'New review feedback arrives with the Plan decision (qualitylayer next). If an earlier comment blocks reopening the Plan, run qualitylayer comments list, then qualitylayer comments resolve <id> --answer "<what you did>".',
    ...(comments.length > 0
      ? {
          then_do: `${COMMENT_PLACEMENT_THEN_DO} Apply each comment like feedback in the chat, then run: qualitylayer comments resolve all`,
        }
      : {}),
  })
}

async function takeCommentsCmd(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  // Gate-owned answers wait for the decision. Sent Review document notes and team feedback
  // have their own delivery and must not be hidden by an automatically reopened final gate.
  const gate = await readGate(ctx, task)
  const gateOpen = gate !== null && gate.decision === "pending" && gate.settled !== true
  const team = (await takeTeam(ctx, task)).map(asComment)
  if (gateOpen) return takeOpenGateComments(ctx, task, gate.target, team)
  const taken = await take(ctx, task)
  await dropCommentWakes(
    ctx,
    task,
    taken.map((c) => c.id),
    taken.some((c) => c.round !== undefined),
  )
  const comments = await commentPlaces(ctx, task, [...taken, ...team])
  // A comment on a build item is answered, one line each, so the Cockpit can show what became of it.
  const onBuild = comments.some((c) => "build" in c && c.build !== undefined)
  const review = taken.some((c) => c.artifactReview)
  const followUp = taken.some((c) => c.round)
    ? `answer each with ${ANSWER}. Treat comments sent with approval as notes.`
    : review
      ? `answer each with ${ANSWER}.`
      : onBuild
        ? 'apply each comment like feedback in the chat, test first, then answer each: qualitylayer comments resolve <id> --answer "<one line on what changed>".'
        : "apply each comment like feedback in the chat, then run: qualitylayer comments resolve all"
  return ok({
    comments,
    ...attachmentHint(comments),
    ...(comments.length > 0 ? { then_do: `${COMMENT_PLACEMENT_THEN_DO} ${followUp}` } : {}),
    ...(review
      ? {
          artifact_review:
            'Use qualitylayer artifact comments <name> address <id> --revision <source revision> --note "<what changed>" for each request addressed by your edit.',
        }
      : {}),
  })
}

/** The requests on artifacts among these, which only an answer settles. */
const wantingAnswer = async (ctx: Ctx, task: Task, ids: readonly string[]): Promise<string[]> =>
  (await readComments(ctx, task))
    .filter((c) => c.artifactReview && c.answer === undefined && c.resolved === undefined)
    .filter((c) => (ids.includes("all") ? c.delivered === true : ids.includes(c.id)))
    .map(({ id }) => id)

async function resolveCommentsCmd(
  ctx: Ctx,
  task: Task,
  ids: string[],
  flags: Record<string, string | true>,
): Promise<Result<unknown>> {
  if (ids.length === 0) {
    return err({
      code: "bad_args",
      message:
        'usage: qualitylayer comments resolve <id…> | all [--answer "<one line>"] [--changed]',
    })
  }
  const unanswered = typeof flags.answer === "string" ? [] : await wantingAnswer(ctx, task, ids)
  if (unanswered.length > 0)
    return err({
      code: "bad_args",
      message: `Nothing was resolved: ${unanswered.join(", ")} was sent on an artifact and needs an answer. ${ANSWER_EACH}`,
    })
  const done = await resolveComments(
    ctx,
    task,
    ids,
    typeof flags.answer === "string" ? flags.answer : undefined,
    flags.changed === true,
  )
  const sent = (await readComments(ctx, task)).filter(({ id }) => done.resolved.includes(id))
  await dropCommentWakes(
    ctx,
    task,
    done.resolved,
    sent.some((c) => c.round !== undefined),
  )
  return ok(done)
}

export async function commentsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  const { positional: ids, flags } = parseArgs(rest, ["answer"])
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (sub === "list" || sub === undefined) {
    return ok({
      comments: await listedComments(ctx, task.data),
    })
  }
  if (sub === "take") return takeCommentsCmd(ctx, task.data)
  if (sub === "resolve") return resolveCommentsCmd(ctx, task.data, ids, flags)
  return err({
    code: "bad_args",
    message: "usage: qualitylayer comments list | take | resolve <id…>",
  })
}
