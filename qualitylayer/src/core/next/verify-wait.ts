import type { Ctx } from "../../ctx.ts"
import { readNeeds } from "../need/need.ts"
import { reviewFile } from "../review/cross.ts"
import { reviewFindings } from "../task/items.ts"
import type { Question } from "../task/question.ts"
import { pendingClarifications } from "../task/question-batch.ts"
import { sideOf } from "../task/sides.ts"
import type { VerifyMode } from "../task/stages.ts"
import type { Task } from "../task/store.ts"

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

/** Whether a question that waits for the person is all that is left: never while they asked for more. */
export async function verifyWait(
  ctx: Ctx,
  task: Task,
  mode: VerifyMode,
  question: Question | null,
  findings: number,
): Promise<"question" | null> {
  if (mode === "asked" || mode === "yours" || question === null || question.gate === "final")
    return null
  // Until version 17: what 16.0.1 or earlier asked at an exit, such as a red check, waits for nobody.
  if (question.id.startsWith("verify-exit-")) return null
  // The person can ask for more detail about any member of an open batch.
  if (
    (question.more && question.more.cancelled === undefined) ||
    (await pendingClarifications(ctx, task)).length > 0
  )
    return null
  if (sideOf(task, question) === "terminal") return "question"
  const set = (await readNeeds(ctx, task)).some((need) => need.state === "set")
  return mode === "fixing" && !set && findings === 0 ? "question" : null
}
