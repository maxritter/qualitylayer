import {
  ChevronsRightIcon,
  CircleCheckIcon,
  ListChecksIcon,
  MessageCircleQuestionMarkIcon,
} from "lucide-react"
import type { RefObject } from "react"
import type { MoreRequest, Question } from "../../core/task/question.ts"
import type { ArtifactPreviewProps } from "../artifact/ArtifactPreview.tsx"
import { Hint } from "../sidebar/Hint.tsx"
import { savedNote } from "./BatchStrip.tsx"
import { type Gone, MoreStatus, type MoreUpdate, UpdatedBar } from "./MoreRequest.tsx"
import { QuestionScreen, questionScreens } from "./QuestionScreen.tsx"

export function BatchJumpAnchors({
  rest,
  onSelect,
}: {
  rest: Question[]
  onSelect: (id: string) => void
}) {
  return (
    <>
      {rest.map((q) => (
        <button
          type="button"
          aria-label={`Jump to question ${q.number}`}
          key={q.id}
          className="sr-only"
          tabIndex={-1}
          data-item-id={`question:${q.id}`}
          onFocus={() => onSelect(q.id)}
        />
      ))}
    </>
  )
}

export function BatchMoreBanner({
  requestOpen,
  more,
  agent,
  now,
  gone,
  resume,
  cancelling,
  update,
  onCancel,
  onDismiss,
}: {
  requestOpen: boolean
  more: MoreRequest | undefined
  agent: string
  now: number
  gone: Gone | null
  resume: string | undefined
  cancelling: boolean
  update: MoreUpdate | undefined
  onCancel: () => void
  onDismiss: () => void
}) {
  if (requestOpen && more) {
    return (
      <MoreStatus
        more={more}
        agent={agent}
        now={now}
        gone={gone}
        resume={resume}
        onCancel={onCancel}
        cancelling={cancelling}
        testId="batch-more-status"
      />
    )
  }
  if (update) {
    return <UpdatedBar update={update} onDismiss={onDismiss} testId="batch-more-status" />
  }
  return null
}

export function BatchQuestionMeta({
  pointWords,
  openSettles,
  requestOpen,
  liveWords,
}: {
  pointWords: string | null
  openSettles: (() => void) | undefined
  requestOpen: boolean
  liveWords: string
}) {
  return (
    <div className="qbc-meta">
      {pointWords === null ? null : (
        <span className="qbc-settles" data-testid="batch-settles">
          <ListChecksIcon aria-hidden="true" />
          <span>Settles</span>
          {openSettles ? (
            <button type="button" className="q-link" onClick={openSettles}>
              {pointWords}
            </button>
          ) : (
            <span>{pointWords}</span>
          )}
        </span>
      )}
      <span className={requestOpen ? "qbc-live busy" : "qbc-live"} data-testid="batch-live">
        <i aria-hidden="true" />
        {liveWords}
      </span>
    </div>
  )
}

export function BatchQuestionScreens({
  question,
  artifactTask,
  onOpenDoc,
}: {
  question: Question
  artifactTask?: ArtifactPreviewProps["task"]
  onOpenDoc?: (file: string) => void
}) {
  return (
    <>
      {questionScreens(question).map((reference) => (
        <QuestionScreen
          key={reference}
          reference={reference}
          task={artifactTask}
          onOpen={onOpenDoc}
        />
      ))}
    </>
  )
}

export function BatchChoiceActions({
  confirm,
  confirmedIndex,
  isMulti,
  pickedCount,
  totalChoices,
  busy,
  onConfirm,
  onSendPicks,
}: {
  confirm: string | undefined
  confirmedIndex: number | undefined
  isMulti: boolean
  pickedCount: number
  totalChoices: number
  busy: boolean
  onConfirm: (index: number) => void
  onSendPicks: () => void
}) {
  return (
    <>
      {confirm && confirmedIndex !== undefined ? (
        <div className="qbc-multi">
          <button
            type="button"
            className="q-btn primary sm"
            disabled={busy}
            onClick={() => onConfirm(confirmedIndex)}
          >
            {confirm}
          </button>
        </div>
      ) : null}
      {isMulti ? (
        <div className="qbc-multi">
          <span data-testid="batch-multi-count">
            Pick one or more
            {pickedCount > 0 ? ` · ${pickedCount} of ${totalChoices} on` : ""}
          </span>
          <button
            type="button"
            className="q-btn primary sm"
            data-testid="batch-multi-send"
            disabled={pickedCount === 0 || busy}
            onClick={onSendPicks}
          >
            {pickedCount === 0
              ? "Pick at least one"
              : `Send ${pickedCount} ${pickedCount === 1 ? "choice" : "choices"}`}
          </button>
        </div>
      ) : null}
    </>
  )
}

export function BatchHelpRow({
  trigger,
  disabled,
  requestOpen,
  choosingOpen,
  hasAllRecommended,
  ahead,
  onToggleMore,
  onTakeAll,
  onKeep,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  disabled: boolean
  requestOpen: boolean
  choosingOpen: boolean
  hasAllRecommended: boolean
  ahead: string | undefined
  onToggleMore: () => void
  onTakeAll: () => void
  /** While an answered question is on the card: back to the open ones, the answer as it was. */
  onKeep?: (() => void) | undefined
}) {
  return (
    <div className="qbc-help">
      <button
        type="button"
        className="q-btn sm"
        ref={trigger}
        aria-keyshortcuts="M"
        disabled={disabled || requestOpen}
        aria-expanded={choosingOpen}
        onClick={onToggleMore}
      >
        <MessageCircleQuestionMarkIcon aria-hidden="true" />
        Tell me more
      </button>
      {hasAllRecommended ? (
        <button
          type="button"
          className="q-btn sm"
          data-testid="batch-use-all"
          disabled={disabled}
          aria-keyshortcuts="A"
          title="Each open question takes its recommendation"
          onClick={onTakeAll}
        >
          <ChevronsRightIcon aria-hidden="true" />
          Use all recommended
        </button>
      ) : null}
      {onKeep ? (
        <button type="button" className="q-link" data-testid="batch-keep" onClick={onKeep}>
          Keep my answer
        </button>
      ) : null}
      <Hint label={savedNote(ahead)} side="top">
        <button
          type="button"
          className="qbc-saved"
          data-testid="batch-saved"
          aria-label={`Saved. ${savedNote(ahead)}`}
        >
          <CircleCheckIcon aria-hidden="true" />
          Saved
        </button>
      </Hint>
    </div>
  )
}
