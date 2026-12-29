import { type RefObject, useLayoutEffect } from "react"
import { flowStepOf } from "../../core/flow.ts"
import { flattenItems, type Item } from "../../core/items.ts"
import type { TaskDetail } from "../api.ts"
import { pendingGate, type viewedStep } from "../model.ts"
import type { humanQuestions } from "../turn/ApproveCard.tsx"
import type { TaskSurfaceProps } from "./props.ts"

export type ViewedStep = ReturnType<typeof viewedStep>
type TurnQuestion = ReturnType<typeof humanQuestions>[number]

export function isTaskClosed(task: TaskDetail): boolean {
  return task.archived || task.stage === "shipped" || task.stage === "abandoned"
}

export function hasOpenBlockingItem(items: readonly Item[], step: ViewedStep): boolean {
  return flattenItems(items).some((item) => {
    if (item.children || item.uncounted) return false
    if (item.kind === "question" || item.kind === "done") return false
    const matchesStep = item.step === step || (step === "verify" && item.step === "implement")
    return matchesStep && item.state === "open" && item.blocking
  })
}

export function hasRecentReceipt(
  task: TaskDetail,
  current: boolean,
  closed: boolean,
  questionsCount: number,
): boolean {
  if (!current || closed || questionsCount > 0) return false
  const receipt = task.answeredQuestions?.at(-1)
  if (!receipt?.revision) return false
  return receipt.delivered === false || Date.now() - receipt.at < 20_000
}

function hasPendingCurrentWork(
  task: TaskDetail,
  step: ViewedStep,
  current: boolean,
  open: boolean,
  questionsCount: number,
): boolean {
  if (open || questionsCount > 0) return true
  if (!current) return false
  if (step !== "plan" && pendingGate(task) !== null) return true
  return Boolean(task.live?.needs.some((need) => need.state === "open"))
}

export function stageTurnState(args: {
  task: TaskDetail
  step: ViewedStep
  reviewing: boolean
  autonomous: boolean
  open: boolean
  questionsCount: number
}) {
  const { task, step, reviewing, autonomous, open, questionsCount } = args
  const current = step === flowStepOf(task.stage)
  const closed = isTaskClosed(task)
  const asking = current && !closed && questionsCount > 0
  const recentReceipt = hasRecentReceipt(task, current, closed, questionsCount)
  const humanTurn =
    !reviewing &&
    !autonomous &&
    ((step === "plan" && task.handedBack !== undefined) ||
      (!closed && hasPendingCurrentWork(task, step, current, open, questionsCount)))
  return { asking, recentReceipt, waiting: asking || recentReceipt || humanTurn }
}

function isStaleTurnFocus(args: {
  request: NonNullable<TaskSurfaceProps["turnFocus"]>
  surface: TaskSurfaceProps
  step: ViewedStep
  reading: boolean
  readingRecord: boolean
  pendingCount: number
}): boolean {
  const { request, surface, step, reading, readingRecord, pendingCount } = args
  if (request.task !== surface.task.id || request.view !== surface.view) return true
  if (request.navigation !== window.location.hash) return true
  if (request.step !== step || request.step !== flowStepOf(surface.task.stage)) return true
  if (isTaskClosed(surface.task)) return true
  return reading || readingRecord || pendingCount === 0
}

function findFocusCard(
  region: HTMLElement | null,
  pending: readonly TurnQuestion[],
): HTMLElement | undefined {
  const elements = Array.from(
    region?.querySelectorAll<HTMLElement>(
      '[data-testid="focus-card"], [data-testid="question-batch"]',
    ) ?? [],
  )
  return elements.find((element) =>
    pending.some(
      (question) =>
        element.dataset.itemId === `question:${question.id}` ||
        element.getAttribute("aria-label") === `Question ${question.number}: ${question.question}`,
    ),
  )
}

export function useTurnFocusEffect(args: {
  surface: TaskSurfaceProps | null
  questions: readonly TurnQuestion[]
  step: ViewedStep
  reading: boolean
  readingRecord: boolean
  decision: RefObject<HTMLElement | null>
  handledFocus: RefObject<number | null>
}) {
  const { surface, questions, step, reading, readingRecord, decision, handledFocus } = args
  useLayoutEffect(() => {
    const request = surface?.turnFocus
    if (!surface || !request || handledFocus.current === request.sequence) return
    const complete = () => {
      handledFocus.current = request.sequence
      surface.onTurnFocusHandled?.(request.sequence)
    }
    const pending = questions.filter((question) =>
      request.questions.some(
        (target) => target.id === question.id && target.asked === question.asked,
      ),
    )
    if (
      isStaleTurnFocus({
        request,
        surface,
        step,
        reading,
        readingRecord,
        pendingCount: pending.length,
      })
    ) {
      complete()
      return
    }
    const active = document.activeElement
    const fromTurn = active === request.origin || active === request.focusAtRequest
    if (active && active !== document.body && !fromTurn) {
      complete()
      return
    }
    const card = findFocusCard(decision.current, pending)
    if (!card) return
    complete()
    card.scrollIntoView?.({ block: "start" })
    card.focus({ preventScroll: true })
  }, [surface, questions, step, reading, readingRecord, decision, handledFocus])
}
