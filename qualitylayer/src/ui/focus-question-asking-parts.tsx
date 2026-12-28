import {
  ChevronsRightIcon,
  CircleCheckIcon,
  ListChecksIcon,
  MessageCircleQuestionMarkIcon,
  UnplugIcon,
} from "lucide-react"
import type { AnsweredQuestion, MoreRequest } from "../core/task/question.ts"
import type { TaskDetail } from "./api.ts"
import {
  type Asked,
  hhmm,
  type Phase,
  type QuestionActions,
  since,
} from "./focus-question-model.ts"
import { WhoMark } from "./kit/WhoMark.tsx"
import { agentInfo } from "./model.ts"
import { InlineMarkdown } from "./reader/DocReader.tsx"
import { Hint } from "./sidebar/Hint.tsx"
import { AnswerFiles } from "./turn/AnswerFiles.tsx"
import { ReceiptLine } from "./turn/BatchReceipt.tsx"
import { BatchStrip, savedNote } from "./turn/BatchStrip.tsx"
import { ContinueCommand } from "./turn/ContinueCommand.tsx"

export function AskingReceipts({
  task,
  batch,
  who,
  live,
  decided,
  changes,
  lastInBatch,
  onChangeMember,
}: {
  task: TaskDetail
  batch: TaskDetail["batch"] | null
  who: string
  live: boolean
  decided: AnsweredQuestion[]
  changes: number
  lastInBatch: AnsweredQuestion | undefined
  onChangeMember: (id: string) => void
}) {
  return (
    <>
      {decided.length > 0 ? (
        <ReceiptLine
          lineTestId="focus-decided"
          label={decided.length === 1 ? "Decision 1" : `Decisions 1 to ${decided.length}`}
          chosen={
            changes === 0
              ? "agreed"
              : changes === decided.length
                ? `${changes} to change`
                : `${changes} to change, the rest agreed`
          }
        />
      ) : null}
      {lastInBatch !== undefined ? (
        <ReceiptLine
          testId="focus-receipt"
          label={`Question ${batch?.members.find((m) => m.id === lastInBatch.id)?.number ?? lastInBatch.number} sent`}
          title={lastInBatch.choice}
          chosen={lastInBatch.choice}
          state={lastInBatch.delivered === true ? `picked up by ${who}` : undefined}
          action={
            live ? (
              <button
                type="button"
                className="q-link"
                onClick={() => onChangeMember(lastInBatch.id ?? "")}
              >
                Change
              </button>
            ) : undefined
          }
        >
          <AnswerFiles taskId={task.id} answer={lastInBatch} />
        </ReceiptLine>
      ) : null}
    </>
  )
}

export function AskingHeader({
  nativePresentation,
  batch,
  questionId,
  counted,
  live,
  actions,
  there,
  onChangeMember,
}: {
  nativePresentation?: string
  batch: TaskDetail["batch"] | null
  questionId: string
  counted: string
  live: boolean
  there: boolean
  actions?: QuestionActions
  onChangeMember: (id: string) => void
}) {
  return (
    <header className="qbc-top">
      {nativePresentation ? (
        <span className="qbc-native-presentation">
          Shown in {agentInfo(nativePresentation).name}
        </span>
      ) : null}
      <span className="qbc-yt">
        <i aria-hidden="true" />
        {there ? "Asked in your agent" : "Your turn"}
      </span>
      {batch != null ? (
        <BatchStrip
          title={batch.title}
          members={batch.members}
          currentId={questionId}
          showPosition
          onFocus={
            live && actions?.focus !== undefined ? (id) => void actions.focus?.(id) : undefined
          }
          onChange={live ? onChangeMember : undefined}
        />
      ) : (
        <span className="bq-t" data-testid="focus-count">
          {counted}
        </span>
      )}
    </header>
  )
}

function AskingStopNotice({ phase, who, resume }: { phase: Phase; who: string; resume: string }) {
  if (phase.kind === "ended") {
    return (
      <div className="fq-stop" data-testid="focus-ended">
        <div className="h">
          <UnplugIcon aria-hidden="true" />
          {who}'s session ended at {hhmm(phase.at)}
        </div>
        <p>
          You can still answer. Your answer is kept, and {who} reads it first when you continue the
          task in any session:
        </p>
        <ContinueCommand command={resume} />
      </div>
    )
  }
  if (phase.kind === "interrupted") {
    return (
      <div className="fq-stop" data-testid="focus-interrupted">
        <div className="h">
          <UnplugIcon aria-hidden="true" />
          You stopped {who} while it waited
        </div>
        <p>Answer here. {who} takes it with your next message in its window, whatever you type.</p>
      </div>
    )
  }
  return null
}

export function AskingMetaAndNotices({
  settles,
  settlesWord,
  goTo,
  there,
  phase,
  looking,
  running,
  who,
  whoLine,
  resume,
  found,
  updated,
  now,
}: {
  settles: string | null
  settlesWord: string
  goTo: () => void
  /** The agent asks it in its own window: nothing here says that it waits or stopped. */
  there: boolean
  phase: Phase
  looking: boolean
  running: boolean
  who: string
  whoLine: string
  resume: string
  found: Asked["found"]
  updated: boolean
  now: number
}) {
  return (
    <>
      <div className="qbc-meta">
        {settles !== null ? (
          <span className="qbc-settles" data-testid="focus-settles">
            <ListChecksIcon aria-hidden="true" />
            <span>{settlesWord}</span>
            <button type="button" className="q-link" onClick={goTo} title={settles}>
              {settles}
            </button>
          </span>
        ) : null}
        {there ? null : (
          <span
            className={looking ? "qbc-live busy" : running ? "qbc-live" : "qbc-live off"}
            data-testid="focus-waiting"
          >
            <i aria-hidden="true" />
            {whoLine}
          </span>
        )}
      </div>
      {there ? null : <AskingStopNotice phase={phase} who={who} resume={resume} />}
      {found !== undefined ? (
        <div className={updated ? "qbc-found ir-fresh" : "qbc-found"} data-testid="focus-found">
          <div className="h">
            <b>Found for you</b>
            <span>{found.asked}</span>
            {now - found.at < 60_000 ? <span className="fq-tag">just now</span> : null}
          </div>
          <p>
            <InlineMarkdown text={found.text} />
          </p>
        </div>
      ) : null}
    </>
  )
}

export function AskingHelpBar({
  canMore,
  busy,
  choosing,
  trigger,
  running,
  requestOpen,
  more,
  now,
  review,
  fact,
  batch,
  openMembersCount,
  hasAnswerRest,
  onToggleMore,
  onTakeAll,
}: {
  canMore: boolean
  busy: boolean
  choosing: boolean
  trigger: React.RefObject<HTMLButtonElement | null>
  running: boolean
  requestOpen: boolean
  more: MoreRequest | undefined
  now: number
  review: boolean
  fact?: string
  batch: TaskDetail["batch"] | null
  openMembersCount: number
  hasAnswerRest: boolean
  onToggleMore: () => void
  onTakeAll: () => void
}) {
  return (
    <div className="qbc-help">
      <button
        type="button"
        className="q-btn sm"
        disabled={!canMore || busy}
        aria-keyshortcuts="M"
        aria-expanded={choosing}
        data-testid="focus-more"
        ref={trigger}
        title={!running ? "Needs a running agent" : undefined}
        onClick={onToggleMore}
      >
        <MessageCircleQuestionMarkIcon aria-hidden="true" />
        {requestOpen && more ? `Asked · ${since(more.at, now)}` : "Tell me more"}
      </button>
      {!running ? <span className="qbc-dim">Needs a running agent</span> : null}
      {review && fact !== undefined ? (
        <span className="fq-chk" data-testid="focus-fact">
          <WhoMark who="check" />
          {fact}
        </span>
      ) : null}
      {batch !== null && openMembersCount > 1 && hasAnswerRest ? (
        <button
          type="button"
          className="q-btn sm"
          disabled={busy}
          data-testid="focus-use-all"
          aria-keyshortcuts="A"
          title="Each open question takes its recommendation"
          onClick={onTakeAll}
        >
          <ChevronsRightIcon aria-hidden="true" />
          Use all recommended
        </button>
      ) : null}
      {batch != null && !review ? (
        <Hint label={savedNote(batch.ahead)} side="top">
          <button
            type="button"
            className="qbc-saved"
            data-testid="focus-saved"
            aria-label={`Saved. ${savedNote(batch.ahead)}`}
          >
            <CircleCheckIcon aria-hidden="true" />
            Saved
          </button>
        </Hint>
      ) : null}
    </div>
  )
}
