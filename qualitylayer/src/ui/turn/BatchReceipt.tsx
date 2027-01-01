import { CheckIcon } from "lucide-react"
import type { ReactNode, Ref } from "react"
import type { AnsweredQuestion } from "../../core/task/question.ts"
import type { TurnSnapshot } from "../../interaction/contracts.ts"
import { agentInfo } from "../model.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { AnswerFiles } from "./AnswerFiles.tsx"

/**
 * One receipt line, above the question that follows: a mark, what happened ("Question 3 sent"), the
 * answer, what the agent did with it, and Change. Every card that asks draws its receipts with it.
 */
export function ReceiptLine({
  label,
  chosen,
  title,
  state,
  action,
  testId,
  lineTestId,
  chosenTestId,
  lineRef,
  children,
}: {
  label: ReactNode
  chosen?: ReactNode
  /** The whole answer, for the tooltip of a clipped one. */
  title?: string | undefined
  state?: ReactNode
  /** Change, or the one other thing the line offers. */
  action?: ReactNode
  /** The block around the line and what stands under it (the answer's files). */
  testId?: string
  lineTestId?: string
  chosenTestId?: string
  /** The line itself, for the way back to it (focus lands on it after an answer). */
  lineRef?: Ref<HTMLParagraphElement>
  children?: ReactNode
}) {
  return (
    <div className="qbc-rc" data-testid={testId}>
      <p
        role="status"
        tabIndex={lineRef === undefined ? undefined : -1}
        ref={lineRef}
        data-testid={lineTestId}
      >
        <CheckIcon aria-hidden="true" />
        <span>{label}</span>
        {chosen !== undefined ? (
          <b title={title} data-testid={chosenTestId}>
            {chosen}
          </b>
        ) : null}
        {state !== undefined ? <span className="qbc-dim">{state}</span> : null}
        {action}
      </p>
      {children}
    </div>
  )
}

/**
 * The last answer of the batch, one line above the next question: check, "Question N sent", what was
 * sent, and, once it changes, what the agent did with it. Change reopens it (the batch card passes it when the answer
 * can be changed).
 */
export function BatchReceipt({
  answer,
  number,
  turn,
  taskId,
  onChange,
}: {
  answer: AnsweredQuestion
  /** The question's place in the batch (the strip's number), not its running number. */
  number: number
  turn: TurnSnapshot
  taskId?: string | undefined
  onChange?: (() => void) | undefined
}) {
  const receipt = turn.receipts.find(
    (r) => r.id.includes(`:${answer.id}:`) && r.saved === answer.at,
  )
  const agent = agentInfo(answer.agent ?? turn.batch?.agent ?? undefined).name
  // "Question N sent" already says it was sent; the line adds only what changes after: picked up, then acted on.
  const state =
    receipt?.state === "acted"
      ? receipt.reply
      : receipt?.state === "picked-up" || answer.delivered
        ? `picked up by ${agent}`
        : undefined
  return (
    <ReceiptLine
      testId="batch-receipt"
      label={`Question ${number} sent`}
      title={answer.choice}
      chosen={
        <InlineMarkdown
          text={`${answer.kind === "unsure" ? "Not known · assumed " : ""}${answer.choice}`}
        />
      }
      state={state}
      action={
        onChange !== undefined ? (
          <button type="button" className="q-link" onClick={onChange}>
            Change
          </button>
        ) : undefined
      }
    >
      <AnswerFiles taskId={taskId} answer={answer} />
    </ReceiptLine>
  )
}
