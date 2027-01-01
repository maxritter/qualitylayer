// The second opinion on the change: another agent QualityLayer starts itself, by its own setting. It
// reads beside the reviewers; each of its findings is answered in its file, or left with a reason.

import { createHash } from "node:crypto"
import { rename } from "node:fs/promises"
import { join, relative } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { crossReviewStep, readRun, reviewFile, startReview } from "../review/cross.ts"
import { endReview, runPath, stopReview } from "../review/cross-runs.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import type { MissingItem } from "./types.ts"

/** The name the second opinion is left by while it reads. */
export const SECOND_OPINION = "review:second-opinion"

export type SecondOpinion = { working?: string; open: MissingItem[] }

/** What it says that nobody answered in its file yet; one still at work, or gone, says nothing. */
export async function unanswered(ctx: Ctx, task: Task): Promise<{ id: string; text: string }[]> {
  if ((await readRun(ctx, task, "verify"))?.state === "running") return []
  const text = await ctx.fs.readFile(reviewFile(task, "verify")).catch(() => "")
  return reviewFindings(text)
    .filter(({ stance }) => stance === undefined)
    .map(({ what, detail }) => ({
      id: `finding:${createHash("sha256").update(`${what}\n${detail}`).digest("hex").slice(0, 8)}`,
      text: `Second opinion: ${JSON.stringify([what, detail].filter(Boolean).join(" ").slice(0, 300))}`,
    }))
}

export async function secondOpinion(ctx: Ctx, task: Task): Promise<SecondOpinion> {
  const known = await readRun(ctx, task, "verify")
  const step = known === null ? await crossReviewStep(ctx, task, "verify") : null
  const run = known ?? (step === null ? null : await startReview(ctx, task, step))
  if (run === null) return { open: [] }
  const file = reviewFile(task, "verify")
  if (run.state === "running")
    return {
      working: `${SECOND_OPINION} · Second opinion (${run.name}), started by QualityLayer`,
      open: [],
    }
  // One that ended without an answer holds nothing: it was advice, and the person's page says it is missing.
  const shown = relative(task.dir, file).replaceAll("\\", "/")
  return {
    open: (await unanswered(ctx, task)).map(({ id, text }) => ({
      id,
      what: `${text} Under it in \`${shown}\`: \`Answer: Taken · <what changed>\` or \`Answer: Kept · <why>\`.`,
      leave: true,
    })),
  }
}

/** Ends one that still reads: the person's page then says that it did not run, and why. Null where none reads. */
export async function leaveSecondOpinion(ctx: Ctx, task: Task, why: string): Promise<true | null> {
  const run = await readRun(ctx, task, "verify")
  if (run?.state !== "running") return null
  await endReview(ctx, task, run, why)
  return true
}

/**
 * Take back a review whose reader or checkout is not the task's any more; its answer is kept under
 * records/, and the next one due starts anew.
 */
export async function withdrawSecondOpinion(
  ctx: Ctx,
  task: Task,
  point: "plan" | "verify" = "verify",
): Promise<void> {
  const run = await readRun(ctx, task, point)
  if (run !== null) await stopReview(ctx, run)
  await ctx.fs.remove(runPath(task, point))
  const answer = reviewFile(task, point)
  if (!(await ctx.fs.exists(answer))) return
  const kept = join(task.dir, RECORDS_DIR)
  await ctx.fs.mkdir(kept)
  await rename(
    answer,
    join(kept, `${point === "plan" ? "plan-review" : "second-opinion"}-${ctx.clock.now()}.md`),
  )
}
