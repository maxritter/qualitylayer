import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { recordAttestation } from "../attestations.ts"
import { type DecidedItem, flattenItems, openCount } from "../items.ts"
import { lockReason, planReviewWork, readRun } from "../review/cross.ts"
import { applyOverrides } from "../scaling.ts"
import { taskItems } from "../task/items.ts"
import { openQuestion } from "../task/question.ts"
import { readBatch } from "../task/question-batch.ts"
import { patchReadme, readEvents, type Task } from "../task/store.ts"
import type { Comment } from "./comments.ts"
import { lateAnswerLock, validatedPlanRevision } from "./gate-late.ts"
import { headNow } from "./gate-phase.ts"
import {
  CONFIRM_ITEM,
  FINAL,
  type GateFile,
  type OutsideApproval,
  PLAN_INVALID,
  PLAN_TARGET,
  type RecordOptions,
} from "./gate-types.ts"

export async function applyAppDraftSideEffects(
  ctx: Ctx,
  task: Task,
  unsent: Comment[],
  covered: Record<string, DecidedItem> | null,
): Promise<void> {
  const added = unsent
    .filter((c) => c.kind === "add-review")
    .map((c) => (c.remark === "second opinion" ? "+second-opinion" : "+security"))
  if (added.length > 0) {
    const overridden = applyOverrides(task.overrides, [...new Set(added)])
    if (overridden.ok) await patchReadme(ctx, task, { overrides: overridden.data })
  }
  for (const c of unsent) {
    if (c.kind !== "confirm" || c.item === undefined || !c.item.startsWith(CONFIRM_ITEM)) continue
    if (c.seen !== undefined && c.seen !== covered?.[c.item]?.digest) continue
    await recordAttestation(ctx, task, {
      item: c.item.slice(CONFIRM_ITEM.length),
      text: c.remark.trim() !== "" ? c.remark : "Confirmed in the App",
      by: "you",
    })
  }
}

/** The Plan's approval waits on the person: their answers to open questions or required decisions. */
export const OPEN_PLAN_QUESTIONS = "Answer the open Plan questions before approving."
export const OPEN_PLAN_DECISIONS = "Answer the required Plan decisions before approving."

function isRequiredOpenPlanItem(item: ReturnType<typeof flattenItems>[number]): boolean {
  if (item.step !== "plan" || item.uncounted || openCount([item]) === 0) return false
  return (
    item.kind === "decision" || item.kind === "mockup" || (item.kind === "finding" && item.blocking)
  )
}

async function checkPlanQuestionsAndItems(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  force = false,
): Promise<Result<void>> {
  if (!force) {
    const work = await planReviewWork(ctx, task)
    if (work && work.pending.length > 0) {
      return err({
        code: "review_pending",
        message: "The planning agent must process the completed review before Plan approval.",
      })
    }
  }
  const question = await openQuestion(ctx, task)
  const finalQuestion = question?.gate === gate.target && question.item === undefined
  const batch = await readBatch(ctx, task)
  const hasOtherQuestion =
    (question !== null && !finalQuestion) ||
    batch?.questions.some((q) => q.id !== question?.id || !finalQuestion)
  if (hasOtherQuestion)
    return err({
      code: "review_pending",
      message: OPEN_PLAN_QUESTIONS,
    })
  const folding = await lateAnswerLock(ctx, task)
  if (folding !== null) return err({ code: "review_pending", message: folding })
  const required = flattenItems(await taskItems(ctx, task, gate)).filter(isRequiredOpenPlanItem)
  if (required.length) {
    return err({
      code: "review_pending",
      message: OPEN_PLAN_DECISIONS,
    })
  }
  return ok(undefined)
}

type GivenReview = Pick<OutsideApproval, "id" | "url">

/**
 * Whether a review on GitHub approved an earlier round of this task: each approves one. A decision
 * keeps its review, so this holds where the process stopped before the review was marked as seen.
 */
export async function reviewsCounted(
  ctx: Ctx,
  task: Task,
): Promise<(review: GivenReview) => boolean> {
  const counted = (await readEvents(ctx, task)).flatMap(
    (event) => (event.approvedReview as GateFile | undefined)?.outside ?? [],
  )
  return ({ id, url }) =>
    counted.some((each) =>
      each.id !== undefined && id !== undefined ? each.id === id : each.url === url,
    )
}

/**
 * An approval given on GitHub covers the commit it names, whatever the agents do here meanwhile, and
 * approves one round. Asked under the gate's lock: another look may have counted it a moment ago.
 */
export async function checkOutsideCommit(
  ctx: Ctx,
  task: Task,
  { outside }: RecordOptions,
): Promise<Result<undefined>> {
  if (outside === undefined) return ok(undefined)
  if ((await reviewsCounted(ctx, task))(outside))
    return err({
      code: "review_pending",
      message: `${outside.name ?? outside.login}'s review approved an earlier round of this task; this one needs a review of its own.`,
    })
  const head = await headNow(ctx, task)
  if (head === outside.revision) return ok(undefined)
  const approved = `${outside.name ?? outside.login} approved ${outside.revision.slice(0, 7)}`
  return err({
    code: "review_pending",
    message:
      head === null
        ? `${approved}; Git cannot say which commit is here now, so the approval waits.`
        : `${approved}; the change moved since (${head.slice(0, 7)}). Send it again (qualitylayer gate open final --via ${outside.via}).`,
  })
}

/** The Plan's revision an approval stands on; for the final review, whether an outside one still fits. */
async function approvedRevision(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  options: RecordOptions,
): Promise<Result<string | undefined>> {
  if (gate.target === FINAL) return checkOutsideCommit(ctx, task, options)
  if (gate.target !== PLAN_TARGET) return ok(undefined)
  const revision = await validatedPlanRevision(ctx, task)
  return revision === null ? err({ code: "review_pending", message: PLAN_INVALID }) : ok(revision)
}

export async function validateApprovalGuards(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  options: RecordOptions,
): Promise<Result<string | undefined>> {
  const revision = await approvedRevision(ctx, task, gate, options)
  if (!revision.ok) return revision
  if (!options.force && gate.target !== FINAL && gate.waitsFor !== undefined) {
    const run = await readRun(ctx, task, gate.waitsFor)
    return err({
      code: "review_pending",
      message:
        run !== null
          ? lockReason(run, ctx.clock.now())
          : "Approve unlocks when the second opinion is in",
    })
  }
  if (gate.target === PLAN_TARGET) {
    const checked = await checkPlanQuestionsAndItems(ctx, task, gate, options.force === true)
    if (!checked.ok) return checked
  }
  return revision
}
