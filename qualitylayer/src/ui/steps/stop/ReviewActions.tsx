// What a person can start from a finished review: fix what fails on their own change, and post the
// drafted comment on the pull request. Nothing here is approved, and nothing is posted or changed
// before they choose it.

import { CheckIcon, CopyIcon, MessageSquareIcon, SendIcon, WrenchIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { ReviewOnlyRecord } from "../../../core/review/review-only.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { sendQuickAsk } from "../../quick-ask/deliver.ts"

type Page = { task: TaskDetail; api: Api | undefined; reload: (() => void) | undefined }

const FIX_WORDS =
  "Fix all failing items in this review sequentially inside this single session on this branch (never spawn separate sessions per finding or on main): test first, as commits on this branch, pushing nothing. Then run the checks and a fresh reviewer again and save the review."

function PostComment({
  comment,
  onClose,
  ...page
}: { comment: NonNullable<ReviewOnlyRecord["comment"]>; onClose: () => void } & Page) {
  const [posted, setPosted] = useState(comment.posted)
  const [copied, setCopied] = useState(false)
  const [posting, setPosting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const post = async () => {
    if (page.api === undefined) return
    setPosting(true)
    setProblem(null)
    try {
      setPosted(await page.api.postReviewComment(page.task.id))
      page.reload?.()
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "The comment was not posted.")
    } finally {
      setPosting(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="stop-dialog flex flex-col sm:max-w-2xl"
        data-testid="review-comment"
      >
        <DialogTitle>Comment on the pull request</DialogTitle>
        <DialogDescription>
          {posted !== null
            ? "Posted on the pull request."
            : "Posted as you, with your own gh. Nothing is posted until you choose to."}
        </DialogDescription>
        <div className="stop-dialog-body">
          <pre className="stop-output">{comment.text}</pre>
          {problem !== null ? (
            <p role="alert" className="review-approval-error">
              {problem}
            </p>
          ) : null}
        </div>
        <div className="stop-dialog-actions">
          <button
            type="button"
            className="q-btn sm"
            onClick={() => {
              void navigator.clipboard?.writeText(comment.text)
              setCopied(true)
            }}
          >
            {copied ? (
              <CheckIcon className="size-3.5" aria-hidden="true" />
            ) : (
              <CopyIcon className="size-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy"}
          </button>
          {posted !== null ? (
            <a className="q-btn sm" href={posted} target="_blank" rel="noreferrer">
              Open on GitHub
            </a>
          ) : (
            <button
              type="button"
              className="q-btn sm primary"
              disabled={posting || page.api === undefined}
              onClick={() => void post()}
            >
              <SendIcon className="size-3.5" aria-hidden="true" />
              {posting ? "Posting…" : "Post comment"}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function FixWhatFails({ taskId, failing }: { taskId: string; failing: number }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle")
  const [problem, setProblem] = useState<string | null>(null)
  const start = async () => {
    setState("sending")
    setProblem(null)
    const result = await sendQuickAsk(taskId, {
      text: FIX_WORDS,
      files: [],
      id: crypto.randomUUID(),
    })
    setState(result.status === "failed" ? "idle" : "sent")
    if (result.status === "failed") setProblem(result.reason)
  }
  return (
    <>
      {problem !== null ? (
        <span role="alert" className="review-approval-error">
          {problem}
        </span>
      ) : null}
      <button
        type="button"
        className="q-btn sm primary"
        data-testid="review-fix"
        disabled={state !== "idle"}
        title="Fixes it test first, as commits on this branch, and runs the review again. Nothing is pushed."
        onClick={() => void start()}
      >
        <WrenchIcon className="size-3.5" aria-hidden="true" />
        {state === "sent"
          ? "Fixing…"
          : failing === 1
            ? "Fix what fails"
            : `Fix the ${failing} that fail`}
      </button>
    </>
  )
}

export function ReviewActions({
  record,
  ...page
}: { record: ReviewOnlyRecord } & Page): ReactElement {
  const [open, setOpen] = useState(false)
  const failing = record.findings.filter((finding) => finding.kind === "bug").length
  const { comment } = record
  return (
    <>
      {comment !== null ? (
        <button
          type="button"
          className="q-btn sm"
          data-testid="review-post"
          title={
            comment.posted !== null
              ? "The comment as it was posted"
              : "Read the comment, then post it"
          }
          onClick={() => setOpen(true)}
        >
          <MessageSquareIcon className="size-3.5" aria-hidden="true" />
          <span className="stop-word-last">
            {comment.posted !== null ? "Posted comment" : "Post comment"}
          </span>
        </button>
      ) : null}
      {record.mine && failing > 0 ? <FixWhatFails taskId={page.task.id} failing={failing} /> : null}
      {open && comment !== null ? (
        <PostComment comment={comment} onClose={() => setOpen(false)} {...page} />
      ) : null}
    </>
  )
}
