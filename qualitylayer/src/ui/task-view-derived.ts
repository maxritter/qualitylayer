import { FLOW_STEPS, flowStepOf } from "../core/flow.ts"
import { type ItemAnswer, mainAction } from "../core/items.ts"
import type { TurnSnapshot } from "../interaction/contracts.ts"
import type { Api, TaskDetail } from "./api.ts"
import {
  additionsOf,
  agentInfo,
  commentTarget,
  defaultDoc,
  fileOf,
  gateDocs,
  inReview,
  pendingGate,
  reviewGate,
  settledLineFor,
  stageTabs,
  stepLineFor,
  stepPhase,
  stepView,
  taskTag,
  viewedStep,
} from "./model.ts"
import type { StepDocument } from "./step-page/document.ts"
import { stepBefore } from "./steps/StepQuiet.tsx"

type DocContent = Awaited<ReturnType<Api["doc"]>>

function deriveFormatState(task: TaskDetail, view: string, contentData: DocContent | null) {
  const checks = contentData?.validation?.errors ?? []
  const errors = checks.filter((e) => e.severity === "error")
  const warnings = checks.filter((e) => e.severity === "warning")
  const writing = viewedStep(view) === "plan" && task.stage === "plan" && pendingGate(task) === null
  const documentRole = task.files.find((file) => file.name === view)?.role
  const documentStep = documentRole ?? viewedStep(view)
  const earlierStage =
    documentStep !== null &&
    documentStep !== undefined &&
    FLOW_STEPS.findIndex((s) => s.id === documentStep) <
      FLOW_STEPS.findIndex((s) => s.id === flowStepOf(task.stage))
  const historicalFormat =
    task.archived || task.stage === "shipped" || task.stage === "abandoned" || earlierStage
  return { errors, warnings, writing, historicalFormat }
}

function deriveTaskNeeds(
  task: TaskDetail,
  view: string,
  stepDoc: StepDocument | null,
  statusNow: number,
) {
  const needs = task.live?.needs ?? []
  const openNeedsHere = needs.filter((n) => n.state !== "resolved")
  const foundNeeds = needs.filter(
    (n) => n.state === "resolved" && n.resolved !== null && statusNow - n.resolved < 2 * 3_600_000,
  )
  const showNeeds =
    stepDoc === null &&
    (view === "checkpoint" || view === "verify") &&
    (openNeedsHere.length > 0 || foundNeeds.length > 0)
  const stillOpen = needs.filter((n) => n.state === "open")
  const needTab =
    stillOpen.length > 0 && (task.stage === "implement" || task.stage === "verify")
      ? {
          step: task.stage,
          count: stillOpen.length,
          blocking: stillOpen.some((n) => n.waiting !== null),
        }
      : null
  return { openNeedsHere, foundNeeds, showNeeds, needTab }
}

function canShowStepItems(opts: {
  task: TaskDetail
  view: string
  readsFile: boolean
  oldPage: boolean
  elsewhere: unknown
  reviewNotes: boolean
  implementPage: boolean
  verifyPage: boolean
  hasItemsOrGate: boolean
}): boolean {
  const {
    task,
    view,
    readsFile,
    oldPage,
    elsewhere,
    reviewNotes,
    implementPage,
    verifyPage,
    hasItemsOrGate,
  } = opts
  if (readsFile || !oldPage || stepPhase(task, view) === "future") return false
  if (elsewhere !== undefined || reviewNotes) return false
  if (implementPage || verifyPage) return false
  return hasItemsOrGate
}

function deriveItemsAndGates(opts: {
  task: TaskDetail
  view: string
  stepDoc: StepDocument | null
  readsFile: boolean
  turnLayoutReady: boolean
}) {
  const { task, view, stepDoc, readsFile, turnLayoutReady } = opts
  const viewed = viewedStep(view)
  const viewedAgents = viewed === "implement" || (viewed === "verify" && !inReview(task))
  const stepItems = (task.items ?? []).filter(
    (item) => item.step === viewed && !(item.kind === "finding" && item.state === "settled"),
  )
  const gateHere = pendingGate(task) !== null && gateDocs(task).includes(view)
  const headerPlanApproval =
    viewed === "plan" && task.stage === "plan" && gateHere && !task.archived
  const elsewhere =
    task.decidedElsewhere !== undefined &&
    viewed === (reviewGate(task)?.target === "final" ? "verify" : "plan")
      ? task.decidedElsewhere
      : undefined
  const oldPage = stepDoc === null
  const planPage =
    oldPage && view === fileOf(task, "plan") && task.items !== undefined && stepItems.length > 0
  const implementPage = oldPage && view === "checkpoint" && task.timeline !== null
  const verifyPage = oldPage && view === "verify" && task.timeline !== null
  const reviewNotes =
    viewed === "verify" &&
    (task.stage === "shipped" ||
      (task.changesRequested?.notes.some((n) => n.state !== "checked") ?? false))
  const showItems = canShowStepItems({
    task,
    view,
    readsFile,
    oldPage,
    elsewhere,
    reviewNotes,
    implementPage,
    verifyPage,
    hasItemsOrGate: stepItems.length > 0 || gateHere,
  })
  const hasOpenItems = stepItems.some((item) => item.state !== "settled")
  const revisionRound = (reviewGate(task)?.round ?? 1) >= 2 && gateHere
  const settlingGate = reviewGate(task)
  const settledDecision =
    settlingGate?.target === (viewed === "verify" ? "final" : fileOf(task, "plan")) &&
    settlingGate.decision === "changes"
      ? "changes"
      : "approved"
  const settledLine =
    viewed === "plan" || viewed === "verify"
      ? settledLineFor(stepItems, revisionRound, settledDecision)
      : undefined
  const showStepActions =
    !turnLayoutReady && !headerPlanApproval && (!readsFile || gateHere) && stepDoc === null
  return {
    viewed,
    viewedAgents,
    stepItems,
    gateHere,
    headerPlanApproval,
    elsewhere,
    planPage,
    showItems,
    hasOpenItems,
    revisionRound,
    settledLine,
    showStepActions,
  }
}

type TaskComment = TaskDetail["comments"][number]

/** The comment already went to the agent, or needs nothing more from it. */
const commentSettled = (c: TaskComment): boolean =>
  c.delivered === true || c.answer !== undefined || c.resolved !== undefined

/** A mark of a kind that carries no words yet. */
const emptyMark = (c: TaskComment): boolean => c.kind !== undefined && c.remark.trim() === ""

export function deriveTaskViewState(opts: {
  task: TaskDetail
  view: string
  isDoc: boolean
  stepDoc: StepDocument | null
  readsFile: boolean
  turnLayoutReady: boolean
  contentData: DocContent | null
  answers: Record<string, ItemAnswer>
  tabTurn: TurnSnapshot | null
  statusNow: number
}) {
  const {
    task,
    view,
    isDoc,
    stepDoc,
    readsFile,
    turnLayoutReady,
    contentData,
    answers,
    tabTurn,
    statusNow,
  } = opts
  const target = commentTarget(view, task)
  const reviewed = gateDocs(task).length > 0 ? gateDocs(task) : target !== null ? [target] : []
  const gateDraftCount = task.comments.filter(
    (c) => reviewed.includes(c.doc) && !commentSettled(c) && !emptyMark(c),
  ).length
  const askingChanges = mainAction(
    (task.items ?? []).filter((item) => item.step === viewedStep(view)),
    answers,
  ).changes
  const step = stepLineFor(task, view, gateDraftCount, Date.now(), askingChanges)
  const tabs = stageTabs(task, Date.now(), tabTurn)
  const documentRead = isDoc && contentData !== null
  const unopened = documentRead
    ? undefined
    : tabs.find((tab) => tab.step === viewedStep(view) && !tab.enabled)
  const writingStep = viewedStep(view)
  const writingBefore = writingStep === null ? null : stepBefore(writingStep)
  const writingQuiet =
    unopened !== undefined && unopened.tone === "live" && writingStep !== null
      ? {
          step: writingStep,
          back:
            writingBefore === null
              ? null
              : { label: writingBefore.label, to: stepView(task, writingBefore.id) },
        }
      : null
  const additions = additionsOf(task)
  const format = deriveFormatState(task, view, contentData)
  const needs = deriveTaskNeeds(task, view, stepDoc, statusNow)
  const items = deriveItemsAndGates({ task, view, stepDoc, readsFile, turnLayoutReady })
  const tag = taskTag(task)
  const agent = agentInfo(task.session?.agent)
  const closed = task.stage === "shipped" || task.stage === "abandoned"
  const backTab =
    tabs.find((t) => t.step === viewedStep(view)) ?? tabs.find((t) => t.key === defaultDoc(task))
  return {
    step,
    tabs,
    unopened,
    writingStep,
    writingBefore,
    writingQuiet,
    additions,
    tag,
    agent,
    closed,
    backTab,
    ...format,
    ...needs,
    ...items,
  }
}

export type DerivedTaskViewState = ReturnType<typeof deriveTaskViewState>
