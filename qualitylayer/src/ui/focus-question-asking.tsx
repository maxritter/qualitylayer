import { recommendedIndices } from "../interaction/question-recommendations.ts"
import { deriveAskingCopy } from "./focus-question-asking-copy.ts"
import {
  AskingHeader,
  AskingHelpBar,
  AskingMetaAndNotices,
  AskingReceipts,
} from "./focus-question-asking-parts.tsx"
import { useAskingState } from "./focus-question-asking-state.ts"
import { scrollToQuestionSource } from "./focus-question-keys.ts"
import type { Asked, FocusQuestionProps } from "./focus-question-model.ts"
import { ChangeCard, SentReceipt } from "./focus-question-receipts.tsx"
import { OutsideDecide } from "./OutsideDecide.tsx"
import { InlineMarkdown } from "./reader/DocReader.tsx"
import { ChoiceList } from "./turn/ChoiceList.tsx"
import { DocumentRow } from "./turn/DocumentRow.tsx"
import { writeDraft } from "./turn/drafts.ts"
import { EarlierWording, MorePick, MoreStatus, UpdatedBar } from "./turn/MoreRequest.tsx"
import { QuestionComposer } from "./turn/QuestionComposer.tsx"
import { QuestionScreen, questionScreens } from "./turn/QuestionScreen.tsx"

function AskingConfirmAndMulti({
  question,
  s,
}: {
  question: Asked
  s: ReturnType<typeof useAskingState>
}) {
  return (
    <>
      {s.confirm && s.confirmed !== undefined ? (
        <div className="qbc-multi">
          <button
            type="button"
            className="q-btn primary sm"
            disabled={!s.live || s.busy}
            onClick={() => {
              const selected = question.choices[s.confirmed ?? -1]
              if (selected !== undefined && s.confirmed !== undefined)
                void s.send({ choice: s.confirmed }, selected.label, s.confirmed)
            }}
          >
            {s.confirm}
          </button>
        </div>
      ) : null}
      {s.isMulti ? (
        <div className="qbc-multi">
          <span data-testid="focus-multi-count">
            Pick one or more
            {s.picks.length > 0 ? ` · ${s.picks.length} of ${question.choices.length} on` : ""}
          </span>
          <button
            type="button"
            className="q-btn primary sm"
            data-testid="focus-multi-send"
            disabled={s.picks.length === 0 || !s.live || s.busy}
            onClick={s.sendPicks}
          >
            {s.picks.length === 0
              ? "Pick at least one"
              : `Send ${s.picks.length} ${s.picks.length === 1 ? "choice" : "choices"}`}
          </button>
        </div>
      ) : null}
    </>
  )
}

function AskingChoicesAndComposer({
  props,
  s,
  copy,
}: {
  props: FocusQuestionProps & { question: Asked }
  s: ReturnType<typeof useAskingState>
  copy: ReturnType<typeof deriveAskingCopy>
}) {
  const { question, theme, artifactTask, onOpenArtifact, onOpenDoc } = props
  return (
    <>
      <ChoiceList
        key={question.id}
        choices={question.choices}
        recommended={s.budget ? [] : recommendedIndices(question)}
        grade={s.grade}
        theme={theme}
        idPrefix={`focus-${question.id}`}
        chosen={s.confirmed}
        onChoose={s.choose}
        multi={s.isMulti ? { on: s.picks, toggle: s.toggle } : undefined}
        disabled={!s.live || s.busy}
        readOnly={s.there}
        inOrder={s.batch !== null}
        screen={(reference) => (
          <QuestionScreen
            reference={reference}
            task={artifactTask}
            onOpen={onOpenArtifact ?? onOpenDoc}
          />
        )}
        testId="focus-choice"
        listTestId="focus-choices"
      />
      {s.there ? null : <AskingConfirmAndMulti question={question} s={s} />}
      {s.budget || s.there ? null : (
        <QuestionComposer
          id={`own-${question.id}`}
          words={s.draft.words}
          files={s.draft.files}
          field={s.field}
          placeholder={copy.placeholder}
          disabled={!s.live}
          busy={s.busy}
          error={s.draft.error}
          sendLabel={copy.sendWord}
          testId="focus"
          onWords={s.setText}
          onFiles={(files) => writeDraft(s.draftKey, { files, error: null })}
          submit={s.ownAnswer}
        />
      )}
    </>
  )
}

function AskingQuestionBody({
  props,
  s,
  copy,
  goTo,
}: {
  props: FocusQuestionProps & { question: Asked }
  s: ReturnType<typeof useAskingState>
  copy: ReturnType<typeof deriveAskingCopy>
  goTo: () => void
}) {
  const { question, actions, fact, artifactTask, onOpenArtifact, onOpenDoc } = props
  const Title = s.batch !== null ? "h3" : "h2"
  return (
    <div className="qbc-question" data-question-id={question.id}>
      {s.requestOpen && s.more ? (
        <MoreStatus
          more={s.more}
          agent={s.who}
          now={s.now}
          gone={s.gone}
          onCancel={s.live ? () => void actions?.cancel() : undefined}
          testId="focus-looking"
          progressId="focus-progress"
        />
      ) : s.update ? (
        <UpdatedBar
          update={s.update}
          onDismiss={() => s.dismiss(question.id)}
          testId="focus-looking"
        />
      ) : null}
      <Title ref={s.heading} tabIndex={-1}>
        {s.update?.reworded ? (
          <span className="ir-changed">
            <InlineMarkdown text={question.question} />
          </span>
        ) : (
          <InlineMarkdown text={question.question} />
        )}
      </Title>
      {question.earlier?.length ? <EarlierWording earlier={question.earlier} /> : null}
      {question.why !== undefined ? (
        <p className="qbc-why" data-testid="focus-why">
          <InlineMarkdown text={question.why} />
        </p>
      ) : null}
      <AskingMetaAndNotices
        settles={copy.settles}
        settlesWord={copy.settlesWord}
        goTo={goTo}
        there={s.there}
        phase={s.phase}
        looking={s.looking}
        running={s.running}
        who={s.who}
        whoLine={copy.whoLine}
        resume={s.resume}
        found={question.found}
        updated={Boolean(s.update)}
        now={s.now}
      />
      {questionScreens(question).map((reference) => (
        <QuestionScreen
          key={reference}
          reference={reference}
          task={artifactTask}
          onOpen={onOpenArtifact ?? onOpenDoc}
        />
      ))}
      <AskingChoicesAndComposer props={props} s={s} copy={copy} />
      {s.there ? (
        <div className="qbc-help">
          <OutsideDecide move="Answer" agent={s.who} />
        </div>
      ) : (
        <AskingHelpBar
          canMore={s.canMore}
          busy={s.busy}
          choosing={s.choosing}
          trigger={s.trigger}
          running={s.running}
          requestOpen={s.requestOpen}
          more={s.more}
          now={s.now}
          review={s.review}
          fact={fact}
          batch={s.batch}
          openMembersCount={s.openMembers.length}
          hasAnswerRest={actions?.answerRest !== undefined}
          onToggleMore={() => (s.choosing ? s.closeMore() : s.setChoosing(true))}
          onTakeAll={() => void s.takeAllRecommendations()}
        />
      )}
      {s.choosing ? (
        <MorePick
          onSend={(request) => void s.askMore(request)}
          onCancel={s.closeMore}
          busy={s.busy}
        />
      ) : null}
    </div>
  )
}

export function Asking(props: FocusQuestionProps & { question: Asked }) {
  const {
    task,
    question,
    doc,
    cardRef,
    onOpenDoc,
    actions,
    onReadDocument,
    documentName,
    nativePresentation,
  } = props
  const s = useAskingState(props)
  if (s.changing !== null && actions !== undefined) {
    return (
      <div className="q-body pb-0" data-testid="focus-page">
        <ChangeCard
          taskId={task.id}
          last={s.changing}
          who={s.who}
          actions={actions}
          onDone={() => s.setChanging(null)}
        />
      </div>
    )
  }
  if (s.sent !== null && s.sent.id === question.id && s.sent.revision === question.revision) {
    return (
      <SentReceipt
        number={question.number}
        who={s.who}
        chosen={s.sent.label}
        {...(s.sent.answer ? { answer: s.sent.answer } : {})}
        {...(cardRef !== undefined ? { cardRef } : {})}
      />
    )
  }
  const copy = deriveAskingCopy(props, s)
  const goTo = () =>
    scrollToQuestionSource({ task, doc, about: question.about, item: question.item, onOpenDoc })
  const changeMember = (id: string) => {
    const given = (task.answeredQuestions ?? []).findLast((a) => a.id === id)
    if (given !== undefined && actions !== undefined) s.setChanging(given)
  }
  return (
    <div className="q-body pb-0 fq-page" data-testid="focus-page">
      <section
        id="sp-question"
        className="qbc fq-card"
        data-testid="focus-card"
        data-grade={s.grade}
        data-phase={s.phase.kind}
        aria-label={`Question ${question.number}: ${question.question}`}
        tabIndex={-1}
        ref={(el) => {
          s.self.current = el
          cardRef?.(el)
        }}
        onKeyDown={s.onKeyDown}
      >
        <AskingReceipts
          task={task}
          batch={s.batch}
          who={s.who}
          live={s.live}
          decided={copy.decided}
          changes={copy.changes}
          lastInBatch={copy.lastInBatch}
          onChangeMember={changeMember}
        />
        <AskingHeader
          nativePresentation={nativePresentation}
          batch={s.batch}
          questionId={question.id}
          counted={copy.counted}
          live={s.live}
          there={s.there}
          actions={actions}
          onChangeMember={changeMember}
        />
        <AskingQuestionBody props={props} s={s} copy={copy} goTo={goTo} />
      </section>
      {onReadDocument !== undefined ? (
        <DocumentRow
          file={documentName}
          status={`Draft · ${copy.open} ${copy.open === 1 ? "question" : "questions"} open`}
          read={`Read ${copy.stepLabel ?? "the document"}`}
          onRead={onReadDocument}
          testId="focus-doc"
          readTestId="focus-read-document"
        />
      ) : null}
    </div>
  )
}
