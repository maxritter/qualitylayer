import { type RefObject, useRef, useState } from "react"
import type { AnsweredQuestion, Question } from "../../core/task/question.ts"
import type {
  AnswerValue,
  QuestionBatch as Batch,
  BatchAnswer,
  TurnSnapshot,
} from "../../interaction/contracts.ts"
import { clearDraft, type QuestionDraft, writeDraft } from "./drafts.ts"
import { givenAnswer, repeatsAnswer } from "./given-answer.ts"
import { runAllRecommendations, submitBatchAnswer } from "./question-batch-actions.ts"

export function matchingConfirmedIndex(
  confirmation: { question: Question; index: number } | null,
  question: Question,
): number | undefined {
  if (!confirmation) return undefined
  const same =
    confirmation.question.id === question.id &&
    confirmation.question.asked === question.asked &&
    confirmation.question.question === question.question &&
    confirmation.question.found?.at === question.found?.at
  return same ? confirmation.index : undefined
}

/** The member on the card: `change` while it is an answered one the person went back to. */
export type Selected = { id: string; change: boolean } | null

/**
 * The question on the card. Going back shows an answered member as it was asked, with `given`, the
 * answer it has; the answer stands until another one is sent. `given` is also the answer taken back
 * from a member that waits again (Undo, Tell me more).
 */
export function useBatchQuestion(turn: TurnSnapshot) {
  const [selected, select] = useState<Selected>(null)
  const open = turn.questions.find((q) => q.id === selected?.id)
  const answered =
    open === undefined && selected?.change
      ? turn.changeable?.find((q) => q.id === selected.id)
      : undefined
  const question = open ?? answered ?? turn.questions[0]
  const changing = answered !== undefined
  const answers = changing ? turn.answered : (turn.withdrawn ?? [])
  const given = answers.findLast((a) => a.id === question?.id)
  const isOpen = (id: string) => turn.questions.some((q) => q.id === id)
  const canShow = (id: string) => isOpen(id) || turn.changeable?.some((q) => q.id === id) === true
  const go = (id: string) => {
    if (canShow(id)) select({ id, change: !isOpen(id) })
  }
  const leave = (id: string, next: Selected = null) =>
    select((was) => (was?.id === id ? next : was))
  return { question, changing, given, canShow, go, leave }
}

function handleChooseOption({
  question,
  index,
  draftKey,
  setConfirmation,
  answer,
}: {
  question: Question | undefined
  index: number
  draftKey: string
  setConfirmation: (next: { question: Question; index: number } | null) => void
  answer: (value: AnswerValue) => void
}) {
  if (!question) return
  if (question.choices[index]?.words) {
    writeDraft(draftKey, { writing: true, error: null })
    return
  }
  if (question.choices[index]?.confirm) {
    setConfirmation({ question, index })
    return
  }
  setConfirmation(null)
  answer({ choice: index })
}

const labelsOf = (question: Question) => question.choices.map((c) => c.label)

/** The choice the answer given before took, among the choices shown now. */
function chosenBefore(question: Question | undefined, given: AnsweredQuestion | undefined) {
  if (!question || !given) return undefined
  return givenAnswer(given, labelsOf(question)).chosen
}

/** Where the card goes once a changed answer is in: asking for more reopens the question. */
function afterChanged(question: Question, value: AnswerValue): Selected {
  return "more" in value ? { id: question.id, change: false } : null
}

/** Take all recommendations: every open question that needs no gate and no confirmation, sent as one move. */
function useTakeAll({
  turn,
  batch,
  taskId,
  send,
  pending,
  go,
}: {
  turn: TurnSnapshot
  batch: Batch
  taskId: string
  send: (answer: BatchAnswer, files?: File[]) => boolean | Promise<boolean>
  /** The questions whose own answer is on its way. */
  pending: RefObject<Set<string>>
  go: (id: string) => void
}) {
  const sendingAll = useRef(false)
  const [allBusy, setAllBusy] = useState(false)
  const everyRecommendation = turn.questions.filter(
    (q) => !q.gate && !q.choices.some((c) => c.confirm),
  )
  const takeAllRecommendations = async () => {
    if (sendingAll.current || pending.current.size || everyRecommendation.length < 2) return
    sendingAll.current = true
    setAllBusy(true)
    try {
      await runAllRecommendations({
        questions: everyRecommendation,
        taskId,
        batchId: batch.id,
        send,
        onSelectFailed: go,
      })
    } finally {
      sendingAll.current = false
      setAllBusy(false)
    }
  }
  return { sendingAll, allBusy, everyRecommendation, takeAllRecommendations }
}

export function useBatchDispatch({
  turn,
  batch,
  taskId,
  question,
  draftKey,
  send,
  draft,
  loading,
  changing,
  given,
  go,
  leave,
}: {
  turn: TurnSnapshot
  batch: Batch
  taskId: string
  question: Question | undefined
  draftKey: string
  send: (answer: BatchAnswer, files?: File[]) => boolean | Promise<boolean>
  draft: QuestionDraft
  /** The given answer's files are still being read: nothing is sent without them. */
  loading: boolean
  changing: boolean
  given: AnsweredQuestion | undefined
  go: (id: string) => void
  leave: (id: string, next?: Selected) => void
}) {
  const pending = useRef(new Set<string>())
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<{ question: Question; index: number } | null>(
    null,
  )

  const { sendingAll, allBusy, everyRecommendation, takeAllRecommendations } = useTakeAll({
    turn,
    batch,
    taskId,
    send,
    pending,
    go,
  })

  /** Leaves an answered question as it is. */
  const keep = () => {
    if (!question || !changing) return
    clearDraft(draftKey)
    setConfirmation(null)
    leave(question.id)
  }

  const answer = (value: AnswerValue, after?: { failed?: () => void }) => {
    if (!question || loading || sendingAll.current || pending.current.has(question.id)) return
    const old = changing ? given : undefined
    if (old && repeatsAnswer(old, labelsOf(question), value, draft)) return keep()
    submitBatchAnswer({
      question,
      batchId: batch.id,
      draftKey,
      value,
      send,
      pending: pending.current,
      setBusy,
      replaces: old?.at,
      // An open question leaves the card by itself once it is answered.
      onSaved: () => {
        if (changing) leave(question.id, afterChanged(question, value))
      },
      onFailed: after?.failed,
    })
  }

  const choose = (index: number) =>
    handleChooseOption({ question, index, draftKey, setConfirmation, answer })
  return {
    busy,
    allBusy,
    isBlocked: () => sendingAll.current || pending.current.size > 0,
    confirmation,
    everyRecommendation,
    answer,
    choose,
    takeAllRecommendations,
    keep,
    chosen: chosenBefore(question, given),
  }
}
