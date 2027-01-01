import { readCheckProgress } from "../core/check-progress.ts"
import { readConfig } from "../core/config.ts"
import { type TaskCost, taskCost } from "../core/cost/index.ts"
import { folderDoc } from "../core/docs/names.ts"
import { stepNames } from "../core/factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "../core/factory-runtime/stage-text.ts"
import {
  ensureFinalReview,
  FINAL,
  type GateFile,
  pendingDecision,
  settle,
} from "../core/gate/gate.ts"
import { gateKey } from "../core/gate/gate-types.ts"
import { builtPlace, outsideLead, plannedPlace } from "../core/handoff/outside.ts"
import { readStart } from "../core/handoff/start.ts"
import { saidLines } from "../core/live/said.ts"
import { markSet, readNeeds, untold } from "../core/need/need.ts"
import { refreshPlan } from "../core/pages/plan-sections.ts"
import { verifyLanes } from "../core/pages/verify-lanes.ts"
import { profileOf } from "../core/profile/name.ts"
import { requiredViewIfTaken } from "../core/required-lines.ts"
import { changesRequested } from "../core/review/notes.ts"
import { readPlanningStart } from "../core/run/planning-start.ts"
import { taskDesignView } from "../core/share/task-design.ts"
import { stopViews } from "../core/stop/views.ts"
import { isArchived } from "../core/task/archive.ts"
import { claimedByOthers } from "../core/task/binding.ts"
import { isPlaceQuestion } from "../core/task/place-question.ts"
import {
  answeredQuestions,
  openQuestion,
  projectedQuestion,
  readHeartbeat,
} from "../core/task/question.ts"
import { isCurrentLayout, isTerminal, loadTask, type Task } from "../core/task/store.ts"
import { taskFlow } from "../core/task-flow.ts"
import { readVerifyActivity } from "../core/verify-activity.ts"
import { writeViewing } from "../core/viewing.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { readFactoryFields } from "./api-detail-components.ts"
import {
  answering,
  buildImplementStart,
  collectTaskFilesAndEvidence,
  isInPersonReview,
  readChatTaskDetail,
  readDetailCollections,
  readReviewSection,
  readShippedDetail,
} from "./api-detail-helpers.ts"
import { locate, taskBroken } from "./api-projects.ts"
import { openChosenPullRequest } from "./api-ship-open.ts"
import { listAllTasks } from "./api-summary.ts"
import { currentTaskGate, startCheckoutBusy, startChoice, taskDocs } from "./api-summary-helpers.ts"
import type { TaskDetail } from "./api-types.ts"
import { cachedPullRequest } from "./pull-request-poll.ts"
import { stepPages } from "./step-pages.ts"
import { wakeTaskSession } from "./task-wake.ts"

/** The page somebody shared that the task builds from, for a task that has one. */
async function sharedDesignOf(ctx: Ctx, task: Task): Promise<Pick<TaskDetail, "sharedDesign">> {
  const sharedDesign = await taskDesignView(ctx, task)
  return sharedDesign ? { sharedDesign } : {}
}

async function readVerifyFields(input: { ctx: Ctx; task: Task; hasVerification: boolean }) {
  if (!input.hasVerification) return {}
  return {
    verifyLanes: await verifyLanes(input.ctx, input.task),
    verifyActivity: await readVerifyActivity(input.ctx, input.task),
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
    planningStart: await readPlanningStart(ctx, task),
    planHandover: (await readConfig(ctx)).planHandover,
    ...(outside === null ? {} : { outside }),
    ...startChoice(start),
    ...(plannedIn === null ? {} : { planned: plannedIn }),
    ...(builtIn === null ? {} : { built: builtIn }),
    viewingEligible: (await claimedByOthers(ctx, task.repoId, null)).has(task.slug),
    checkProgress: await readCheckProgress(ctx, task),
    ...(required === null ? {} : { required }),
    question,
    // Where to answer is QualityLayer's own question: it decided nothing about the change.
    answeredQuestions: (await answeredQuestions(ctx, task)).filter(
      (each) => !isPlaceQuestion(each),
    ),
    questionWait: await readHeartbeat(ctx, task),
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
  options: { proofFiles?: boolean },
): Promise<Result<TaskDetail>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { project } = found.data
  if (found.data.task.type === "chat" || found.data.task.type === "review")
    return ok(await readChatTaskDetail(ctx, project, found.data.task))
  const task = await withApprovalApplied(ctx, found.data.task)
  const [docs, flowed] = await Promise.all([taskDocs(ctx, task), taskFlow(ctx, task)])
  const [filesInfo, shippedPr, reviewing] = await Promise.all([
    collectTaskFilesAndEvidence(ctx, task, docs),
    task.stage === "shipped" ? cachedPullRequest(ctx, task) : Promise.resolve(null),
    isInPersonReview(ctx, task),
  ])
  const gateFile = reviewing ? await ensureFinalReview(ctx, task) : await currentTaskGate(ctx, task)
  const hasVerification = ["verify", "shipped"].includes(task.stage)
  const [col, shippedDetail, checkoutBusy, pages] = await Promise.all([
    readDetailCollections({
      ctx,
      project,
      task,
      gateFile,
      proofFiles: options.proofFiles,
    }),
    readShippedDetail(ctx, task, shippedPr),
    startCheckoutBusy(ctx, task),
    stepPages(ctx, task),
  ])
  const placeFields = await readTaskPlacesAndState(ctx, task, col.summary.action, gateFile)
  const [verifyFields, reviewFields] = await Promise.all([
    readVerifyFields({
      ctx,
      task,
      hasVerification,
    }),
    readReviewSection({
      ctx,
      task,
      reviewing,
      gateFile,
      changedFiles: col.changedFiles,
    }),
  ])
  const since = Number(col.events.findLast((event) => event.to === task.stage)?.ts ?? 0)
  const showFlow = task.stage === "implement" || col.summary.gate?.target === folderDoc("plan")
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
    ...reviewFields,
    changedFiles: col.changedFiles,
    ...verifyFields,
    flow: showFlow ? flowed : null,
    implementStart: buildImplementStart(task),
    ...checkoutBusy,
    docs,
    comments: col.comments,
    answering: await answering(ctx, task, col.comments),
    events: col.events,
    ...(task.type !== "chat" && !isTerminal(task.stage) && !reviewing
      ? { taskProgress: { lines: await saidLines(ctx, task, Math.max(since, task.created)) } }
      : {}),
    prDescription: col.prDescription,
    prTitle: col.prTitle,
    showMe: filesInfo.showMe,
    evidence: filesInfo.evidence,
    records: filesInfo.records,
    agents: filesInfo.agents,
    ...(filesInfo.support !== null ? { support: filesInfo.support } : {}),
    pr: col.pr,
    changesRequested: await changesRequested(ctx, task),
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
  options: { proofFiles?: boolean } = {},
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
  if (found.ok) await refreshPlan(ctx, found.data.task)
}

export async function postViewing(ctx: Ctx, id: string, body: unknown) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  return isCurrentLayout(found.data.task) ? writeViewing(ctx, found.data.task, body) : ok({})
}

export async function taskCostOf(ctx: Ctx, id: string): Promise<Result<TaskCost>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const [cost, run] = await Promise.all([taskCost(ctx, task), pinnedRunOf(ctx, task)])
  const names = run === null ? {} : stepNames(run)
  const steps = cost.steps.map((each) => {
    const label = names[each.step]
    return label === undefined ? each : { ...each, label }
  })
  return ok({ ...cost, steps })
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
