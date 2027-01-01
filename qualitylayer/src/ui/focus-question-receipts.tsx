import { CheckIcon, TerminalIcon } from "lucide-react"
import { useState } from "react"
import type { AnsweredQuestion } from "../core/task/question.ts"
import type { TaskDetail } from "./api.ts"
import { ChangeCard } from "./focus-question-change.tsx"
import {
  ANSWERED_STAYS_MS,
  agentName,
  type Focus,
  type FocusQuestionProps,
  hhmm,
  keptFor,
  readsItself,
} from "./focus-question-model.ts"
import { useNow } from "./hooks.ts"
import { resumeCommand } from "./model.ts"
import { InlineMarkdown } from "./reader/DocReader.tsx"
import { AnswerFiles } from "./turn/AnswerFiles.tsx"
import { ReceiptLine } from "./turn/BatchReceipt.tsx"
import { ContinueCommand } from "./turn/ContinueCommand.tsx"

export { ChangeCard }

function sentState(
  who: string,
  at: { pickedUp: boolean; reading: boolean; viaApp: boolean },
): string | undefined {
  if (at.pickedUp) return `picked up by ${who}`
  if (!at.viaApp) return undefined
  return at.reading ? `${who} reads it next` : `Delivery to ${who} is unconfirmed.`
}

/** The moment after the click: one receipt line, Change to correct it, and the next question's place. */
export function SentReceipt({
  number,
  who,
  chosen,
  cardRef,
  onChange,
  next,
  pickedUp = false,
  reading = false,
  answer,
  taskId,
}: {
  number: number
  who: string
  chosen: string
  cardRef?: (el: HTMLElement | null) => void
  onChange?: () => void
  next?: string
  pickedUp?: boolean
  /** The agent works and takes the answer by itself. */
  reading?: boolean
  answer?: AnsweredQuestion
  taskId?: string
}) {
  return (
    <div className="q-body pb-0 fq-page" data-testid="focus-page">
      <ReceiptLine
        lineTestId="focus-answered"
        chosenTestId="focus-chosen"
        {...(cardRef !== undefined ? { lineRef: cardRef } : {})}
        label={
          answer?.via === "chat"
            ? `Already answered in ${who}`
            : answer?.revision
              ? "Answer saved"
              : `Question ${number} sent`
        }
        title={chosen}
        chosen={chosen}
        state={sentState(who, { pickedUp, reading, viaApp: answer?.via === "app" })}
        action={
          onChange !== undefined ? (
            <button type="button" className="q-link" onClick={onChange}>
              Change
            </button>
          ) : undefined
        }
      >
        {answer ? <AnswerFiles taskId={taskId} answer={answer} /> : null}
      </ReceiptLine>
      {next !== undefined ? (
        <p className="fq-next" data-testid="focus-next">
          <span className="fq-spin" aria-hidden="true" />
          {next}
        </p>
      ) : null}
    </div>
  )
}

/** The Plan approved: the hand-over to Implement Start, where the build session is started (8b). */
export function Approved({
  task,
  focus,
  onOpenDoc,
}: FocusQuestionProps & { focus: Extract<Focus, { kind: "approved" }> }) {
  const who = agentName(task, undefined)
  return (
    <div className="q-body pb-0 fq-page" data-testid="focus-page">
      <ReceiptLine
        lineTestId="focus-approved"
        label={`Plan approved · ${hhmm(focus.at)}`}
        action={
          <button type="button" className="q-link" onClick={() => onOpenDoc("implement")}>
            Open Implement Start
          </button>
        }
      />
      {focus.asked !== undefined ? (
        <p className="qbc-why" data-testid="focus-asked">
          Approved by {who} at your request: “{focus.asked}”
        </p>
      ) : null}
      <p className="qbc-why">
        The build runs in a new session you start yourself. Implement Start has the command to copy,
        with the agent, model and effort you pick there.
      </p>
    </div>
  )
}

function KeptAnswerCard({
  task,
  last,
  who,
  continueCommand,
  change,
}: {
  task: TaskDetail
  last: AnsweredQuestion
  who: string
  continueCommand?: string
  change?: () => void
}) {
  return (
    <div className="q-body pb-0 fq-page" data-testid="focus-page">
      <section
        className="qbc fq-card"
        data-testid="focus-kept"
        aria-label={`Question ${last.number}`}
      >
        <header className="qbc-top">
          <span className="qbc-yt off">
            <CheckIcon aria-hidden="true" />
            Kept
          </span>
          <span className="bq-t">question {last.number}</span>
        </header>
        <div className="qbc-question">
          <h2>
            <InlineMarkdown text={last.question} />
          </h2>
          <p className="fq-kept" data-testid="focus-chosen">
            <CheckIcon aria-hidden="true" />
            <span>{last.choice}</span>
            {change !== undefined ? (
              <button type="button" className="q-link" onClick={change}>
                Change
              </button>
            ) : null}
          </p>
          <p className="qbc-why">
            {last.revision && task.answers === "terminal" ? (
              `Delivery to ${who} is unconfirmed.`
            ) : (
              <>Kept for {who}. It reads it when the task continues.</>
            )}
          </p>
          <AnswerFiles taskId={task.id} answer={last} />
          <ContinueCommand command={continueCommand ?? resumeCommand(task)} />
        </div>
      </section>
    </div>
  )
}

function NonAppAnsweredReceipt({
  taskId,
  last,
  who,
  more,
  change,
}: {
  taskId: string
  last: AnsweredQuestion
  who: string
  more: boolean
  change?: () => void
}) {
  const inChat = last.via === "chat"
  const chosen = inChat
    ? `“${last.choice}”`
    : last.kind === "unsure"
      ? `Not sure · ${last.choice}`
      : last.choice
  return (
    <div className="q-body pb-0 fq-page" data-testid="focus-page">
      <ReceiptLine
        icon={inChat ? <TerminalIcon aria-hidden="true" /> : undefined}
        lineTestId="focus-answered"
        chosenTestId="focus-chosen"
        label={<InlineMarkdown text={last.question} />}
        chosen={chosen}
        state={inChat ? `answered in ${who}` : undefined}
        action={
          change !== undefined ? (
            <button type="button" className="q-link" onClick={change}>
              Change
            </button>
          ) : undefined
        }
      >
        <AnswerFiles taskId={taskId} answer={last} />
      </ReceiptLine>
      {more ? (
        <p className="fq-next" data-testid="focus-next">
          <span className="fq-spin" aria-hidden="true" />
          Next question · {who} is writing it
        </p>
      ) : null}
    </div>
  )
}

/** The answer that closed a question: sent, kept for the agent, or given in the agent's chat. */
export function Answered({
  task,
  last,
  cardRef,
  actions,
  continueCommand,
}: FocusQuestionProps & { last: AnsweredQuestion }) {
  const now = useNow(true)
  const who = agentName(task, last.agent)
  const [changing, setChanging] = useState<AnsweredQuestion | null>(null)
  const change =
    actions !== undefined && last.gate === undefined ? () => setChanging(last) : undefined
  if (changing !== null && actions !== undefined) {
    return (
      <div className="q-body pb-0 fq-page" data-testid="focus-page">
        <ChangeCard
          taskId={task.id}
          last={changing}
          who={who}
          actions={actions}
          onDone={() => setChanging(null)}
        />
      </div>
    )
  }
  if (keptFor(last, task, now))
    return (
      <KeptAnswerCard
        task={task}
        last={last}
        who={who}
        continueCommand={continueCommand}
        change={change}
      />
    )
  const more = (last.ahead ?? 0) > 0 && now - last.at < ANSWERED_STAYS_MS
  if (last.via === "app") {
    return (
      <SentReceipt
        number={last.number}
        taskId={task.id}
        answer={last}
        who={who}
        chosen={last.choice}
        pickedUp={last.delivered === true}
        reading={readsItself(task, last, now)}
        {...(more ? { next: `Next question · ${who} is writing it` } : {})}
        {...(cardRef !== undefined ? { cardRef } : {})}
        {...(change !== undefined ? { onChange: change } : {})}
      />
    )
  }
  return (
    <NonAppAnsweredReceipt taskId={task.id} last={last} who={who} more={more} change={change} />
  )
}
