import type { Ctx } from "../../ctx.ts"
import { allTasks } from "../docs/outline.ts"
import { readNeeds } from "../need/need.ts"
import { humanNeedBlockedTasks } from "../open-items.ts"
import { reviewFile } from "../review/cross.ts"
import { reviewFindings } from "../task/items.ts"
import type { Question } from "../task/question.ts"
import { pendingClarifications } from "../task/question-batch.ts"
import { sideOf } from "../task/sides.ts"
import type { VerifyMode } from "../task/stages.ts"
import type { Task } from "../task/store.ts"
import { taskFlow } from "../task-flow.ts"

/** The cards not ticked and not waiting on the person, from the agents' file of Implement. */
export async function openCards(ctx: Ctx, task: Task): Promise<number> {
  const outline = (await taskFlow(ctx, task)).plan
  if (outline === null) return 0
  const waiting = new Set((await humanNeedBlockedTasks(ctx, task)).map((id) => id.toUpperCase()))
  return allTasks(outline).filter((card) => !card.checked && !waiting.has(card.id.toUpperCase()))
    .length
}

/** The findings of a review file that carry no `Answer:` line yet. */
export async function openFindings(
  ctx: Ctx,
  task: Task,
  point: "plan" | "verify",
): Promise<number> {
  const file = reviewFile(task, point)
  if (!(await ctx.fs.exists(file))) return 0
  return reviewFindings(await ctx.fs.readFile(file)).filter((f) => f.stance === undefined).length
}

/** An App question can wait in parallel with independent fixes. A need marked set still needs checking. */
async function questionWait(ctx: Ctx, task: Task, findings?: number): Promise<"question" | null> {
  if ((await readNeeds(ctx, task)).some((n) => n.state === "set")) return null
  const unanswered = findings ?? (await openFindings(ctx, task, "verify"))
  return unanswered > 0 || (await openCards(ctx, task)) > 0 ? null : "question"
}

/** Preserve the actual Verify mode. Waiting for an answer is not an exit or a new verdict. */
export async function verifyWait(
  ctx: Ctx,
  task: Task,
  mode: VerifyMode,
  question: Question | null,
  findings?: number,
): Promise<"question" | null> {
  if (mode === "asked" || mode === "yours") return null
  // Until version 17: what 16.0.1 or earlier asked at an exit, such as a red check, waits for nobody.
  if (question?.id.startsWith("verify-exit-")) return null
  if (question) {
    // The person can ask for more detail about any member of an open batch.
    if (
      (question.more && question.more.cancelled === undefined) ||
      (await pendingClarifications(ctx, task)).length > 0
    )
      return null
    if (question.gate !== "final" && sideOf(task, question) === "terminal") return "question"
  }
  return mode === "fixing" && question !== null && question.gate !== "final"
    ? questionWait(ctx, task, findings)
    : null
}
