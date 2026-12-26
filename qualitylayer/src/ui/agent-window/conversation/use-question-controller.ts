import { useCallback, useEffect, useRef, useState } from "react"
import type { PickerResult } from "../../../core/conversation/codex-picker.ts"
import type { ConversationQuestion } from "../../../core/conversation/types.ts"
import {
  isQuestionLocked,
  type NativeAnswer,
  type NativeAnswerUpload,
  nextChoiceValue,
  type Picks,
  type QuestionComposer,
  useAnswerDelivery,
  useNumberChoices,
} from "./question-helpers.ts"
import { submitQuestionStep } from "./question-submit.ts"

function currentDraftChoice(
  own: string,
  selected: Picks | undefined,
  files: readonly File[],
): Picks | undefined {
  if (own.trim()) return { own: own.trim() }
  // An own answer is in the field; an emptied field is no answer.
  if (Array.isArray(selected)) return selected
  return files.length ? { own: "See attached files." } : undefined
}

function useQuestionPicks(question: ConversationQuestion, composer: QuestionComposer) {
  const [at, setAt] = useState(() => {
    const first = question.questions.findIndex(
      (item) =>
        !question.submitted?.some((entry) => entry.questionId === item.id) &&
        !composer.choices?.[item.id],
    )
    return first < 0 ? question.questions.length - 1 : first
  })
  const [localPicks, setLocalPicks] = useState<Record<string, Picks>>(() =>
    Object.fromEntries((question.submitted ?? []).map((item) => [item.questionId, item.picks])),
  )
  const picks = composer.choices ?? localPicks
  const setPicks = (next: Record<string, Picks>, clearText = false) => {
    setLocalPicks(next)
    if (composer.changeChoices) composer.changeChoices(next, clearText)
    else if (clearText) composer.change("")
  }
  const currentQuestion = useRef<string | undefined>(question.id)
  useEffect(() => {
    currentQuestion.current = question.id
    return () => {
      currentQuestion.current = undefined
    }
  }, [question.id])
  // Words not sent yet stay with their question while the person looks at another one.
  const unsent = useRef<Record<string, string>>({})
  const show = (next: number, held = picks) => {
    const from = question.questions[at]
    const to = question.questions[next]
    if (!to) return
    if (from) unsent.current[from.id] = held === picks ? composer.text : ""
    const given = held[to.id]
    const own = given && !Array.isArray(given) ? given.own : ""
    setAt(next)
    composer.change(unsent.current[to.id] || own)
  }
  return { at, setAt, show, picks, setPicks, currentQuestion }
}

export function useQuestionController(options: {
  question: ConversationQuestion
  answer?: (answer: NativeAnswer, upload?: NativeAnswerUpload) => Promise<PickerResult>
  readOnly: boolean
  onDone?: () => void
  composer: QuestionComposer
}) {
  const { question, answer, readOnly, onDone, composer } = options
  const { at, setAt, show, picks, setPicks, currentQuestion } = useQuestionPicks(question, composer)
  const { status, setStatus, problem, setProblem, busy, deliver } = useAnswerDelivery(answer)
  const q = question.questions[at]
  const expired = question.availability === "expired" || status === "expired"
  const locked = isQuestionLocked({
    readOnly,
    hasAnswer: Boolean(answer),
    answerable: question.answerable,
    busy,
    expired,
    status,
  })
  const selected = q ? picks[q.id] : undefined
  const choose = (label: string) => {
    if (!q || locked) return
    const next = { ...picks, [q.id]: nextChoiceValue(selected, label, q.multiSelect) }
    setPicks(next, true)
    if (question.agent === "claude-code" && !q.multiSelect && at < question.questions.length - 1)
      show(at + 1, next)
  }
  // Claude Code gets every answer at once; Codex takes each one as it is given, so none comes back.
  const canStep = question.agent === "claude-code" && !locked
  const back = canStep && at > 0 ? () => show(at - 1) : undefined
  // Words changed since are sent first: Send moves on with them.
  const sentWords = selected && !Array.isArray(selected) ? selected.own : ""
  const forward =
    canStep && selected && composer.text.trim() === sentWords && at < question.questions.length - 1
      ? () => show(at + 1)
      : undefined
  useNumberChoices(q, locked, choose)
  const files = composer.files ?? []
  const current = currentDraftChoice(composer.text, selected, files)
  const ready = Boolean(!locked && current && (!Array.isArray(current) || current.length > 0))
  const completed = useRef<string | undefined>(undefined)
  const complete = useCallback(() => {
    if (completed.current === question.id) return
    completed.current = question.id
    onDone?.()
  }, [question.id, onDone])
  useEffect(() => {
    composer.ready(ready)
  }, [ready, composer.ready])
  useEffect(() => {
    composer.busy?.(busy)
    return () => composer.busy?.(false)
  }, [busy, composer.busy])
  useEffect(() => {
    if (status === "submitted" && expired) complete()
  }, [status, expired, complete])
  composer.submit.current = () => {
    void submitQuestionStep({
      question,
      at,
      setAt,
      show,
      picks,
      setPicks,
      currentQuestion,
      composer,
      files,
      locked,
      ready,
      current,
      deliver,
      setStatus,
      setProblem,
      complete,
    })
  }
  return {
    at,
    q,
    picks,
    selected,
    locked,
    expired,
    status,
    problem,
    setProblem,
    busy,
    choose,
    back,
    forward,
    complete,
  }
}
