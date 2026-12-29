import { type RefObject, useEffect, useRef } from "react"
import { FLOW_STEPS } from "../../core/flow.ts"
import type { LiveSignals } from "../../core/live/liveness.ts"
import type { Question } from "../../core/task/question.ts"
import type {
  QuestionBatch as Batch,
  BatchAnswer,
  TurnSnapshot,
} from "../../interaction/contracts.ts"
import type { ArtifactPreviewProps } from "../artifact/ArtifactPreview.tsx"
import { useNow } from "../hooks.ts"
import { agentInfo } from "../model.ts"
import { buildBatchKeyHandler } from "./batch-key-handler.ts"
import { DocumentRow } from "./DocumentRow.tsx"
import { toggleDraftPick } from "./drafts.ts"
import { useAnswerDraft } from "./given-answer.ts"
import { goneOf, moreOpen, reveal, useMoreUpdates } from "./MoreRequest.tsx"
import { batchMembers } from "./members.ts"
import { BatchMoreBanner } from "./QuestionBatchParts.tsx"
import {
  BatchCardHeader,
  liveWordsOf,
  QuestionAskedThere,
  QuestionBatchActionsSection,
  QuestionBatchIntro,
  settleOpener,
} from "./QuestionBatchSections.tsx"
import { useBatchMoreState } from "./question-batch-actions.ts"
import { useBatchWindowKeys } from "./use-batch-window-keys.ts"
import { matchingConfirmedIndex, useBatchDispatch, useBatchQuestion } from "./use-question-batch.ts"
import "./question-batch.css"

function cancelQuestionMore({
  id,
  batchId,
  moreState,
  onCancelMore,
}: {
  id: string
  batchId: string
  moreState: ReturnType<typeof useBatchMoreState>
  onCancelMore?: (batch: string, id: string) => unknown
}) {
  if (moreState.cancelling.has(id)) return
  moreState.setCancelling((was) => new Set(was).add(id))
  void Promise.resolve(onCancelMore?.(batchId, id))
    .catch(() => false)
    .then((saved) => {
      if (saved !== false) moreState.forgetAsked(id)
      moreState.setCancelling((was) => {
        const next = new Set(was)
        next.delete(id)
        return next
      })
    })
}

/** Focus follows the question: into its field when a draft was being written, to its title on an update. */
function useQuestionFocus({
  card,
  field,
  title,
  draftKey,
  writing,
  questionId,
  updateAt,
}: {
  card: RefObject<HTMLElement | null>
  field: RefObject<HTMLTextAreaElement | null>
  title: RefObject<HTMLHeadingElement | null>
  draftKey: string
  writing: boolean
  questionId: string | undefined
  updateAt: number | undefined
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a restored draft belongs to this question's own field
  useEffect(() => {
    if (writing) field.current?.focus()
  }, [draftKey, writing])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the update is the trigger
  useEffect(() => {
    if (updateAt === undefined) return
    title.current?.focus({ preventScroll: true })
    reveal(card.current?.querySelector(".qbc-question"))
  }, [updateAt, questionId])
}

/** The member `direction` steps from this one, stopping at either end. */
function neighbourOf<T extends { id: string }>(
  members: readonly T[],
  id: string,
  direction: number,
) {
  const at = members.findIndex((m) => m.id === id)
  return members[Math.max(0, Math.min(members.length - 1, at + direction))]
}

/** What the question settles: the points it proves, else the request itself. */
function pointWordsOf(turn: TurnSnapshot, question: Question): string {
  const points = turn.links.find((l) => l.questionId === question.id)?.points ?? []
  return points.length ? `What it must do, ${points.join(", ")}` : "your request"
}

export function QuestionBatch({
  turn,
  send,
  theme,
  taskId = "local",
  artifactTask,
  onOpenDoc,
  onOpenAt,
  onReadDocument,
  documentName,
  planDoc,
  live,
  resume,
  onCancelMore,
  there,
}: {
  turn: TurnSnapshot
  send: (answer: BatchAnswer, files?: File[]) => boolean | Promise<boolean>
  theme: string
  taskId?: string
  artifactTask?: ArtifactPreviewProps["task"]
  onOpenDoc?: (file: string) => void
  onOpenAt?: (doc: string, heading?: string) => void
  onReadDocument?: () => void
  documentName?: string
  planDoc?: string
  live?: LiveSignals | null
  resume?: string
  onCancelMore?: (batch: string, id: string) => unknown
  /** The agent asks these in its own window now: they are read here, not answered. */
  there?: boolean
}) {
  const batch = turn.batch as Batch
  const card = useRef<HTMLElement | null>(null)
  const field = useRef<HTMLTextAreaElement | null>(null)
  const title = useRef<HTMLHeadingElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const moreState = useBatchMoreState(turn.questions)
  const { updates, dismiss } = useMoreUpdates(turn.questions)
  const waiting = turn.questions.some((q) => moreOpen(q.more ?? moreState.asked[q.id]))
  const now = useNow(waiting)
  const shortcut = useRef<((event: globalThis.KeyboardEvent) => void) | null>(null)
  shortcut.current = null
  useBatchWindowKeys(card, title, shortcut)

  const { question, changing, given, canShow, go, leave } = useBatchQuestion(turn)
  const draftKey = `${taskId}:${batch.id}:${question?.id ?? ""}`
  const { draft, loading } = useAnswerDraft(
    draftKey,
    given,
    question?.choices.map((c) => c.label) ?? [],
    taskId,
  )
  const picked = draft.picks
  const toggle = (index: number) => toggleDraftPick(draftKey, index)
  const dispatch = useBatchDispatch({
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
  })

  const update = question ? updates[question.id] : undefined
  useQuestionFocus({
    card,
    field,
    title,
    draftKey,
    writing: draft.writing,
    questionId: question?.id,
    updateAt: update?.at,
  })

  if (!question) return null

  const focusQuestion = (id: string) => {
    go(id)
    title.current?.focus({ preventScroll: true })
  }
  const agent = agentInfo(batch.agent ?? undefined).name
  const members = batchMembers(turn)
  const more = question.more ?? moreState.asked[question.id]
  const requestOpen = moreOpen(more)
  const gone = goneOf(live, now)
  const isMulti = question.multi === true && question.gate === undefined
  const confirmedIndex = matchingConfirmedIndex(dispatch.confirmation, question)
  const confirm =
    confirmedIndex === undefined ? undefined : question.choices[confirmedIndex]?.confirm
  const askMore = (request: string) => {
    const id = question.id
    moreState.setAsked((was) => ({ ...was, [id]: { request, at: Date.now() } }))
    moreState.setChoosing(null)
    dispatch.answer({ more: { request } }, { failed: () => moreState.forgetAsked(id) })
  }
  const closeMore = () => {
    moreState.setChoosing(null)
    trigger.current?.focus({ preventScroll: true })
  }
  const sendPicks = () => {
    if (picked.length > 0) dispatch.answer({ choices: picked })
  }
  const enter = () => {
    if (isMulti) sendPicks()
    else if (changing) dispatch.keep()
    else dispatch.choose(dispatch.chosen ?? question.recommended)
  }
  const next = (direction: number) => {
    const shown = members.filter((m) => canShow(m.id))
    const target = neighbourOf(shown, question.id, direction)
    if (target) focusQuestion(target.id)
  }
  const keys = buildBatchKeyHandler({
    question,
    card,
    moreState,
    isMulti,
    requestOpen,
    hasMultipleRecommendations: dispatch.everyRecommendation.length > 1,
    draftKey,
    isBlocked: dispatch.isBlocked,
    closeMore,
    askMore,
    toggle,
    choose: dispatch.choose,
    enter,
    next,
    takeAllRecommendations: () => void dispatch.takeAllRecommendations(),
    answer: dispatch.answer,
  })
  const onKey = there ? undefined : keys
  shortcut.current = onKey ?? null

  const stepLabel = FLOW_STEPS.find((step) => step.id === batch.step)?.label ?? "Plan"
  const left = turn.questions.length

  return (
    <>
      <section
        className="qbc"
        aria-label="Your turn"
        data-testid="question-batch"
        data-item-id={`question:${question.id}`}
        ref={card}
        tabIndex={-1}
        onKeyDown={onKey}
      >
        <BatchCardHeader
          batch={batch}
          turn={turn}
          taskId={taskId}
          question={question}
          members={members}
          presented={turn.nativeQuestions?.[question.id]}
          canShow={canShow}
          onFocusQuestion={focusQuestion}
          there={there}
        />
        <div className="qbc-question" data-testid="batch-question" data-question-id={question.id}>
          <BatchMoreBanner
            requestOpen={requestOpen}
            more={more}
            agent={agent}
            now={now}
            gone={gone}
            resume={resume}
            cancelling={moreState.cancelling.has(question.id)}
            update={update}
            onCancel={() =>
              cancelQuestionMore({ id: question.id, batchId: batch.id, moreState, onCancelMore })
            }
            onDismiss={() => dismiss(question.id)}
          />
          <QuestionBatchIntro
            question={question}
            title={title}
            update={update}
            pointWords={pointWordsOf(turn, question)}
            openSettles={settleOpener(question, planDoc, onOpenAt, onOpenDoc)}
            showLive={!there}
            requestOpen={requestOpen}
            liveWords={liveWordsOf(agent, requestOpen, gone !== null)}
            artifactTask={artifactTask}
            onOpenDoc={onOpenDoc}
          />
          {there ? (
            <QuestionAskedThere
              question={question}
              agent={agent}
              theme={theme}
              artifactTask={artifactTask}
              onOpenDoc={onOpenDoc}
            />
          ) : (
            <QuestionBatchActionsSection
              question={question}
              theme={theme}
              artifactTask={artifactTask}
              onOpenDoc={onOpenDoc}
              confirmedIndex={confirmedIndex}
              confirm={confirm}
              isMulti={isMulti}
              picked={picked}
              toggle={toggle}
              draftKey={draftKey}
              draft={draft}
              loading={loading}
              changing={changing}
              field={field}
              trigger={trigger}
              requestOpen={requestOpen}
              choosingOpen={moreState.choosing === question.id}
              ahead={batch.ahead}
              dispatch={dispatch}
              sendPicks={sendPicks}
              askMore={askMore}
              closeMore={closeMore}
              openMore={() => moreState.setChoosing(question.id)}
            />
          )}
        </div>
      </section>
      {onReadDocument ? (
        <DocumentRow
          file={documentName}
          status={`Draft · ${left} ${left === 1 ? "question" : "questions"} open`}
          read={`Read ${stepLabel}`}
          onRead={onReadDocument}
        />
      ) : null}
    </>
  )
}
