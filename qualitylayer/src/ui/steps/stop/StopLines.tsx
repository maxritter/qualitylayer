// What a stop has to say beside its facts: a row each under the page (BehindPage.tsx), opening what is
// behind it, one at a time. One with nothing behind it is not there. Only words that were never sent
// stand in the task's first row.

import type { LucideIcon } from "lucide-react"
import {
  FileTextIcon,
  HistoryIcon,
  MessageSquareIcon,
  MessageSquareReplyIcon,
  PenIcon,
  PenLineIcon,
  ScanSearchIcon,
  Trash2Icon,
  UserCheckIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { AGENT_NAMES } from "../../../core/agents/ids.ts"
import { textsChanged } from "../../../core/artifact/page-changes.ts"
import type { Comment } from "../../../core/gate/comments.ts"
import type { StopPage } from "../../../core/stop/types.ts"
import { OriginalPlan } from "../../adoption/AdoptedPages.tsx"
import type { Api, TaskDetail } from "../../api.ts"
import { editCount } from "../../artifact/edit/edit-notes.ts"
import { ChangeCard } from "../../FocusQuestion.tsx"
import { hhmm } from "../../focus-question-model.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { BarFact } from "../../shell/bar-slots.tsx"
import { MarkdownPreview } from "../../shell/MarkdownPreview.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { type ReviewView, reviewMeta } from "../plan/plan-reviews.ts"
import { ReviewBlock } from "../plan/ReviewBlock.tsx"
import type { DecidedRow } from "./decided-rows.ts"
import type { CommentPlace } from "./page-comments.ts"
import type { PlanAmend } from "./plan-amends.ts"

/** Their order in the row, after what the records say of the result (StopFactsLine). */
const RANK = {
  "second-opinion": 30,
  "changed-after-approval": 32,
  "document-revisions": 34,
  "decided-with-you": 40,
  "stop-screens": 50,
  "stop-comments": 60,
  "original-line": 70,
}

export function StopLine({
  icon,
  words,
  count,
  title,
  testId,
  wide = false,
  children,
}: {
  icon: LucideIcon
  words: string
  /** Said first, in full ink. */
  count?: number
  /** The rest of the sentence, as its tooltip. */
  title?: string | undefined
  /** Its name in the row, and its test id. */
  testId: keyof typeof RANK
  /** What it holds stands side by side and wants the room there is. */
  wide?: boolean
  children: ReactNode
}) {
  return (
    <BarFact
      id={testId}
      rank={RANK[testId]}
      icon={icon}
      strong={count === undefined ? undefined : String(count)}
      words={words}
      title={title}
      behind
    >
      <div className="stop-panel" data-testid={testId} data-wide={wide || undefined}>
        {children}
      </div>
    </BarFact>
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
  live: Pick<StepLive, "question"> | undefined
}) {
  const [changing, setChanging] = useState<string | null>(null)
  if (rows.length === 0) return null
  return (
    <StopLine
      icon={UserCheckIcon}
      words="decided with you"
      count={rows.length}
      testId="decided-with-you"
    >
      <ul className="stop-decided">
        {rows.map(({ key, question, answer, change }) =>
          changing === key && change !== undefined && live !== undefined ? (
            <li key={key}>
              <ChangeCard
                taskId={taskId}
                last={change}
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
                  onClick={() => setChanging(key)}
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

/** What the agent changed in the Plan that the person has not seen, each with its reason or their words for it. */
export function AmendsLine({ amends }: { amends: readonly PlanAmend[] }) {
  if (amends.length === 0) return null
  return (
    <StopLine
      icon={PenLineIcon}
      words={
        amends.every(({ asked }) => asked !== undefined)
          ? "changed as you asked"
          : "changed after the review"
      }
      count={amends.length}
      title={amends.at(-1)?.note}
      testId="changed-after-approval"
    >
      <ul className="stop-decided">
        {amends.map(({ at, note, asked }) => (
          <li key={`${at}:${note}`} className="stop-decided-row">
            <span>
              {asked === undefined ? null : (
                <span className="stop-dim block">You wrote “{asked}”</span>
              )}
              <InlineMarkdown text={note} />
            </span>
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

/** "Antigravity did not", or how many when there are more; each reason begins with its agent's name. */
function didNot(without: readonly string[]): string {
  if (without.length === 0) return ""
  const [why = ""] = without.length === 1 ? without : []
  const name = Object.values(AGENT_NAMES).find((each) => why.startsWith(each))
  return ` · ${name ?? without.length} did not`
}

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
  const { without = [] } = review
  const words = running
    ? "Second opinion is reading it"
    : `${sentence(reviewMeta(review, before) ?? "Second opinion")}${didNot(without)}`
  return (
    <StopLine icon={ScanSearchIcon} words={words} title="Second opinion" testId="second-opinion">
      {without.map((why) => (
        <p key={why} className="stop-dim">
          {why}
        </p>
      ))}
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
      words={comments.length === 1 ? "comment of yours" : "comments of yours"}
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

/** Comments of the Plan's page that its agent has not got: Edit has them. */
export function UnsentLine({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count === 0) return null
  return (
    <BarFact
      id="unsent-comments"
      rank={1}
      icon={MessageSquareIcon}
      strong={editCount(0, count)}
      words="not sent"
      tone="warn"
      title="Open Edit to send or remove them"
      onOpen={onOpen}
    />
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
