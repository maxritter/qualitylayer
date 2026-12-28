// The parts of the question card: its header with the strip, the question with what the agent found, and
// the choices with the ways to answer.

import type { RefObject } from "react"
import type { Question } from "../../core/task/question.ts"
import type { QuestionBatch as Batch, TurnSnapshot } from "../../interaction/contracts.ts"
import { recommendedIndices } from "../../interaction/question-recommendations.ts"
import type { ArtifactPreviewProps } from "../artifact/ArtifactPreview.tsx"
import { agentInfo } from "../model.ts"
import { OutsideDecide } from "../OutsideDecide.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { BatchReceipt } from "./BatchReceipt.tsx"
import { BatchStrip } from "./BatchStrip.tsx"
import { ChoiceList } from "./ChoiceList.tsx"
import { type QuestionDraft, writeDraft } from "./drafts.ts"
import { composedAnswer } from "./given-answer.ts"
import { EarlierWording, MorePick, type useMoreUpdates } from "./MoreRequest.tsx"
import type { batchMembers } from "./members.ts"
import {
  BatchChoiceActions,
  BatchHelpRow,
  BatchJumpAnchors,
  BatchQuestionMeta,
  BatchQuestionScreens,
} from "./QuestionBatchParts.tsx"
import { QuestionComposer } from "./QuestionComposer.tsx"
import { QuestionScreen } from "./QuestionScreen.tsx"
import type { useBatchDispatch } from "./use-question-batch.ts"

export function settleOpener(
  question: Question,
  planDoc: string | undefined,
  onOpenAt?: (doc: string, heading?: string) => void,
  onOpenDoc?: (file: string) => void,
) {
  const aboutDoc = question.about?.doc ?? planDoc
  if (aboutDoc === undefined || (onOpenAt === undefined && onOpenDoc === undefined)) {
    return undefined
  }
  const aboutSection =
    question.about?.section ?? (question.about?.doc === undefined ? "Done means" : undefined)
  return () => {
    if (onOpenAt) onOpenAt(aboutDoc, aboutSection)
    else onOpenDoc?.(aboutDoc)
  }
}

export function liveWordsOf(agent: string, requestOpen: boolean, gone: boolean): string {
  if (requestOpen) return `${agent} is looking into it`
  return gone ? `${agent} stopped waiting` : `${agent} waits`
}

export function BatchCardHeader({
  batch,
  turn,
  taskId,
  question,
  members,
  presented,
  canShow,
  onFocusQuestion,
  there,
}: {
  batch: Batch
  turn: TurnSnapshot
  taskId: string
  question: Question
  members: ReturnType<typeof batchMembers>
  presented: unknown
  /** Whether a member can come back on the card: open, or answered and still changeable. */
  canShow: (id: string) => boolean
  onFocusQuestion: (id: string) => void
  /** The agent asks in its own window: an answer is not changed here either. */
  there: boolean | undefined
}) {
  const rest = turn.questions.filter((q) => q.id !== question.id)
  const lastAnswer = turn.answered
    .filter((a) => batch.links.some((l) => l.questionId === a.id))
    .at(-1)
  const lastId = lastAnswer?.id ?? ""
  return (
    <>
      <BatchJumpAnchors rest={rest} onSelect={onFocusQuestion} />
      {lastAnswer && lastId !== question.id ? (
        <BatchReceipt
          answer={lastAnswer}
          number={members.find((m) => m.id === lastId)?.number ?? 0}
          turn={turn}
          taskId={taskId}
          onChange={!there && canShow(lastId) ? () => onFocusQuestion(lastId) : undefined}
        />
      ) : null}
      <header className="qbc-top">
        <span className="qbc-yt">
          <i aria-hidden="true" />
          {there ? "Asked in your agent" : "Your turn"}
        </span>
        {typeof presented === "string" ? (
          <span className="qbc-native-presentation">Shown in {agentInfo(presented).name}</span>
        ) : null}
        <BatchStrip
          title={batch.title}
          members={members}
          currentId={question.id}
          showPosition
          onFocus={onFocusQuestion}
          onChange={!there && turn.changeable?.length ? onFocusQuestion : undefined}
        />
      </header>
    </>
  )
}

export function QuestionBatchIntro({
  question,
  title,
  update,
  pointWords,
  openSettles,
  showLive,
  requestOpen,
  liveWords,
  artifactTask,
  onOpenDoc,
}: {
  question: Question
  title: RefObject<HTMLHeadingElement | null>
  update: ReturnType<typeof useMoreUpdates>["updates"][string] | undefined
  pointWords: string
  openSettles: (() => void) | undefined
  showLive: boolean
  requestOpen: boolean
  liveWords: string
  artifactTask?: ArtifactPreviewProps["task"]
  onOpenDoc?: (file: string) => void
}) {
  return (
    <>
      <h3 ref={title} tabIndex={-1}>
        {update?.reworded ? (
          <span className="ir-changed">
            <InlineMarkdown text={question.question} />
          </span>
        ) : (
          <InlineMarkdown text={question.question} />
        )}
      </h3>
      {question.earlier?.length ? <EarlierWording earlier={question.earlier} /> : null}
      {question.why ? (
        <p className="qbc-why">
          <InlineMarkdown text={question.why} />
        </p>
      ) : null}
      <BatchQuestionMeta
        pointWords={pointWords}
        openSettles={openSettles}
        showLive={showLive}
        requestOpen={requestOpen}
        liveWords={liveWords}
      />
      <BatchQuestionScreens question={question} artifactTask={artifactTask} onOpenDoc={onOpenDoc} />
      {question.found ? (
        <div className={update ? "qbc-found ir-fresh" : "qbc-found"}>
          <b>What the agent found</b>
          <InlineMarkdown text={question.found.text} />
        </div>
      ) : null}
    </>
  )
}

export function QuestionBatchActionsSection({
  question,
  theme,
  artifactTask,
  onOpenDoc,
  confirmedIndex,
  confirm,
  isMulti,
  picked,
  toggle,
  draftKey,
  draft,
  loading,
  changing,
  field,
  trigger,
  requestOpen,
  choosingOpen,
  ahead,
  dispatch,
  sendPicks,
  askMore,
  closeMore,
  openMore,
}: {
  question: Question
  theme: string
  artifactTask?: ArtifactPreviewProps["task"]
  onOpenDoc?: (file: string) => void
  confirmedIndex: number | undefined
  confirm: string | undefined
  isMulti: boolean
  picked: number[]
  toggle: (index: number) => void
  draftKey: string
  draft: QuestionDraft
  loading: boolean
  changing: boolean
  field: RefObject<HTMLTextAreaElement | null>
  trigger: RefObject<HTMLButtonElement | null>
  requestOpen: boolean
  choosingOpen: boolean
  ahead: string | undefined
  dispatch: ReturnType<typeof useBatchDispatch>
  sendPicks: () => void
  askMore: (request: string) => void
  closeMore: () => void
  openMore: () => void
}) {
  const isBusy = dispatch.busy === question.id || loading
  return (
    <>
      <ChoiceList
        key={question.id}
        choices={question.choices}
        recommended={recommendedIndices(question)}
        grade={(question.grade ?? 1) as 1 | 2 | 3}
        theme={theme}
        idPrefix={`batch-${question.id}`}
        onChoose={dispatch.choose}
        chosen={confirmedIndex ?? dispatch.chosen}
        multi={isMulti ? { on: picked, toggle } : undefined}
        disabled={isBusy || dispatch.allBusy}
        screen={(reference) => (
          <QuestionScreen reference={reference} task={artifactTask} onOpen={onOpenDoc} />
        )}
        testId="batch-choice"
        listTestId="batch-choices"
      />
      <BatchChoiceActions
        confirm={confirm}
        confirmedIndex={confirmedIndex}
        isMulti={isMulti}
        pickedCount={picked.length}
        totalChoices={question.choices.length}
        busy={isBusy}
        onConfirm={(index) => dispatch.answer({ choice: index })}
        onSendPicks={sendPicks}
      />
      <QuestionComposer
        id={`batch-words-${question.id}`}
        words={draft.words}
        files={draft.files}
        field={field}
        onWords={(words) => writeDraft(draftKey, { words, error: null })}
        onFiles={(files) => writeDraft(draftKey, { files, error: null })}
        error={draft.error}
        busy={isBusy}
        sendLabel={draft.error ? "Send again" : "Send"}
        submit={() => dispatch.answer(composedAnswer(draft, dispatch.chosen))}
      />
      <BatchHelpRow
        trigger={trigger}
        disabled={dispatch.allBusy || dispatch.busy !== null}
        requestOpen={requestOpen}
        choosingOpen={choosingOpen}
        hasAllRecommended={!changing && dispatch.everyRecommendation.length > 1}
        onKeep={changing ? dispatch.keep : undefined}
        ahead={ahead}
        onToggleMore={() => (choosingOpen ? closeMore() : openMore())}
        onTakeAll={() => void dispatch.takeAllRecommendations()}
      />
      {choosingOpen ? <MorePick onSend={askMore} onCancel={closeMore} busy={isBusy} /> : null}
    </>
  )
}

/** The same question while the agent asks it in its own window: all of it to read, and where to answer. */
export function QuestionAskedThere({
  question,
  agent,
  theme,
  artifactTask,
  onOpenDoc,
}: {
  question: Question
  agent: string
  theme: string
  artifactTask?: ArtifactPreviewProps["task"]
  onOpenDoc?: (file: string) => void
}) {
  return (
    <>
      <ChoiceList
        key={question.id}
        readOnly
        choices={question.choices}
        recommended={recommendedIndices(question)}
        grade={(question.grade ?? 1) as 1 | 2 | 3}
        theme={theme}
        idPrefix={`batch-${question.id}`}
        screen={(reference) => (
          <QuestionScreen reference={reference} task={artifactTask} onOpen={onOpenDoc} />
        )}
        testId="batch-choice"
        listTestId="batch-choices"
      />
      <div className="qbc-help">
        <OutsideDecide move="Answer" agent={agent} />
      </div>
    </>
  )
}
