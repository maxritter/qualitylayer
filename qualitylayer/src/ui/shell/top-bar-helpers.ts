// What a task's bars decide from its record: how much waits for the person on the step in view, and which
// decision stands there.

import { type StageGateHold, stageGateHold } from "../../core/factory-runtime/stage-hold.ts"
import { flowStepOf } from "../../core/flow.ts"
import { flattenItems } from "../../core/items.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { TurnSnapshot } from "../../interaction/contracts.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { autonomous, pendingGate, personVerify, viewedStep } from "../model.ts"
import { humanPlanItems, isPlanApprovalQuestion } from "../turn/ApproveCard.tsx"
import { foldingTurn } from "../turn/projection.ts"
import { finalApproved } from "./lines.ts"

function isTaskInactiveForAttention(task: TaskSurfaceProps["task"], view: string) {
  if (task.archived || task.stage === "shipped" || task.stage === "abandoned") return true
  // The final approval is saved: nothing of the task's steps is the person's turn any more.
  if (finalApproved(task)) return true
  return viewedStep(view) === "verify" && personVerify(task)
}

/** The questions still open on this screen: an answer counts from its click on. */
function openQuestions(task: TaskSurfaceProps["task"], turn: TurnSnapshot | null): number {
  const asked = turn?.questions ?? (task.question ? [task.question] : [])
  return asked.filter((question) => !isPlanApprovalQuestion(task, question)).length
}

function countOpenTurnItems(task: TaskSurfaceProps["task"], turn: TurnSnapshot | null) {
  if (!turn) return task.openItems ?? 0
  const questions = openQuestions(task, turn)
  if (questions > 0) return questions
  if (foldingTurn(turn)) return 0
  return flattenItems(turn.items).filter(
    (item) =>
      !item.children && !item.uncounted && item.kind !== "question" && item.state === "open",
  ).length
}

export function attentionCount(
  task: TaskSurfaceProps["task"],
  view: string,
  turn: TurnSnapshot | null,
): number {
  if (isTaskInactiveForAttention(task, view)) return 0
  if (autonomous(task)) {
    return task.action === "implement" && viewedStep(view) === flowStepOf(task.stage) ? 1 : 0
  }
  const items = countOpenTurnItems(task, turn)
  const needs =
    viewedStep(view) === flowStepOf(task.stage)
      ? (task.live?.needs.filter((need) => need.state === "open").length ?? 0)
      : 0
  const hasActiveGate = pendingGate(task) !== null && !(task.stage === "plan" && task.gate?.locked)
  return Math.max(items + needs, hasActiveGate ? 1 : 0)
}

/** The Plan's open choices and questions; the calls among them stand at the approval, as one chip. */
function choicesOf(task: TaskSurfaceProps["task"], turn: TurnSnapshot | null): number {
  const items = humanPlanItems(turn?.items ?? task.items ?? [])
  return (
    items.filter(({ state, call }) => state === "open" && call === undefined).length +
    openQuestions(task, turn)
  )
}

export function gateStateOf(
  task: TaskSurfaceProps["task"],
  view: string,
  turn: TurnSnapshot | null,
  viewedStageId?: string,
) {
  const step = viewedStep(view)
  const openCount = attentionCount(task, view, turn)
  const gate = pendingGate(task)
  const activeTask = !task.archived && task.stage !== "shipped" && task.stage !== "abandoned"
  const planApproval = step === "plan" && task.stage === "plan" && gate !== null && !task.archived
  // Standard declares its gate when Verify starts. Only the final document gate opens review.
  const run = task.factoryRun
  const factoryFinalPending =
    run?.status === "waiting-human" &&
    run.factoryId !== STANDARD_FACTORY_ID &&
    run.attempts.some(
      (attempt) =>
        attempt.attemptId === run.executingAttemptId &&
        attempt.surface === "verify" &&
        attempt.gates.some((g) => g.kind === "approve" && g.state === "pending"),
    )
  const reviewApproval =
    step === "verify" &&
    !task.archived &&
    ((personVerify(task) && gate === "final") || factoryFinalPending)
  // A factory's own stage is decided in the same place, while its page is the one shown.
  const hold = activeTask ? stageGateHold(run) : null
  const stageHold: StageGateHold | null =
    hold !== null && (viewedStageId ?? run?.executingStageId) === hold.stage.id ? hold : null
  const personsTurn = openCount > 0 || gate !== null
  const onCurrentStep = activeTask && step === flowStepOf(task.stage)
  /** What waits on this page beside its decision, which says the rest itself. */
  const beside = planApproval || stageHold !== null ? choicesOf(task, turn) : openCount
  const left = onCurrentStep && personsTurn && !reviewApproval ? beside : 0
  return { step, left, planApproval, reviewApproval, stageHold }
}
