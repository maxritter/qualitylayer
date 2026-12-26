// What stands in the quiet line under a stop's title: small buttons, each a few words, each opening its
// panel under the line, one at a time. A button with nothing behind it is not there.

import type { LucideIcon } from "lucide-react"
import {
  FileTextIcon,
  HistoryIcon,
  MessageSquareReplyIcon,
  PenIcon,
  PenLineIcon,
  ScanSearchIcon,
  Trash2Icon,
  UserCheckIcon,
} from "lucide-react"
import { createContext, type ReactNode, useContext, useState } from "react"
import { textsChanged } from "../../../core/artifact/page-changes.ts"
import type { Comment } from "../../../core/gate/comments.ts"
import type { StopPage } from "../../../core/stop/types.ts"
import { OriginalPlan } from "../../adoption/AdoptedPages.tsx"
import type { Api, TaskDetail } from "../../api.ts"
import { ChangeCard } from "../../FocusQuestion.tsx"
import { hhmm } from "../../focus-question-model.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { MarkdownPreview } from "../../shell/MarkdownPreview.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { type ReviewView, reviewMeta } from "../plan/plan-reviews.ts"
import { ReviewBlock } from "../plan/ReviewBlock.tsx"
import type { DecidedRow } from "./decided-rows.ts"
import type { CommentPlace } from "./page-comments.ts"
import type { PlanAmend } from "./plan-amends.ts"

type OpenLine = { open: string | null; show: (id: string | null) => void }

const OpenLineContext = createContext<OpenLine>({ open: null, show: () => undefined })

/** The buttons of one line. Whoever draws it holds which panel is open, so opening one closes another. */
export function StopLines({ open, show, children }: OpenLine & { children: ReactNode }) {
  return <OpenLineContext value={{ open, show }}>{children}</OpenLineContext>
}

export function StopLine({
  icon: Icon,
  words,
  count,
  title,
  testId,
  whenOpen = false,
  children,
}: {
  icon: LucideIcon
  words: string
  count?: number
  /** The rest of the sentence, as the button's tooltip. */
  title?: string | undefined
  /** Its test id, and its name among the line's panels. */
  testId: string
  /** What it holds has to be read first, so it is there from the first time it is opened. */
  whenOpen?: boolean
  children: ReactNode
}) {
  const { open, show } = useContext(OpenLineContext)
  const [opened, setOpened] = useState(false)
  return (
    <Disclosure
      className="stop-line"
      data-testid={testId}
      open={open === testId}
      onToggle={(event) => {
        if (event.currentTarget.open) {
          setOpened(true)
          show(testId)
        } else if (open === testId) show(null)
      }}
      summaryProps={{ title }}
      head={
        <>
          <Icon className="size-3.5 stop-line-icon" aria-hidden="true" />
          <span className="stop-line-word">{words}</span>
          {count !== undefined ? <span className="stop-line-n">{count}</span> : null}
        </>
      }
    >
      <div className="stop-panel">{whenOpen && !opened ? null : children}</div>
    </Disclosure>
  )
}

const answerText = (answer: string) =>
  answer.includes("\n") ? <MarkdownPreview text={answer} /> : <InlineMarkdown text={answer} />

/** Decided with you: every answer the page rests on, each with Change while it can still move. */
export function DecidedLine({
  rows,
  taskId,
  who,
  live,
}: {
  rows: readonly DecidedRow[]
  taskId: string
  /** The agent that hears of a changed answer. */
  who: string
  live: Pick<StepLive, "answer" | "question"> | undefined
}) {
  const [changing, setChanging] = useState<string | null>(null)
  if (rows.length === 0) return null
  return (
    <StopLine
      icon={UserCheckIcon}
      words="Decided with you"
      count={rows.length}
      testId="decided-with-you"
    >
      <ul className="stop-decided">
        {rows.map(({ key, question, answer, change }) =>
          changing === key && change?.kind === "question" && live !== undefined ? (
            <li key={key}>
              <ChangeCard
                taskId={taskId}
                last={change.last}
                who={who}
                actions={live.question}
                onDone={() => setChanging(null)}
              />
            </li>
          ) : (
            <li key={key} className="stop-decided-row">
              <span>
                <b>
                  <InlineMarkdown text={question} />
                </b>
                <span className="stop-decided-answer">{answerText(answer)}</span>
              </span>
              {change !== undefined && live !== undefined ? (
                <button
                  type="button"
                  className="q-btn quiet xs"
                  aria-label={`Change: ${question}`}
                  onClick={() =>
                    change.kind === "call" ? live.answer(change.id, null) : setChanging(key)
                  }
                >
                  <PenIcon className="size-3" aria-hidden="true" />
                  Change
                </button>
              ) : null}
            </li>
          ),
        )}
      </ul>
    </StopLine>
  )
}

/** The plan the person handed over, which this one was made from. */
export function OriginalLine({
  task,
  api,
  agreement,
}: {
  task: TaskDetail
  api: Api | undefined
  /** The Plan as written, whose citations jump into the original. */
  agreement: string
}) {
  const { original } = task
  if (!original) return null
  return (
    <StopLine
      icon={FileTextIcon}
      words={original.shared ? "The plan you were sent" : "Your original plan"}
      title={original.intact ? "Kept exactly as given" : "Changed since it was handed over"}
      testId="original-line"
    >
      <OriginalPlan task={task} api={api} agreement={agreement} />
    </StopLine>
  )
}

/** What the agent changed in the Plan since the approval, each with its reason. */
export function AmendsLine({ amends }: { amends: readonly PlanAmend[] }) {
  if (amends.length === 0) return null
  return (
    <StopLine
      icon={PenLineIcon}
      words="Changed after your approval"
      count={amends.length}
      title={amends.at(-1)?.note}
      testId="changed-after-approval"
    >
      <ul className="stop-decided">
        {amends.map(({ at, note }) => (
          <li key={`${at}:${note}`} className="stop-decided-row">
            <InlineMarkdown text={note} />
            <time className="stop-dim" dateTime={new Date(at).toISOString()}>
              {hhmm(at)}
            </time>
          </li>
        ))}
      </ul>
    </StopLine>
  )
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1)

/** Second opinion: who read it and what came of it; a click shows each finding with its answer. */
export function SecondOpinionLine({
  review,
  before,
  working,
  running,
}: {
  review: ReviewView | null
  /** The document changed after the review settled. */
  before: boolean
  working: boolean
  running: boolean | undefined
}) {
  if (review === null) return null
  const words = running
    ? "Second opinion is reading it"
    : sentence(reviewMeta(review, before) ?? "Second opinion")
  return (
    <StopLine icon={ScanSearchIcon} words={words} title="Second opinion" testId="second-opinion">
      <ReviewBlock review={review} working={working} running={running} expanded />
    </StopLine>
  )
}

/** What Edit kept for the decision is written for the agent; the page itself shows the person their words. */
function CommentWords({ comment: { remark } }: { comment: Comment }) {
  const texts = textsChanged(remark)
  if (texts === null) return <span>{remark}</span>
  return (
    <span title={remark}>
      You edited {texts} {texts === 1 ? "passage" : "passages"}.
    </span>
  )
}

/** The comments the agent has not answered yet, each with its place on the page as it is now. */
export function CommentsLine({
  comments,
  held,
  place,
  onJump,
  onRemove,
}: {
  comments: readonly Comment[]
  /** They wait for the person's decision; at any other stop the agent has them already. */
  held: boolean
  place: (comment: Comment) => CommentPlace
  onJump: (top: number) => void
  onRemove: (id: string) => void
}) {
  if (comments.length === 0) return null
  return (
    <StopLine
      icon={MessageSquareReplyIcon}
      words={comments.length === 1 ? "Your comment" : "Your comments"}
      count={comments.length}
      title={held ? "Sent with your decision" : "Sent to the agent"}
      testId="stop-comments"
    >
      <ol className="stop-comments">
        {comments.map((comment, at) => {
          const { words, top, gone } = place(comment)
          return (
            <li key={comment.id}>
              <span className="stop-comment-n" aria-hidden="true">
                {at + 1}
              </span>
              <span className="stop-comment-words">
                {top === null ? (
                  <small>
                    {words}
                    {gone ? " · this place is gone from the page" : ""}
                  </small>
                ) : (
                  <button type="button" className="q-link" onClick={() => onJump(top)}>
                    {words}
                  </button>
                )}
                <CommentWords comment={comment} />
              </span>
              <button
                type="button"
                className="q-btn quiet xs"
                aria-label={`Remove comment ${at + 1}`}
                title="Remove"
                onClick={() => onRemove(comment.id)}
              >
                <Trash2Icon className="size-3" aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ol>
    </StopLine>
  )
}

/** What the page does not show yet: code that moved after it was drawn, or a change after the approval. */
export function ageWords(
  page: Pick<StopPage, "older" | "changedSinceApproval">,
  drawing: boolean,
): string | null {
  if (page.changedSinceApproval) return "This page changed since your approval."
  if (page.older === null) return null
  const files = page.older.length === 1 ? "1 file" : `${page.older.length} files`
  return drawing
    ? `This page is older than the code: ${files} changed since. It is being drawn again.`
    : `This page is older than the code: ${files} changed since.`
}

export function QuietLine({
  words,
  action,
}: {
  words: string
  action?: { label: string; run: () => void } | undefined
}) {
  return (
    <p className="stop-quiet" role="status" data-testid="stop-quiet">
      <HistoryIcon className="size-3.5" aria-hidden="true" />
      <span>{words}</span>
      {action !== undefined ? (
        <button type="button" className="q-btn sm" onClick={action.run}>
          {action.label}
        </button>
      ) : null}
    </p>
  )
}
