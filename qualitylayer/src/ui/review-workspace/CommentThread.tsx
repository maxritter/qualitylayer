// A comment under its line of the code: the person's own, with where it stands (it waits for the
// decision, the agent has it, or what the agent answered), or one a pull request review drafted for
// them, ready to copy to that line. Nothing is posted in their name.

import { CopyIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import type { Comment } from "../../core/gate/comments.ts"
import { writeClipboardText } from "../clipboard.ts"
import { MarkdownPreview } from "../shell/MarkdownPreview.tsx"
import type { Draft } from "../steps/factory/review-drafts.ts"

function standing(comment: Comment, waits: boolean): string {
  if (waits) return "goes with your decision"
  if (comment.answer !== undefined || comment.resolved !== undefined) return "done"
  return comment.pickedAt !== undefined ? "the agent has it" : "sent"
}

const linesOf = ({ build, anchor }: Comment): string => {
  const line = build?.line ?? anchor?.line
  return build?.end !== undefined ? `lines ${line}–${build.end}` : `line ${line}`
}

export function CommentThread({
  comment,
  waits,
  onRemove,
}: {
  comment: Comment
  waits: boolean
  onRemove?: (id: string) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    setBusy(true)
    try {
      await onRemove?.(comment.id)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The comment was not removed.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rw-thread" data-testid="comment-thread">
      <div className="who">
        {comment.author ?? "You"} · {linesOf(comment)}
        <span className="rw-ftag">{standing(comment, waits)}</span>
      </div>
      <p>{comment.remark}</p>
      {comment.answer ? <p className="rw-fdim">{comment.answer}</p> : null}
      {waits && onRemove !== undefined && comment.source === undefined ? (
        <div className="acts">
          <button type="button" className="q-link" disabled={busy} onClick={() => void remove()}>
            Remove
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function DraftThread({ draft }: { draft: Draft }) {
  const copy = async () => {
    if (await writeClipboardText(draft.body).catch(() => false)) toast.success("Comment copied")
    else toast.error("Your browser did not allow copying. Select the text instead.")
  }
  return (
    <div className="rw-thread" data-testid="draft-thread">
      <div className="who">
        {draft.title || "Drafted comment"}
        <span className="rw-ftag">not posted</span>
      </div>
      <MarkdownPreview text={draft.body} />
      <div className="acts">
        <button type="button" className="q-link" onClick={() => void copy()}>
          <CopyIcon size={13} aria-hidden="true" /> Copy
        </button>
      </div>
    </div>
  )
}
