// `verify judge` while a factory's own stage holds the task: that stage's reviews go to fresh
// reviewers. The same verb and the same helpers as Verify's reviewer, before Verify.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { stageCompassOf } from "../factory-runtime/stage-compass.ts"
import { ownStageActive, ownStageRunning } from "../factory-runtime/stage-hold.ts"
import { handOutReviews } from "../factory-runtime/stage-review-handout.ts"
import { outsideWait } from "../factory-runtime/stage-review-outside.ts"
import { reviewLabel } from "../factory-runtime/stage-reviews.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { GATE_WAIT } from "../gate/outside-wait.ts"
import { staff } from "../helper-staff.ts"
import { startHelpers } from "../helpers.ts"
import type { Task } from "../task/store.ts"
import { helperFields } from "./plan.ts"
import { refused } from "./refusal.ts"
import { base, type NextPayload } from "./shared.ts"

/** The reply for a factory's own stage; null when a Standard step holds the task. */
export async function stageReviewsReply(ctx: Ctx, task: Task): Promise<Result<NextPayload> | null> {
  const run = await pinnedRunOf(ctx, task)
  if (!run || !ownStageActive(run)) return null
  const own = ownStageRunning(run)
  if (!own?.stage.parallel?.length) {
    const compass = stageCompassOf(run)
    return refused(
      `No review to hand out: ${compass?.message ?? ""}`,
      (compass?.moves ?? []).map((move) => ({ what: move.does, move: move.command })),
    )
  }
  const { stage, attempt } = own
  const complete = `qualitylayer factory complete --attempt ${attempt.attemptId}`
  const { helpers, standing, outside, running } = await handOutReviews(ctx, task, { run, ...own })
  const wait = `Reviews by another agent run in the background: ${outsideWait(ctx)}`
  const idle = standing
    .filter(({ record }) => record?.outcome === "not-needed")
    .map(
      ({ review, record }) =>
        `${reviewLabel(review)}: ${record?.summary} · ${record?.reason?.replace(/\.$/, "")}.`,
    )
    .concat(outside)
  if (helpers.length === 0 && running)
    return ok(
      base(task, {
        phase: "reviews",
        message: `${stage.displayName}: ${idle.join(" ")}`,
        instructions: wait,
        then_do: GATE_WAIT,
      }),
    )
  if (helpers.length === 0)
    return ok(
      base(task, {
        phase: "reviews",
        message: `Every review ${stage.displayName} needs is settled. ${idle.join(" ")}`.trim(),
        then_do: complete,
      }),
    )
  const staffed = await staff(ctx, helpers)
  await startHelpers(ctx, task, staffed.on)
  const names =
    helpers.length === 1
      ? "one fresh reviewer"
      : `${helpers.length} fresh reviewers, one review each`
  return ok(
    base(task, {
      phase: "reviews",
      message: `${stage.displayName}: ${names}.${idle.map((words) => ` ${words}`).join("")}`,
      instructions: [
        staffed.off,
        running ? wait : "",
        `Each reviewer records its own verdict; never record one for it. When they have all reported, run \`${complete}\`: it reads the verdicts, and a finding that has to be fixed takes the task back to the build.`,
      ]
        .filter((part) => part !== "")
        .join("\n\n"),
      ...helperFields(staffed.on),
      then_do: complete,
    }),
  )
}
