import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { validateDoc } from "../docs/validate.ts"
import { missingCheckError, missingFromPlan } from "../required-lines.ts"
import { isAdopted, originalChanged, originalIntact } from "../task/adoption.ts"
import { currentTaskRecordOwner } from "../task/answer-migration.ts"
import type { Task } from "../task/store.ts"
import { type Comment, delivered, resolveComments } from "./comments.ts"
import { expectedTarget, isDocument, ONE_GATE, PLAN_TARGET } from "./gate-types.ts"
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

async function validateGateDocuments(ctx: Ctx, task: Task, target: string): Promise<Result<void>> {
  for (const document of reviewTargets(target, task)) {
    const report = await validateDoc(ctx, task.dir, document, { runtimeDir: task.runtimeDir })
    if (!report.ok) return report
    if (!report.data.valid) {
      const errors = report.data.errors
      const count = errors.filter((e) => e.severity === "error").length
      return err({
        code: "validation_failed",
        message: `${target} has ${count} validation error(s); fix them and open the gate again`,
        errors,
      })
    }
  }
  return ok(undefined)
}

export async function validateOpenStageAndDocs(
  ctx: Ctx,
  task: Task,
  target: string,
): Promise<Result<void>> {
  const stageCheck = checkOpenStageTarget(task, target)
  if (!stageCheck.ok) return stageCheck
  if (target === PLAN_TARGET && isAdopted(task) && !(await originalIntact(ctx, task)))
    return err({ code: "validation_failed", message: await originalChanged(ctx, task), errors: [] })
  if (isDocument(target)) {
    const docsOk = await validateGateDocuments(ctx, task, target)
    if (!docsOk.ok) return docsOk
  }
  if (target === PLAN_TARGET) {
    const missing = await missingFromPlan(ctx, task)
    if (missing.length > 0) {
      return err({
        code: "validation_failed",
        message: `${target} does not name ${missing.length === 1 ? "a Project check" : `${missing.length} Project checks`} the instructions require; fix it and open the gate again`,
        errors: missing.map(missingCheckError),
      })
    }
  }
  return ok(undefined)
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
