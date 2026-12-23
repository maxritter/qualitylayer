import { useEffect, useRef, useState } from "react"
import { standardSurface } from "../core/factory-runtime/stage-hold.ts"
import { flowStepOf } from "../core/flow.ts"
import type { TaskDetail } from "./api.ts"
import { setDocumentFullSize, setDocumentRecord, setDocumentReturn } from "./docs/mode.ts"
import type { TurnFocusRequest } from "./interaction/props.ts"
import { statusOf } from "./live-status.ts"
import { defaultDoc, stepView } from "./model.ts"
import { jumpId, jumpTo as jumpToPart } from "./step-page/jump.ts"
import { humanQuestions } from "./turn/ApproveCard.tsx"
import { useTurnSnapshot } from "./turn/projection.ts"

/**
 * The header pins to one line once the page is scrolled down, and opens again on the way up. A
 * page too short to scroll far never pins; the moment after a change is not a scroll of its own.
 */
export function usePinnedHeader(scroller: HTMLElement | null): boolean {
  const [pinned, setPinned] = useState(false)
  useEffect(() => {
    if (scroller === null) return
    let last = scroller.scrollTop
    let settled = 0
    let was = false
    const onScroll = () => {
      const top = scroller.scrollTop
      const room = scroller.scrollHeight - scroller.clientHeight
      const now = performance.now()
      const moved = top - last
      last = top
      // The header's own change moves the page a little: not a scroll of the person's.
      if (now < settled && top >= 24 && room >= 160) return
      let next = was
      if (top < 24 || room < 160) next = false
      else if (moved > 4) next = true
      else if (moved < -4) next = false
      if (next === was) return
      was = next
      settled = now + 250
      setPinned(next)
    }
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [scroller])
  return pinned
}

/** The factory's own stage the task stands on now; null on the Plan, the build and Verify. */
function ownStageAt({ factoryRun: run }: TaskDetail): string | null {
  const stage = run?.executingStageId
    ? run.pinnedSpec.blueprint.stages[run.executingStageId]
    : undefined
  return stage === undefined || standardSurface(stage) ? null : stage.id
}

function hasMatchingFocusQuestion(
  turnFocus: TurnFocusRequest,
  focusQuestions: ReturnType<typeof humanQuestions>,
): boolean {
  return turnFocus.questions.some((target) =>
    focusQuestions.some((question) => question.id === target.id && question.asked === target.asked),
  )
}

function isTaskInactiveForFocus(task: TaskDetail, fullDocument: boolean): boolean {
  if (task.archived || fullDocument) return true
  return task.stage === "shipped" || task.stage === "abandoned"
}

function shouldClearTurnFocus(opts: {
  turnFocus: TurnFocusRequest
  task: TaskDetail
  view: string
  fullDocument: boolean
  focusNavigation: string
  arrivedSequence: number | null
  focusQuestions: ReturnType<typeof humanQuestions>
}): boolean {
  const { turnFocus, task, view, fullDocument, focusNavigation, arrivedSequence, focusQuestions } =
    opts
  if (turnFocus.task !== task.id || turnFocus.navigation !== focusNavigation) return true
  if (
    turnFocus.view !== view &&
    (turnFocus.fromView !== view || arrivedSequence === turnFocus.sequence)
  )
    return true
  if (turnFocus.step !== flowStepOf(task.stage) || isTaskInactiveForFocus(task, fullDocument))
    return true
  return !hasMatchingFocusQuestion(turnFocus, focusQuestions)
}

export function isTurnFocusActive(opts: {
  turnFocus: TurnFocusRequest | null
  taskId: string
  view: string
  focusNavigation: string
  focusQuestions: ReturnType<typeof humanQuestions>
}): boolean {
  const { turnFocus, taskId, view, focusNavigation, focusQuestions } = opts
  if (turnFocus === null) return false
  if (turnFocus.task !== taskId || turnFocus.view !== view) return false
  if (turnFocus.navigation !== focusNavigation) return false
  return hasMatchingFocusQuestion(turnFocus, focusQuestions)
}

export function useTaskTurnFocus(opts: {
  task: TaskDetail
  visibleTask: TaskDetail
  view: string
  fullDocument: boolean
  open: (next: string, replace?: boolean) => void
}) {
  const { task, visibleTask, view, fullDocument, open } = opts
  const [turnFocus, setTurnFocus] = useState<TurnFocusRequest | null>(null)
  const focusSequence = useRef(0)
  const arrivedFocus = useRef<number | null>(null)
  const currentTurn = useTurnSnapshot(task.id)
  const focusQuestions = humanQuestions(visibleTask, currentTurn?.questions)
  const focusNavigation = window.location.hash
  useEffect(() => {
    if (turnFocus?.view === view) arrivedFocus.current = turnFocus.sequence
    if (
      turnFocus !== null &&
      shouldClearTurnFocus({
        turnFocus,
        task,
        view,
        fullDocument,
        focusNavigation,
        arrivedSequence: arrivedFocus.current,
        focusQuestions,
      })
    )
      setTurnFocus(null)
  }, [turnFocus, task, view, fullDocument, focusNavigation, focusQuestions])
  const revealQuestion = (origin?: HTMLElement, replace = false) => {
    const current = flowStepOf(task.stage)
    if (!focusQuestions.length || !current) return false
    // A factory's own stage asks on its own page; its route stands on the task's default document.
    const own = ownStageAt(task)
    const destination = own === null ? stepView(task, current) : defaultDoc(task)
    const focusAtRequest = document.activeElement
    open(own === null ? destination : `stage:${own}`, replace)
    setTurnFocus({
      task: task.id,
      view: destination,
      fromView: view,
      navigation: window.location.hash,
      step: current,
      questions: focusQuestions.map(({ id, asked }) => ({ id, asked })),
      sequence: ++focusSequence.current,
      focusAtRequest,
      ...(origin ? { origin } : {}),
    })
    return true
  }
  return { turnFocus, setTurnFocus, focusQuestions, focusNavigation, revealQuestion }
}

export function goToTaskStatus(opts: {
  task: TaskDetail
  visibleTask: TaskDetail
  view: string
  scroller: HTMLDivElement | null
  open: (next: string) => void
  revealQuestion: (origin?: HTMLElement) => boolean
}) {
  const { task, visibleTask, view, scroller, open, revealQuestion } = opts
  setDocumentFullSize(false)
  setDocumentRecord(null)
  setDocumentReturn(null)
  const target = statusOf(visibleTask, Date.now()).target
  const scrollTo = (selector: string) =>
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() =>
        document.querySelector(selector)?.scrollIntoView({ block: "start", behavior: "smooth" }),
      ),
    )
  if (target?.kind === "question") {
    if (!revealQuestion()) open(defaultDoc(task))
    return
  }
  if (target?.kind === "item") {
    open(target.view)
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => jumpToPart(jumpId(target.id))),
    )
    return
  }
  if (target?.kind === "need") {
    if (view !== "checkpoint" && view !== "verify") open("checkpoint")
    scrollTo(`#need-${target.for}`)
    return
  }
  open(target?.kind === "view" ? target.view : defaultDoc(task))
  scroller?.scrollTo({ top: 0, behavior: "smooth" })
}
