import { type RefObject, useLayoutEffect, useState } from "react"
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

function countOpenTurnItems(task: TaskSurfaceProps["task"], turn: TurnSnapshot | null) {
  if (!turn) return task.openItems ?? 0
  const openQuestions = turn.questions.filter((q) => !isPlanApprovalQuestion(task, q)).length
  if (openQuestions > 0) return openQuestions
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

export function computeTopBarGateState(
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
  const openPlanItems = humanPlanItems(turn?.items ?? task.items ?? []).filter(
    (item) => item.state === "open",
  )
  const activeQuestions = turn?.questions ?? (task.question ? [task.question] : [])
  const planChoices =
    openPlanItems.length + activeQuestions.filter((q) => !isPlanApprovalQuestion(task, q)).length
  // When only Plan calls are left, the approval's one amber chip says so: no second Your turn chip.
  const callsChip =
    planApproval &&
    openPlanItems.length > 0 &&
    openPlanItems.length === planChoices &&
    openPlanItems.every((item) => item.call !== undefined)
  const personsTurn = openCount > 0 || gate !== null
  const onCurrentStep = activeTask && step === flowStepOf(task.stage)
  const finalWaits = activeTask && factoryFinalPending
  const showGateRow = (onCurrentStep && personsTurn) || finalWaits || stageHold !== null
  // Beside an approval the pill stands only for the Plan's own choices; the approval says the rest.
  const besideApproval = planApproval || stageHold !== null
  const pillHasWork = openCount > 0 && (!besideApproval || planChoices > 0)
  const showTurnPill = pillHasWork && !reviewApproval && !callsChip
  return { step, openCount, planApproval, reviewApproval, stageHold, showGateRow, showTurnPill }
}

function resolveHeaderHost(head: HTMLElement | null) {
  if (head?.hidden) {
    const tools = document.getElementById("top-bar-tools")
    return tools?.querySelector<HTMLElement>(".ir-pinned-status") ?? tools
  }
  return head?.querySelector<HTMLElement>(".q-tools") ?? head ?? null
}

function ensureColumnHosts(column: HTMLElement, track: boolean | undefined) {
  let origin = Array.from(column.children).find((el) => el.hasAttribute("data-origin-host"))
  if (origin === undefined) {
    origin = document.createElement("span")
    origin.setAttribute("data-origin-host", "true")
    column.prepend(origin)
  }
  column.setAttribute("data-origin", "true")
  const title = column.querySelector<HTMLElement>(":scope > .q-title")
  let steps = Array.from(column.children).find((el) => el.hasAttribute("data-steps-host"))
  if (track === false) {
    steps?.remove()
    return { originHost: origin as HTMLElement, stepsHost: null }
  }
  if (!title) return { originHost: origin as HTMLElement, stepsHost: null }
  if (steps === undefined) {
    steps = document.createElement("span")
    steps.setAttribute("data-steps-host", "true")
  }
  if (title.nextElementSibling !== steps) title.after(steps)
  return { originHost: origin as HTMLElement, stepsHost: steps as HTMLElement }
}

export function useTopBarHosts(root: RefObject<HTMLDivElement | null>, track: boolean | undefined) {
  const [header, setHeader] = useState<HTMLElement | null>(null)
  const [decisionHost, setDecisionHost] = useState<HTMLElement | null>(null)
  const [originHost, setOriginHost] = useState<HTMLElement | null>(null)
  const [stepsHost, setStepsHost] = useState<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const head = root.current?.querySelector<HTMLElement>('[data-testid="task-head"]') ?? null
    setHeader(resolveHeaderHost(head))
    const column =
      head && !head.hidden ? head.querySelector<HTMLElement>(".q-title")?.parentElement : null
    if (!column) {
      setOriginHost(null)
      setStepsHost(null)
      return
    }
    const hosts = ensureColumnHosts(column, track)
    setOriginHost(hosts.originHost)
    setStepsHost(hosts.stepsHost)
  })

  useLayoutEffect(() => {
    if (!header) {
      setDecisionHost(null)
      return
    }
    const node = document.createElement("span")
    node.className = "ir-header-decisions"
    header.append(node)
    setDecisionHost(node)
    return () => node.remove()
  }, [header])

  return { header, decisionHost, originHost, stepsHost }
}
