import { readCheckProgress } from "../core/check-progress.ts"
import { readChecklist } from "../core/checklist.ts"
import { readConfig } from "../core/config.ts"
import { type TaskCost, taskCost } from "../core/cost/index.ts"
import { readBuildRecord } from "../core/docs/build-log.ts"
import { folderDoc } from "../core/docs/names.ts"
import {
  ensureFinalReview,
  FINAL,
  type GateFile,
  markGateShown,
  pendingDecision,
  settle,
} from "../core/gate/gate.ts"
import { gateKey } from "../core/gate/gate-types.ts"
import { builtPlace, outsideLead, plannedPlace } from "../core/handoff/outside.ts"
import { readStart } from "../core/handoff/start.ts"
import { buildLine } from "../core/helpers.ts"
import { markSet, readNeeds, untold } from "../core/need/need.ts"
import { refreshPages } from "../core/pages/refresh.ts"
import { passRoles, qualityRowsFor } from "../core/polish.ts"
import { profileOf } from "../core/profile/name.ts"
import { requiredViewIfTaken } from "../core/required-lines.ts"
import { changesRequested } from "../core/review/notes.ts"
import { readPlanningStart } from "../core/run/planning-start.ts"
import { taskDesignView } from "../core/share/task-design.ts"
import { stopViews } from "../core/stop/views.ts"
import { isArchived } from "../core/task/archive.ts"
import { claimedByOthers } from "../core/task/binding.ts"
import {
  answeredQuestions,
  openQuestion,
  projectedQuestion,
  readHeartbeat,
} from "../core/task/question.ts"
import { isCurrentLayout, isTerminal, loadTask, type Task } from "../core/task/store.ts"
import { intakeOf, taskFlow } from "../core/task-flow.ts"
import { readAssignment } from "../core/verification.ts"
import { readVerifyActivity } from "../core/verify-activity.ts"
import { writeViewing } from "../core/viewing.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { readFactoryFields } from "./api-detail-components.ts"
import {
  answering,
  buildImplementStart,
  buildSlicesFromOutline,
  collectTaskFilesAndEvidence,
  isInPersonReview,
  mapVerificationRecord,
  readChatTaskDetail,
  readDetailCollections,
  readReusedChecks,
  readReviewSection,
  readShippedDetail,
} from "./api-detail-helpers.ts"
import { locate, taskBroken } from "./api-projects.ts"
import { openChosenPullRequest } from "./api-ship-open.ts"
import { listAllTasks } from "./api-summary.ts"
import {
  currentTaskGate,
  servedVerifyLanes,
  startCheckoutBusy,
  startChoice,
  taskDocs,
} from "./api-summary-helpers.ts"
import type { TaskDetail } from "./api-types.ts"
import { cachedBuildLog } from "./doc-cache.ts"
import { cachedPullRequest } from "./pull-request-poll.ts"
import { stepPages } from "./step-pages.ts"
import { wakeTaskSession } from "./task-wake.ts"

/** The page somebody shared that the task builds from, for a task that has one. */
async function sharedDesignOf(ctx: Ctx, task: Task): Promise<Pick<TaskDetail, "sharedDesign">> {
  const sharedDesign = await taskDesignView(ctx, task)
  return sharedDesign ? { sharedDesign } : {}
}

async function readVerifyFields(input: {
  ctx: Ctx
  task: Task
  hasVerification: boolean
  sessionId: string | null
  events: Record<string, unknown>[]
  checkedHead: string | undefined
}) {
  if (!input.hasVerification) return {}
  return {
    verifyLanes: await servedVerifyLanes(input.ctx, input.task),
    verifyActivity: await readVerifyActivity(
      input.ctx,
      input.task,
      input.sessionId,
      input.events,
      input.checkedHead,
    ),
  }
}

async function readTaskPlacesAndState(
  ctx: Ctx,
  task: Task,
  action: TaskDetail["action"],
  gateFile: GateFile | null,
) {
  const outside = isTerminal(task.stage) ? null : await outsideLead(ctx, task)
  const start = outside === null && action !== "implement" ? null : await readStart(ctx, task)
  const [plannedIn, builtIn, required, question] = await Promise.all([
    plannedPlace(ctx, task),
    builtPlace(ctx, task),
    requiredViewIfTaken(ctx, task),
    gateFile?.finalReview
      ? Promise.resolve(null)
      : openQuestion(ctx, task).then((q) => q && projectedQuestion(q)),
  ])
  return {
    outside,
    placeFields: {
      planningStart: await readPlanningStart(ctx, task),
      planHandover: (await readConfig(ctx)).planHandover,
      ...(outside === null ? {} : { outside }),
      ...startChoice(start),
      ...(plannedIn === null ? {} : { planned: plannedIn }),
      ...(builtIn === null ? {} : { built: builtIn }),
      viewingEligible: (await claimedByOthers(ctx, task.repoId, null)).has(task.slug),
      checkProgress: await readCheckProgress(ctx, task),
      taskProgress: await buildLine(ctx, task),
      reusedChecks: await readReusedChecks(ctx, task),
      ...(required === null ? {} : { required }),
      question,
      answeredQuestions: await answeredQuestions(ctx, task),
      questionWait: await readHeartbeat(ctx, task),
    },
  }
}

// From when this server tries again to apply an approval that could not be applied: a while later, or
// never again where the task refused it.
const applyFrom = new Map<string, number>()
const APPLY_AGAIN_MS = 20_000
const REFUSED = new Set(["illegal_transition", "earlier_layout", "no_gate"])
/** A read shows the task as it is once another process holds its gate this long. */
const APPLY_WAIT_MS = 3_000

/** The task, closed now if the person's final approval was saved and the process stopped before that. */
async function withApprovalApplied(ctx: Ctx, task: Task): Promise<Task> {
  const saved = await pendingDecision(ctx, task)
  if (saved?.target !== FINAL || saved.decision !== "approved") return task
  const key = `${task.runtimeDir}#${gateKey(saved)}`
  if (ctx.clock.now() < (applyFrom.get(key) ?? 0) || (await isArchived(ctx, task))) return task
  applyFrom.set(key, ctx.clock.now() + APPLY_AGAIN_MS)
  const applied = await settle(ctx, task, saved, { app: true, waitMs: APPLY_WAIT_MS }).catch(
    () => null,
  )
  // The page does not wait for GitHub; the ship record says how the opening went.
  if (applied?.ok) void openChosenPullRequest(ctx, task)
  else if (applied && REFUSED.has(applied.error.code)) applyFrom.set(key, Number.POSITIVE_INFINITY)
  return (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task
}

async function readTaskDetail(
  ctx: Ctx,
  id: string,
  options: { proofFiles?: boolean; shown?: boolean },
): Promise<Result<TaskDetail>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { project } = found.data
  if (found.data.task.type === "chat" || found.data.task.type === "review")
    return ok(await readChatTaskDetail(ctx, project, found.data.task))
  const task = await withApprovalApplied(ctx, found.data.task)
  const [docs, record, flowed, cachedLog] = await Promise.all([
    taskDocs(ctx, task),
    readBuildRecord(ctx, task),
    taskFlow(ctx, task),
    cachedBuildLog(ctx, task),
  ])
  const outline = flowed.plan
  const [implementStart, filesInfo, shippedPr, reviewing] = await Promise.all([
    buildImplementStart(ctx, task, flowed, outline),
    collectTaskFilesAndEvidence(ctx, task, docs),
    task.stage === "shipped" ? cachedPullRequest(ctx, task) : Promise.resolve(null),
    isInPersonReview(ctx, task),
  ])
  const gateFile = reviewing ? await ensureFinalReview(ctx, task) : await currentTaskGate(ctx, task)
  const hasVerification = ["verify", "shipped"].includes(task.stage)
  const checkedSource =
    task.stage === "verify" || gateFile?.finalReview?.code ? await readAssignment(ctx, task) : null
  if (options.shown === true && gateFile?.target === FINAL && gateFile.shown === undefined)
    await markGateShown(ctx, task)
  const [col, shippedDetail, checkoutBusy, pages] = await Promise.all([
    readDetailCollections({
      ctx,
      project,
      task,
      gateFile,
      outline,
      logText: cachedLog?.text ?? null,
      record,
      evidence: filesInfo.evidence,
      checkedSource,
      proofFiles: options.proofFiles,
    }),
    readShippedDetail(ctx, task, shippedPr),
    startCheckoutBusy(ctx, task),
    stepPages(ctx, task),
  ])
  const { outside, placeFields } = await readTaskPlacesAndState(
    ctx,
    task,
    col.summary.action,
    gateFile,
  )
  const [verifyFields, reviewFields] = await Promise.all([
    readVerifyFields({
      ctx,
      task,
      hasVerification,
      sessionId: outside?.sessionId ?? col.summary.live?.signals?.sessionId ?? null,
      events: col.events,
      checkedHead: checkedSource?.head,
    }),
    readReviewSection({
      ctx,
      task,
      reviewing,
      gateFile,
      checkedSource,
      changedFiles: col.changedFiles,
      review: col.review,
    }),
  ])
  const showFlow =
    outline !== null || task.stage === "implement" || col.summary.gate?.target === folderDoc("plan")
  const [factoryFields, stops, sharedDesign] = await Promise.all([
    readFactoryFields(ctx, task),
    stopViews(ctx, task),
    sharedDesignOf(ctx, task),
  ])
  return ok({
    ...col.summary,
    ...placeFields,
    ...sharedDesign,
    ...(col.summary.gate !== null ? { gate: col.summary.gate } : {}),
    items: col.items,
    parts: col.parts,
    checked: col.checked,
    ...(col.planDiff !== null ? { planDiff: col.planDiff } : {}),
    ...(col.decidedElsewhere !== undefined ? { decidedElsewhere: col.decidedElsewhere } : {}),
    ...reviewFields,
    slices: buildSlicesFromOutline(outline),
    timeline: col.timelineView,
    changedFiles: col.changedFiles,
    ...(col.checkedChange ? { checkedChange: col.checkedChange } : {}),
    buildLog: cachedLog?.log ? { deviations: cachedLog.log.deviations } : null,
    ...verifyFields,
    checklist: hasVerification
      ? await readChecklist(ctx, task, { helpers: col.summary.helpers })
      : null,
    quality: await qualityRowsFor(
      ctx,
      task,
      passRoles(flowed.flow),
      col.summary.helpers.map((h) => h.id),
    ),
    flow: showFlow ? flowed.flow : null,
    intake: await intakeOf(ctx, task),
    implementStart,
    ...checkoutBusy,
    docs,
    comments: col.comments,
    answering: await answering(ctx, task, col.comments),
    events: col.events,
    prDescription: col.prDescription,
    verification: mapVerificationRecord(record),
    showMe: filesInfo.showMe,
    evidence: filesInfo.evidence,
    records: filesInfo.records,
    agents: filesInfo.agents,
    ...(filesInfo.support !== null ? { support: filesInfo.support } : {}),
    review: col.review,
    changesRequested: await changesRequested(ctx, task, gateFile),
    ...shippedDetail,
    me: await profileOf(ctx),
    pages,
    stops,
    ...factoryFields,
  })
}

export async function taskDetail(
  ctx: Ctx,
  id: string,
  options: { proofFiles?: boolean; shown?: boolean } = {},
): Promise<Result<TaskDetail>> {
  try {
    return await readTaskDetail(ctx, id, options)
  } catch (error) {
    taskBroken(ctx, id.split("~")[1] ?? id, error)
    return err({ code: "task_unreadable", message: "This task cannot be read." })
  }
}

export async function refreshTaskPages(ctx: Ctx, id: string): Promise<void> {
  const found = await locate(ctx, id)
  if (found.ok) await refreshPages(ctx, found.data.task)
}

export async function postViewing(ctx: Ctx, id: string, body: unknown) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  return isCurrentLayout(found.data.task) ? writeViewing(ctx, found.data.task, body) : ok({})
}

export async function taskCostOf(ctx: Ctx, id: string): Promise<Result<TaskCost>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  return ok(await taskCost(ctx, found.data.task))
}

export async function postNeedSet(ctx: Ctx, id: string, need: string, body: unknown) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const note =
    typeof (body as { note?: unknown })?.note === "string" ? (body as { note: string }).note : ""
  const set = await markSet(ctx, found.data.task, need, note)
  // A session that holds `need wait` may have been told already.
  const waiting =
    set.ok &&
    (await readNeeds(ctx, found.data.task)).some((n) => n.for === set.data.for && untold(n))
  if (set.ok && waiting)
    await wakeTaskSession(ctx, found.data.task, {
      kind: "need-resolved",
      needFor: set.data.for,
      ...(set.data.set?.note ? { note: set.data.set.note } : {}),
    }).catch(() => {})
  return set.ok ? ok({ need: set.data }) : set
}

const WARMED_TASKS = 5

/** As the App starts: what waits for the person is read ahead, and an approval cut off is applied. */
export async function warmTasks(ctx: Ctx): Promise<void> {
  const tasks = await listAllTasks(ctx)
  const approved = tasks.filter(
    (t) => t.stage === "verify" && t.gate?.target === FINAL && t.gate.decision === "approved",
  )
  const waiting = tasks.filter((t) => t.gate?.decision === "pending" && !t.gate.settled)
  for (const task of [...approved, ...waiting.slice(0, WARMED_TASKS)])
    await taskDetail(ctx, task.id)
}
