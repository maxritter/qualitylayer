import type { FlowStepId } from "../core/flow.ts"
import { shellStatus } from "../core/interaction-shell/status.ts"
import { STANDARD_FACTORY_ID, type StageSurface } from "../factory-contracts.ts"
import type { TurnSnapshot } from "../interaction/contracts.ts"
import type { TaskDetail } from "./api.ts"
import {
  decidedGate,
  fileOf,
  gateDocs,
  isEarlier,
  pendingGate,
  personVerify,
  positionOf,
  stepIndex,
  stepLabel,
  verifyModeOf,
} from "./model-core.ts"
import { buildFactoryStageTabs, factoryStageDoc } from "./model-tabs-factory.ts"
import {
  additionsOf,
  makeStageTab,
  questionWaitingFor,
  tabsOfAgent,
  verifyNote,
  verifyState,
} from "./model-tabs-helpers.ts"
import { notesWorking } from "./model-views.ts"
import { prWaits } from "./shell/lines.ts"

export { additionsOf, factoryStageDoc }

export type TabTone = "done" | "you" | "live" | "bad" | "todo"
export type StageTab = {
  key: string
  step: FlowStepId
  label: string
  state: string
  tone: TabTone
  enabled: boolean
  title: string
  added: number
  sentence?: string
  note?: string
  /** A review task's one tab wears the review's icon instead of a step's ring. */
  review?: true
  /** v16 factory stage identity and runtime markers (absent on v15 tasks). */
  stageId?: string
  surface?: StageSurface
  attemptId?: string
  round?: number
  executing?: boolean
  /** The person approves on this step. */
  hasHumanGate?: boolean
  skipped?: boolean
}

function planTabPresentation(opts: {
  waiting: boolean
  humanWaiting: boolean
  decided: ReturnType<typeof decidedGate>
  reviewing: boolean
  writing: boolean
  handedBack: boolean
  exists: boolean
  reachedPlan: boolean
}): { tone: TabTone; state: string } {
  if (opts.waiting) {
    return {
      tone: opts.humanWaiting || opts.decided === null ? "you" : "done",
      state: opts.humanWaiting ? "your answer" : "your review",
    }
  }
  if ((opts.writing || opts.reviewing) && !opts.handedBack) {
    return { tone: "live", state: opts.reviewing ? "reviewing" : "writing" }
  }
  return {
    tone: opts.exists && (opts.reachedPlan || opts.handedBack) ? "done" : "todo",
    state: "",
  }
}

function buildPlanTab(
  task: TaskDetail,
  at: number,
  pending: string | null,
  decided: ReturnType<typeof decidedGate>,
  turn?: TurnSnapshot | null,
): StageTab {
  const name = fileOf(task, "plan")
  const exists = task.docs.find((d) => d.name === name)?.exists === true
  const humanWaiting = questionWaitingFor(task, "plan", turn)
  const waiting =
    humanWaiting || (pending !== null && !task.gate?.locked && gateDocs(task).includes(name))
  const reviewing =
    Boolean(task.gate?.locked) &&
    task.helpers.some((helper) => helper.id === "review-plan" && helper.state === "running")
  const writing =
    !waiting && pending === null && task.stage === "plan" && task.handedBack === undefined
  const { tone, state } = planTabPresentation({
    waiting,
    humanWaiting,
    decided,
    reviewing,
    writing,
    handedBack: task.handedBack !== undefined,
    exists,
    reachedPlan: at >= stepIndex("plan"),
  })
  return makeStageTab({
    step: "plan",
    key: name,
    label: stepLabel("plan"),
    state,
    tone,
    enabled: exists,
    title: `Open docs/plans/${task.slug}/${name}`,
    added: additionsOf(task)?.docs.find((d) => d.name === name)?.count ?? 0,
  })
}

function verifyTabTone(
  task: TaskDetail,
  at: number,
  pending: string | null,
  mode: ReturnType<typeof verifyModeOf>,
  changesWorking: boolean,
): TabTone {
  if (pending === "final" || mode === "asked" || mode === "yours") return "you"
  if (changesWorking || mode === "checking" || mode === "fixing" || mode === "rechecking")
    return "live"
  if (task.stage === "shipped") return prWaits(task) ? "you" : "done"
  return at > stepIndex("verify") ? "done" : "todo"
}

function buildVerifyTab(task: TaskDetail, at: number, pending: string | null): StageTab {
  const mode = verifyModeOf(task)
  const changesWorking = personVerify(task) && pending === null && notesWorking(task)
  const tone = verifyTabTone(task, at, pending, mode, changesWorking)
  const state =
    pending === "final"
      ? "your review"
      : mode === "asked"
        ? "needs you"
        : changesWorking
          ? "changes"
          : verifyState(task)
  return {
    ...makeStageTab({
      step: "verify",
      key: "verify",
      label: "Verify",
      state,
      tone,
      enabled: at >= stepIndex("verify") || task.verification.length > 0,
      title: "What the agents checked, the evidence, the code and your approval",
    }),
    ...verifyNote(task),
  }
}

/**
 * A review-only task has one step and nothing to approve: its agent checks a change that exists, then the
 * page turns to the person with what it found.
 */
function reviewOnlyTab(task: TaskDetail): StageTab {
  const saved = task.reviewOnly?.record != null
  return {
    ...makeStageTab({
      step: "verify",
      key: "verify",
      label: "Review",
      state: saved || task.stage !== "chat" ? "" : "reviewing",
      tone: saved ? "you" : task.stage === "chat" ? "live" : "done",
      enabled: true,
      title: "The checks, the points and what the review found",
    }),
    review: true,
  }
}

function buildImplementTab(task: TaskDetail, at: number, now: number): StageTab {
  const building = task.stage === "implement"
  const starting = task.action === "implement"
  const session = shellStatus(task, now).state
  const running = building && !["stopped", "waits-for-you", "step-done"].includes(session)
  const waits = building && session === "waits-for-you"
  const reached = at > stepIndex("implement") ? "done" : waits ? "you" : "todo"
  const progress =
    building && task.progress !== null ? `${task.progress.checked}/${task.progress.total}` : ""
  return makeStageTab({
    step: "implement",
    key: "checkpoint",
    label: "Implement",
    ...(starting
      ? { state: "start the build", tone: "you" }
      : { state: progress, tone: running ? "live" : reached }),
    enabled: at >= stepIndex("implement") || starting,
    title: "The steps, the tasks and the checks",
  })
}

/** The stages of a task's own factory; Standard keeps the three steps until it names a fourth stage. */
function ownFactoryTabs(task: TaskDetail): StageTab[] {
  const run = task.factoryRun
  if (!run) return []
  const own =
    run.factoryId !== STANDARD_FACTORY_ID || run.pinnedSpec.blueprint.stageOrder.length >= 4
  return own ? buildFactoryStageTabs(task, run) : []
}

function standardTabs(task: TaskDetail, now: number, turn?: TurnSnapshot | null): StageTab[] {
  const at = positionOf(task)
  const pending = pendingGate(task)
  return [
    { ...buildPlanTab(task, at, pending, decidedGate(task), turn), hasHumanGate: true },
    buildImplementTab(task, at, now),
    { ...buildVerifyTab(task, at, pending), hasHumanGate: true },
  ]
}

export function stageTabs(
  task: TaskDetail,
  now = Date.now(),
  turn?: TurnSnapshot | null,
): StageTab[] {
  if (isEarlier(task)) return []
  if (task.type === "review") return [reviewOnlyTab(task)]
  const own = ownFactoryTabs(task)
  const tabs = own.length > 0 ? own : standardTabs(task, now, turn)
  return tabsOfAgent(task, tabs, now)
}
