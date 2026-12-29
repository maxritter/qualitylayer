import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { doneMeansOf } from "../docs/done-means.ts"
import { isAdopted, originalChanged, originalIntact } from "../task/adoption.ts"
import { currentTaskRecordOwner } from "../task/answer-migration.ts"
import type { Task } from "../task/store.ts"
import { type Comment, delivered, resolveComments } from "./comments.ts"
import { expectedTarget, ONE_GATE, PLAN_TARGET } from "./gate-types.ts"
import { reviewTargets } from "./revision.ts"

function checkOpenStageTarget(task: Task, target: string): Result<void> {
  const expected = expectedTarget(task)
  if (expected === null)
    return err({ code: "bad_args", message: `no gate can be opened at stage "${task.stage}"` })
  if (target !== expected) {
    const message =
      target === PLAN_TARGET || expected === PLAN_TARGET
        ? `${ONE_GATE}, opened in Plan; this task is at stage "${task.stage}"`
        : `at stage "${task.stage}" the gate opens on ${expected}, not ${target}`
    return err({ code: "bad_args", message })
  }
  return ok(undefined)
}

const NO_POINT =
  "The Plan has no numbered sentence under *Done means*. Write there, as `1. …`, what somebody can check when the change is done, then run `qualitylayer gate open plan` again."

/** What keeps an approval from opening: the wrong step, an original that was edited, nothing to check. */
export async function openRefusal(ctx: Ctx, task: Task, target: string): Promise<Result<void>> {
  const stageCheck = checkOpenStageTarget(task, target)
  if (!stageCheck.ok || target !== PLAN_TARGET) return stageCheck
  if (isAdopted(task) && !(await originalIntact(ctx, task)))
    return err({ code: "validation_failed", message: await originalChanged(ctx, task), errors: [] })
  return (await doneMeansOf(ctx, task)).length > 0
    ? ok(undefined)
    : err({ code: "validation_failed", message: NO_POINT, errors: [] })
}

function isPlainPlanAgreement(comment: Comment, target: string, targets: string[]): boolean {
  if (target !== PLAN_TARGET || !targets.includes(comment.doc)) return false
  if (comment.item === undefined || comment.kind !== "agree") return false
  return (
    comment.remark.trim() === "" && comment.answer === undefined && comment.resolved === undefined
  )
}

export async function checkPendingOpenComments(
  ctx: Ctx,
  task: Task,
  target: string,
): Promise<Result<void>> {
  const targets = reviewTargets(target, task)
  if (await currentTaskRecordOwner(ctx, task)) return ok(undefined)
  const previousAnnotations = await delivered(ctx, task)
  const plainAgreements = previousAnnotations.filter((comment) =>
    isPlainPlanAgreement(comment, target, targets),
  )
  if (plainAgreements.length) {
    await resolveComments(
      ctx,
      task,
      plainAgreements.map((comment) => comment.id),
      "Kept as agreed.",
    )
  }
  const pending = (await delivered(ctx, task)).filter(
    (c) => targets.includes(c.doc) && c.answer === undefined && c.resolved === undefined,
  )
  if (pending.length > 0) {
    return err({
      code: "bad_args",
      message:
        `${pending.length} review comment(s) on ${target} are still unresolved: ` +
        `${pending.map((c) => c.id).join(", ")}. Apply each, then run ` +
        `\`qualitylayer comments resolve <id…>\` (or \`all\`) and open the gate again.`,
    })
  }
  return ok(undefined)
}
