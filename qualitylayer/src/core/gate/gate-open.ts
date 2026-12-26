import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { agentSession, detectAgent } from "../agents/detect.ts"
import { readConfig } from "../config.ts"
import { patchFrontmatter } from "../docs/frontmatter.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { type GateMode, skipsPlanGate } from "../flow.ts"
import { approvedHandover } from "../next/implement.ts"
import { planApprovedReply } from "../next-ship.ts"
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
import { managed } from "../run/bind.ts"
import { isPlanningRunRecord } from "../run/promote-build.ts"
import { updateRun } from "../run/registry.ts"
import { notedPage, pageFields } from "../stop/reply.ts"
import { finalStop, planStop } from "../stop/stops.ts"
import { settleProfile } from "../task/intake-profile.ts"
import { questionsHoldNote } from "../task/question-waiting.ts"
import { approvesInAgent, asksInAgent } from "../task/sides.ts"
import { appendEvent, patchReadme, type Task, touchSession } from "../task/store.ts"
import { chatReview, chatReviewPickerCalls } from "./gate-chat.ts"
import { ensureFinalReviewUnlocked, withPushPlace } from "./gate-final-review.ts"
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
  OPEN_PLAN_DECISIONS,
  OPEN_PLAN_QUESTIONS,
  validateApprovalGuards,
} from "./gate-record-guards.ts"
import { settle } from "./gate-settle.ts"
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
import { GATE_WAIT, outsideApp } from "./outside-wait.ts"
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
  if (gate === null || gate.settled === true) {
    return err({
      code: "bad_args",
      message: "no gate can be opened: Verify is checking the change again",
    })
  }
  if (gate.decision === "approved") {
    return err({
      code: "bad_args",
      message:
        "The approval is already recorded; do not approve again. Run `qualitylayer ship` to complete it.",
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
    then: "qualitylayer next",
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

type AutoApproval =
  | { gate: GateFile; gateMode: GateMode; revision?: string | undefined }
  | { blocked: string; gateMode: GateMode }

async function eligibleAutoApproveGate(
  ctx: Ctx,
  task: Task,
  result: Result<OpenResult>,
): Promise<AutoApproval | null> {
  if (!result.ok || result.data.target !== PLAN_TARGET) return null
  const gateMode = result.data.gateMode ?? task.gateMode ?? (await readConfig(ctx)).gateMode
  if (!skipsPlanGate(gateMode)) return null
  const gate = await readGate(ctx, task)
  const ready =
    gate !== null &&
    gate.target === PLAN_TARGET &&
    gate.decision === "pending" &&
    gate.waitsFor === undefined
  if (!ready) return null
  const guards = await validateApprovalGuards(ctx, task, gate, {})
  return guards.ok
    ? { gate, gateMode, revision: guards.data }
    : { blocked: guards.error.message, gateMode }
}

/**
 * The move while the person's answers block the auto-approval: wait for them, not reopen the gate.
 * A session the App runs, or one whose blocker is asked in its chat, ends its turn and hears the
 * answers; one outside the App waits with a command that returns when they come. Null for a
 * blocker that is the agent's own work.
 */
function personWait(
  ctx: Ctx,
  task: Task,
  blocked: string,
): Pick<OpenResult, "then" | "wait"> | null {
  if (blocked !== OPEN_PLAN_QUESTIONS && blocked !== OPEN_PLAN_DECISIONS) return null
  // Questions are answered on the questions' side, the Plan's decisions on the approvals' side.
  const inChat = blocked === OPEN_PLAN_QUESTIONS ? asksInAgent(task) : approvesInAgent(task)
  // An answered question comes back to the session; the Plan's decisions are settled with the
  // person's approval, and that approval is what wakes it.
  const back =
    blocked === OPEN_PLAN_QUESTIONS
      ? "their answers come back to this session"
      : "they settle the Plan's decisions and approve it, and the approval comes back to this session"
  if (!outsideApp(ctx, task) || inChat)
    return { then: `End your turn while the person answers; ${back}.` }
  const wait = blocked === OPEN_PLAN_QUESTIONS ? "qualitylayer question poll --wait" : GATE_WAIT
  return { wait, then: `${wait} --json` }
}

/** What blocks the auto-approval, the move while it does, and the command that approves after. */
function blockedAutoApproval(
  ctx: Ctx,
  task: Task,
  data: OpenResult,
  blocked: string,
  gateMode: GateMode,
): OpenResult {
  const rerun = `Once that is settled, run \`qualitylayer gate open plan\` again to auto-approve (${gateMode} mode).`
  // A named move (a late answer to fold in, a review question) stays the next step.
  if (data.then !== "qualitylayer next") return { ...data, message: `${data.message} ${rerun}` }
  const person = personWait(ctx, task, blocked)
  return person !== null
    ? { ...data, message: `Auto-approval waits for the person: ${blocked} ${rerun}`, ...person }
    : {
        ...data,
        message: `Auto-approval waits: ${blocked} ${rerun}`,
        then: "qualitylayer gate open plan",
      }
}

/**
 * The auto-approved Plan goes through the handover an approval in the App takes. Under Settings'
 * fresh handover, an App planner is handed over at its turn's end (the App starts the build with
 * Build defaults), and any other session gets the approved Plan's reply, as `gate wait` gives it;
 * otherwise this session builds.
 */
async function autoApprovedReply(
  ctx: Ctx,
  task: Task,
  approved: GateFile,
  gateMode: GateMode,
): Promise<OpenResult> {
  const base = {
    gateId: approved.id ?? String(approved.opened),
    target: approved.target,
    opened: approved.opened,
    autoApproved: true as const,
    gateMode,
    chat_review: [],
  }
  const here: OpenResult = {
    ...base,
    message: `Plan validated and auto-approved (${gateMode} mode). Do not wait for the person — run \`qualitylayer build start\` now to proceed directly to Implement.`,
    then: "qualitylayer build start",
  }
  // The same handover the stop guard reads, so the reply and the guard agree on who builds.
  if (approvedHandover(approved, await taskConfig(ctx, task)) === "continue") return here
  const run = managed(ctx)
  if (run !== null && run.status === "running" && isPlanningRunRecord(run)) {
    try {
      updateRun(ctx.home, run.id, run.generation, {
        pendingHandover: {
          mode: "fresh",
          task: `${task.repoId}~${task.slug}`,
          ...(approved.id ? { gateId: approved.id } : {}),
          requestedAt: new Date(ctx.clock.now()).toISOString(),
        },
      })
      const handover =
        "Settings start a fresh build session: end your turn now, without running build start; QualityLayer starts the build as soon as it ends."
      return {
        ...base,
        message: `Plan validated and auto-approved (${gateMode} mode). ${handover}`,
        then: handover,
      }
    } catch {
      // The run moved on (a new generation): the approved Plan's reply below.
    }
  }
  // Any other session (outside the App, or one no running App planner names) hears the approved
  // Plan's reply, as `gate wait` gives it: a fresh session's prompt, or build here.
  const stop = await planApprovedReply(ctx, task)
  if (stop === null) return here
  const said = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback)
  return {
    ...stop,
    ...base,
    message: said(stop.message, here.message),
    then: said(stop.instructions, here.then),
  }
}

async function tryAutoApprovePlanGate(
  ctx: Ctx,
  task: Task,
  result: Result<OpenResult>,
): Promise<Result<OpenResult>> {
  const eligible = await eligibleAutoApproveGate(ctx, task, result)
  if (!eligible || !result.ok) return result
  if ("blocked" in eligible)
    return ok(blockedAutoApproval(ctx, task, result.data, eligible.blocked, eligible.gateMode))
  const { gate, gateMode, revision } = eligible
  const approved: GateFile = {
    ...gate,
    decision: "approved",
    decided: ctx.clock.now(),
    by: "auto-mode",
    revision: revision ?? gate.revision,
  }
  await ctx.fs.withLock(lockPath(task), async () => {
    await writeGate(ctx, task, approved)
    await appendEvent(ctx, task, { event: "plan_auto_approved", gateMode })
  })
  const settled = await settle(ctx, task, approved)
  return settled.ok ? ok(await autoApprovedReply(ctx, task, approved, gateMode)) : result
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
    then: folding?.then ?? findingQuestion?.then ?? "qualitylayer next",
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
