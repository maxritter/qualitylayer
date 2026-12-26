// Ties the question card's keys to its moves: write, choose, ask for more, take the recommendations.

import type { RefObject } from "react"
import type { Question } from "../../core/task/question.ts"
import type { AnswerValue } from "../../interaction/contracts.ts"
import { recommendedIndices } from "../../interaction/question-recommendations.ts"
import { writeDraft } from "./drafts.ts"
import type { useBatchMoreState } from "./question-batch-actions.ts"
import { handleBatchCardKeyDown } from "./question-batch-keys.ts"

export function buildBatchKeyHandler({
  question,
  card,
  moreState,
  isMulti,
  requestOpen,
  hasMultipleRecommendations,
  draftKey,
  isBlocked,
  closeMore,
  askMore,
  toggle,
  choose,
  enter,
  next,
  takeAllRecommendations,
  answer,
}: {
  question: Question
  card: RefObject<HTMLElement | null>
  moreState: ReturnType<typeof useBatchMoreState>
  isMulti: boolean
  requestOpen: boolean
  hasMultipleRecommendations: boolean
  draftKey: string
  isBlocked: () => boolean
  closeMore: () => void
  askMore: (request: string) => void
  toggle: (index: number) => void
  choose: (index: number) => void
  enter: () => void
  next: (direction: number) => void
  takeAllRecommendations: () => void
  answer: (value: AnswerValue) => void
}) {
  return (event: React.KeyboardEvent<HTMLElement> | globalThis.KeyboardEvent) =>
    handleBatchCardKeyDown({
      event,
      busy: isBlocked(),
      cardEl: card.current,
      question,
      choosingId: moreState.choosing,
      isMulti,
      requestOpen,
      hasMultipleRecommendations,
      setWriting: (writing) => writeDraft(draftKey, { writing, error: null }),
      closeMore,
      askMore,
      toggle,
      choose,
      enter,
      next,
      takeAllRecommendations,
      openMore: () => moreState.setChoosing(question.id),
      pickRecommended: () => {
        if (isMulti && question.recommendedChoices)
          answer({ choices: recommendedIndices(question) })
        else choose(question.recommended)
      },
    })
}
