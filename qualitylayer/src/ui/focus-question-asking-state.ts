import { useEffect, useRef, useState } from "react"
import type { AnsweredQuestion, MoreRequest } from "../core/task/question.ts"
import type { TaskDetail } from "./api.ts"
import { useAskedThere } from "./asked-there.ts"
import { buildAskingActions } from "./focus-question-actions.ts"
import type { SentState } from "./focus-question-dispatch.ts"
import { handleFocusKeyDown } from "./focus-question-keys.ts"
import {
  type Asked,
  agentName,
  type FocusQuestionProps,
  ordered,
  phaseOf,
} from "./focus-question-model.ts"
import { useNow } from "./hooks.ts"
import { resumeCommand } from "./model.ts"
import { useQuestionDraft, writeDraft } from "./turn/drafts.ts"
import { type Gone, moreOpen, reveal, useMoreUpdates } from "./turn/MoreRequest.tsx"

function useAskingEffects(opts: {
  question: Asked
  answeredCount: number
  sent: SentState | null
  batch: TaskDetail["batch"] | null
  asked: MoreRequest | null
  updateAt: number | undefined
  self: React.RefObject<HTMLElement | null>
  heading: React.RefObject<HTMLHeadingElement | null>
  setSent: (s: SentState | null) => void
  setChoosing: (v: boolean) => void
  setAsked: (v: MoreRequest | null) => void
}) {
  const {
    question,
    answeredCount,
    sent,
    batch,
    asked,
    updateAt,
    self,
    heading,
    setSent,
    setChoosing,
    setAsked,
  } = opts
  const seenAnswers = useRef(answeredCount)
  const wantsFocus = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when an answer lands, the receipt clears or the question changes
  useEffect(() => {
    if (answeredCount > seenAnswers.current) wantsFocus.current = true
    seenAnswers.current = answeredCount
    if (!wantsFocus.current || sent !== null || self.current === null) return
    wantsFocus.current = false
    if (
      batch !== null &&
      (document.activeElement === document.body || document.activeElement === null)
    )
      heading.current?.focus({ preventScroll: true })
  }, [answeredCount, sent, question.id])
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the question changes
  useEffect(() => {
    setSent(null)
    setChoosing(false)
    setAsked(null)
  }, [question.id])
  useEffect(() => {
    if (asked !== null && (question.more !== undefined || (question.found?.at ?? 0) >= asked.at))
      setAsked(null)
  })
  useEffect(() => {
    if (updateAt === undefined) return
    heading.current?.focus({ preventScroll: true })
    reveal(self.current)
  }, [updateAt, heading, self])
}

export function useAskingState(props: FocusQuestionProps & { question: Asked }) {
  const { task, question, actions, continueCommand } = props
  const now = useNow(true)
  const resume = continueCommand ?? resumeCommand(task)
  const grade = question.grade ?? 1
  const review = question.gate !== undefined
  const who = agentName(task, question.agent)
  const there = useAskedThere(task, [question])
  const phase = phaseOf(question, task.questionWait, now, task.live?.signals ?? null)
  const live = actions !== undefined && !there
  const draftKey = `${task.id}:question:${question.id}`
  const draft = useQuestionDraft(draftKey)
  const setText = (words: string) => writeDraft(draftKey, { words, error: null })
  const [busy, setBusy] = useState(false)
  const [changing, setChanging] = useState<AnsweredQuestion | null>(null)
  const sending = useRef(false)
  const sendingAll = useRef(false)
  const batch = task.batch?.members.some((m) => m.id === question.id) ? (task.batch ?? null) : null
  const [sent, setSent] = useState<SentState | null>(null)
  const field = useRef<HTMLTextAreaElement | null>(null)
  const self = useRef<HTMLElement | null>(null)
  const heading = useRef<HTMLHeadingElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [asked, setAsked] = useState<MoreRequest | null>(null)
  const picks = draft.picks
  const [confirmation, setConfirmation] = useState<{ revision: string; index: number } | null>(null)
  const revision =
    question.revision ?? `${question.id}:${question.asked}:${question.found?.at ?? ""}`
  const confirmed = confirmation?.revision === revision ? confirmation.index : undefined
  const confirm = confirmed === undefined ? undefined : question.choices[confirmed]?.confirm
  const budget = question.ownerRequest?.kind === "budget"
  const { updates, dismiss } = useMoreUpdates([question])
  const update = updates[question.id]
  useAskingEffects({
    question,
    answeredCount: task.answeredQuestions?.length ?? 0,
    sent,
    batch,
    asked,
    updateAt: update?.at,
    self,
    heading,
    setSent,
    setChoosing,
    setAsked,
  })
  const choices = ordered(question, batch !== null)
  const recommended = choices.find((c) => c.recommended) ?? choices[0]
  const looking = phase.kind === "looking"
  const running = phase.kind === "waiting" || looking
  const more = question.more ?? asked ?? undefined
  const requestOpen = moreOpen(more)
  const canMore = live && running && !requestOpen && !budget
  const gone: Gone | null =
    requestOpen && (phase.kind === "ended" || phase.kind === "interrupted")
      ? { at: phase.at, interrupted: phase.kind === "interrupted" }
      : null
  const isMulti = question.multi === true && !review
  const openMembers = batch?.members.filter((m) => m.answer === undefined) ?? []
  const handlers = buildAskingActions({
    question,
    actions,
    draftKey,
    draft,
    revision,
    budget,
    choices,
    recommended,
    picks,
    openMembers,
    sending,
    sendingAll,
    field,
    trigger,
    setBusy,
    setSent,
    setConfirmation,
    setAsked,
    setChoosing,
  })
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (there) return
    handleFocusKeyDown({
      event,
      live,
      busySending: sending.current || sendingAll.current,
      choosing,
      isMulti,
      review,
      budget,
      canMore,
      openMembersCount: openMembers.length,
      actions,
      choices,
      recommended,
      question,
      self: self.current,
      heading: heading.current,
      field: field.current,
      ...handlers,
      openMore: () => setChoosing(true),
    })
  }

  return {
    now,
    resume,
    grade,
    review,
    who,
    there,
    phase,
    live,
    draftKey,
    draft,
    setText,
    busy,
    changing,
    setChanging,
    batch,
    sent,
    field,
    self,
    heading,
    trigger,
    choosing,
    setChoosing,
    picks,
    confirmed,
    confirm,
    budget,
    update,
    dismiss,
    looking,
    running,
    more,
    requestOpen,
    canMore,
    gone,
    isMulti,
    openMembers,
    onKeyDown,
    ...handlers,
  }
}
