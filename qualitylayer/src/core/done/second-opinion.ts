// The second opinion on the change: another agent QualityLayer starts itself, by its own setting. It
// reads beside the reviewers; each of its findings is answered in its file, or left with a reason.

import { createHash } from "node:crypto"
import { rename } from "node:fs/promises"
import { join, relative } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { killProcessTree } from "../platform.ts"
import { crossReviewStep, readRun, reviewFile, startReview } from "../review/cross.ts"
import { type ReviewRun, runPath } from "../review/cross-runs.ts"
import { pidAlive } from "../self.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import type { MissingItem } from "./types.ts"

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
    return { working: `Second opinion (${run.name}), started by QualityLayer`, open: [] }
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

const STOPS_WITHIN_MS = 3_000

/** The worker ends its reviewer when it is told to stop; one that does not listen is ended. */
async function stopReviewer(ctx: Ctx, { state, pid }: ReviewRun): Promise<void> {
  if (state !== "running" || pid === undefined) return
  try {
    process.kill(pid, "SIGTERM")
    for (let waited = 0; pidAlive(pid) && waited < STOPS_WITHIN_MS; waited += 50)
      await ctx.clock.sleep(50)
    if (pidAlive(pid)) killProcessTree(pid)
  } catch {
    // It ended by itself.
  }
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
  if (run !== null) await stopReviewer(ctx, run)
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
