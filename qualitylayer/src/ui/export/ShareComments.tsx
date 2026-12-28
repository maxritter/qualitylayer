// Which comments go along with a shared page: the person's own open ones, shown as they leave, and
// those that stay here.

import { MessageSquareOffIcon, MessagesSquareIcon, TriangleAlertIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { SharedComment, ShareState } from "../../core/share/types.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { commentPlace, commentsWords } from "../share-words.ts"
import type { CardLink } from "./use-share-link.ts"

function CommentFold({
  comments,
  head,
  open = false,
}: {
  comments: readonly SharedComment[]
  head: ReactNode
  open?: boolean
}) {
  return (
    <Disclosure
      open={open}
      className="q-share-came"
      head={
        <>
          <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
          {head}
        </>
      }
    >
      <ul>
        {comments.map((comment, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is read once and never reordered
          <li key={at}>
            {commentPlace(comment) ? <b>{commentPlace(comment)}</b> : null}
            {comment.remark}
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}

/** The page is somebody else's: the open comments that came with it stay here. */
export function CameWith({ comments }: { comments: readonly SharedComment[] }) {
  if (comments.length === 0) return null
  const what = comments.length === 1 ? "comment" : "comments"
  return (
    <CommentFold comments={comments} head={`${comments.length} received ${what} · not included`} />
  )
}

function Stale({ count }: { count: number }) {
  if (count === 0) return null
  const words =
    count === 1
      ? "1 comment is about removed text and stays here"
      : `${count} comments are about removed text and stay here`
  return (
    <p className="q-share-row" data-testid="share-stale">
      <MessageSquareOffIcon aria-hidden="true" />
      <span>{words}</span>
    </p>
  )
}

/** The open comments go along unless the person leaves them out; the fold shows each as it leaves. */
export function CommentsChoice({
  state,
  choices,
  busy = false,
  changed = false,
}: {
  state: ShareState | null
  choices: CardLink["choices"]
  busy?: boolean
  /** They are others than those the person saw before: shown open, and said. */
  changed?: boolean
}) {
  if (state === null) return null
  const { comments, staleComments } = state
  const on = choices.comments
  return (
    <>
      {changed ? (
        <p className="q-export-warning" role="alert">
          <TriangleAlertIcon aria-hidden="true" />
          <span>Your comments changed. Look again before you share.</span>
        </p>
      ) : null}
      {comments.length > 0 ? (
        <label className="q-share-check">
          <input
            type="checkbox"
            checked={on}
            disabled={busy}
            onChange={(event) => choices.setComments(event.target.checked)}
          />
          <span>
            Include {commentsWords(comments.length)}
            <small>{on ? "Readers see them on the page" : "They stay here"}</small>
          </span>
        </label>
      ) : null}
      {on && comments.length > 0 ? (
        <CommentFold
          key={String(changed)}
          comments={comments}
          head="See what goes along"
          open={changed}
        />
      ) : null}
      <Stale count={staleComments} />
    </>
  )
}
