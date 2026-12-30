// Who else reads one task's Plan and change, from Settings, the person's words and what is risky in it.

import type { Ctx } from "../ctx.ts"
import { independentReviewModeOf } from "./config.ts"
import type { Config } from "./config-values.ts"
import { taskConfig } from "./factory/task-settings.ts"
import { planReaders } from "./review/factory-planners.ts"
import { crossesBoundary, type Flow, opinionWord, type ReviewSkip } from "./scaling.ts"
import { type Task, taskDocPath } from "./task/store.ts"

/** The Plan's `**Trust boundary:** …` value; null without the line. */
export const trustBoundaryOf = (plan: string): string | null =>
  /^\*\*Trust boundary:\*\*(.*)$/im.exec(plan)?.[1]?.trim() ?? null

/** Whether the Plan names a trust boundary the change crosses. */
export async function planIsRisky(ctx: Ctx, task: Task): Promise<boolean> {
  const plan = await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => "")
  return crossesBoundary(trustBoundaryOf(plan))
}

/** Why no fresh reviewer is due, where none is: Settings say Off, or Automatic finds the change small. */
export const reviewSkipOf = (config: Config): ReviewSkip =>
  independentReviewModeOf(config) === "off" ? "off" : "small"

/** `risky` answers for the change: `done` weighs what was built, not only what the Plan says. */
export async function taskFlow(
  ctx: Ctx,
  task: Task,
  risky: () => Promise<boolean> = () => planIsRisky(ctx, task),
): Promise<Flow> {
  const { secondOpinion } = await taskConfig(ctx, task)
  const due = async (point: "plan" | "change", when: "off" | "risky" | "always") =>
    opinionWord(task, point) ??
    (secondOpinion.enabled && when !== "off" && (when === "always" || (await risky())))
  return {
    // Readers named for the Plan, by the person for this task or by its factory, always read it.
    planReview:
      (await due("plan", secondOpinion.plan ?? "risky")) ||
      (opinionWord(task, "plan") !== false &&
        (await planReaders(ctx, task, () => planIsRisky(ctx, task))).length > 0),
    changeSecondOpinion: await due("change", secondOpinion.change),
  }
}
