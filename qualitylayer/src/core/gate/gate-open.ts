import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { agentSession, detectAgent } from "../agents/detect.ts"
import { patchFrontmatter } from "../docs/frontmatter.ts"
import { skipsPlanGate } from "../flow.ts"
import { unwrittenNote } from "../plan-proof.ts"
import {
  crossReviewStep,
  handleOf,
  planReviewWork,
  pointFor,
  readRun,
  startReview,
} from "../review/cross.ts"
import { planReviewCoverage } from "../review/plan-input.ts"
import { dropPlanReviewWake } from "../review/review-wake.ts"
import { notedPage, pageFields } from "../stop/reply.ts"
import { finalStop, planStop } from "../stop/stops.ts"
import { settleProfile } from "../task/intake-profile.ts"
import { questionsHoldNote } from "../task/question-waiting.ts"
import { approvesInAgent } from "../task/sides.ts"
import { appendEvent, patchReadme, type Task, touchSession } from "../task/store.ts"
import { withPushPlace } from "./final-review-build.ts"
import { tryAutoApprovePlanGate } from "./gate-auto-approve.ts"
import { chatReview, chatReviewPickerCalls } from "./gate-chat.ts"
import { ensureFinalReviewUnlocked } from "./gate-final-review.ts"
import { lateAnswerMove, planReviewQuestionMove } from "./gate-late.ts"
import {
  chatTurn,
  finalOpenBatchFields,
  formatOpenGateMessage,
  resolveOpenIdentity,
  resolveReviewedCoverage,
} from "./gate-open-format.ts"
import { checkPendingOpenComments, validateOpenStageAndDocs } from "./gate-open-helpers.ts"
import { approvalPhase } from "./gate-phase.ts"
import {
  FINAL,
  type GateFile,
  isDocument,
  ONE_GATE,
  type OpenResult,
  PLAN_TARGET,
  readGate,
  writeGate,
} from "./gate-types.ts"
import { lockPath } from "./lock.ts"
import { outsideApp } from "./outside-wait.ts"
import { approvalsOf } from "./plan-approval.ts"
import { gateRevision } from "./revision.ts"

async function openFinalGate(ctx: Ctx, task: Task): Promise<Result<OpenResult>> {
  if ((await approvalPhase(ctx, task)) !== "review") {
    return err({
      code: "bad_args",
      message:
        "The final gate opens when Verify's checks pass: the agents are still checking. Run `qualitylayer next` to see the moves.",
    })
  }
  const gate = await ensureFinalReviewUnlocked(ctx, task)
  if (gate?.decision === "approved") {
    return err({
      code: "bad_args",
      message:
        "The approval is already recorded; do not approve again. Run `qualitylayer ship` to complete it.",
    })
  }
  if (gate === null || gate.settled === true) {
    return err({
      code: "bad_args",
      message: "no gate can be opened: Verify is checking the change again",
    })
  }
  const page = await notedPage(ctx, task, await finalStop(ctx, task))
  const asked = await withPushPlace(ctx, task, gate)
  const review = await chatReview(ctx, task, FINAL)
  const picker = await chatReviewPickerCalls(ctx, task, asked, review)
  return ok({
    gateId: asked.id ?? String(asked.opened),
    target: FINAL,
    opened: asked.opened,
    message: "Review the change, give feedback or approve once.",
    ...pageFields(page),
    your_turn: "Ready for code review and approval",
    then_do: "qualitylayer next",
    chat_review: review,
    ...picker,
  })
}

async function persistOpenedGate(
  ctx: Ctx,
  task: Task,
  target: string,
  gate: GateFile,
): Promise<void> {
  await writeGate(ctx, task, gate)
  await patchReadme(ctx, task, { gate: task.stage })
  if (isDocument(target)) {
    const docPath = join(task.dir, target)
    await ctx.fs.writeFile(
      docPath,
      patchFrontmatter(await ctx.fs.readFile(docPath), { status: "review" }),
    )
  }
  await touchSession(ctx, task, detectAgent(ctx.env), "waiting")
  await appendEvent(ctx, task, { event: "gate_opened", target })
}

async function startOpenReviews(ctx: Ctx, task: Task, target: string) {
  const point = pointFor(target)
  const step = point !== null ? await crossReviewStep(ctx, task, point) : null
  const review = step !== null ? await startReview(ctx, task, step) : null
  const settledRun = review ?? (point !== null ? await readRun(ctx, task, point) : null)
  const plannerWork = target === PLAN_TARGET ? await planReviewWork(ctx, task) : null
  const waitsFor =
    plannerWork !== null && plannerWork.pending.length > 0
      ? ("plan" as const)
      : settledRun?.state === "running" && point !== null
        ? point
        : undefined
  const coverage =
    target === PLAN_TARGET ? await planReviewCoverage(ctx, task, settledRun) : undefined
  return { review: review ?? settledRun, plannerWork, waitsFor, settledRun, coverage }
}

async function openDocumentGate(ctx: Ctx, task: Task, target: string): Promise<Result<OpenResult>> {
  const { review, plannerWork, waitsFor, settledRun, coverage } = await startOpenReviews(
    ctx,
    task,
    target,
  )
  const page = await notedPage(ctx, task, target === PLAN_TARGET ? await planStop(ctx, task) : null)
  const standing = await readGate(ctx, task)
  const revision = await gateRevision(ctx, task, target)
  const identity = resolveOpenIdentity({
    standing,
    target,
    revision,
    waitsFor,
    now: ctx.clock.now(),
  })
  const { reviewed, shownCoverage } = resolveReviewedCoverage({
    standing,
    target,
    revision,
    waitsFor,
    settledRun,
    coverage,
  })
  const openedGate: GateFile = {
    id: identity.id,
    revision: identity.revision,
    target,
    opened: identity.opened,
    decision: "pending",
    session: agentSession(ctx.env),
    ...(reviewed !== undefined ? { reviewed } : {}),
    ...(shownCoverage !== undefined ? { planReviewCoverage: shownCoverage } : {}),
    ...(waitsFor !== undefined ? { waitsFor } : {}),
  }
  await persistOpenedGate(ctx, task, target, openedGate)
  if (target === PLAN_TARGET && waitsFor === undefined) await dropPlanReviewWake(ctx, task)
  const gateMode = await approvalsOf(ctx, task)
  const skipHumanApproval =
    waitsFor !== undefined || (target === PLAN_TARGET && skipsPlanGate(gateMode))
  const chat = skipHumanApproval ? [] : await chatReview(ctx, task, target)
  const folding =
    target === PLAN_TARGET && waitsFor === undefined ? await lateAnswerMove(ctx, task) : null
  const findingQuestion =
    plannerWork !== null && plannerWork.pending.length > 0
      ? await planReviewQuestionMove(ctx, task)
      : null
  const yourTurn = !skipHumanApproval && approvesInAgent(task) ? chatTurn(target) : undefined
  const picker = await chatReviewPickerCalls(ctx, task, openedGate, chat)
  const asked =
    target === PLAN_TARGET && findingQuestion === null ? await questionsHoldNote(ctx, task) : null
  const message = formatOpenGateMessage({
    task,
    target,
    gateMode,
    review,
    plannerWork,
    shownCoverage,
    unwritten: target === PLAN_TARGET ? await unwrittenNote(ctx, task) : null,
    folding,
    findingQuestion,
  })
  return ok({
    gateId: identity.id,
    gateMode,
    message: asked === null ? message : `${message} ${asked}`,
    ...pageFields(page),
    target,
    opened: identity.opened,
    ...(review !== null ? { reviews: [handleOf(task, review, outsideApp(ctx, task))] } : {}),
    chat_review: chat,
    ...picker,
    ...finalOpenBatchFields(task, target, identity.id, chat),
    ...(yourTurn !== undefined ? { your_turn: yourTurn } : {}),
    then_do: folding?.then_do ?? findingQuestion?.then_do ?? "qualitylayer next",
  })
}

async function openUnlocked(ctx: Ctx, task: Task, target: string): Promise<Result<OpenResult>> {
  if (target !== FINAL && target !== PLAN_TARGET)
    return err({ code: "bad_args", message: ONE_GATE })
  if (target === PLAN_TARGET && task.stage === "plan") await settleProfile(ctx, task)
  if (target === FINAL && task.stage === "verify") return openFinalGate(ctx, task)
  const validated = await validateOpenStageAndDocs(ctx, task, target)
  if (!validated.ok) return validated
  const commentsOk = await checkPendingOpenComments(ctx, task, target)
  if (!commentsOk.ok) return commentsOk
  return openDocumentGate(ctx, task, target)
}

/** Open a gate. Validates first; refuses with validation_failed. Every gate waits for the user unless gateMode skips Plan. */
export async function open(ctx: Ctx, task: Task, target: string): Promise<Result<OpenResult>> {
  const opened = await ctx.fs.withLock(lockPath(task), () => openUnlocked(ctx, task, target))
  return tryAutoApprovePlanGate(ctx, task, opened)
}
