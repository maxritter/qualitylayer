// Earlier feedback, read-only (App Model: Files · earlier feedback). Before the quick field, remarks
// were threads on the task's documents, artifacts and code lines; they are kept, never deleted, and
// listed here folded: where each was, the quoted words, the remark and the agent's answer. Nothing
// here sends, replies, resolves or changes an approval.

import { MessagesSquareIcon } from "lucide-react"
import type { TaskDetail } from "../../api.ts"
import { Disclosure } from "../../kit/Fold.tsx"

type Comment = TaskDetail["comments"][number]

const when = (at: number) =>
  new Date(at).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })

/** A remark the person wrote: an answer picked on an item without words is not feedback. */
const said = (c: Comment) => c.remark.trim() !== "" && c.immediate !== true

const placeOf = ({ anchor, build, doc }: Comment) => {
  const line = anchor?.line ?? build?.line
  const file = (anchor?.file ?? build?.id ?? doc).replace(/^.*\//, "")
  return line === undefined ? file : `${file}:${line}`
}

export function FilesFeedbackHistory({ task }: { task: Pick<TaskDetail, "comments"> }) {
  const earlier = task.comments.filter(said).sort((a, b) => a.created - b.created)
  if (earlier.length === 0) return null
  return (
    <section aria-label="Earlier feedback" data-testid="files-feedback-history">
      <Disclosure
        head={
          <span className="ir-history-head">
            <MessagesSquareIcon size={13} aria-hidden="true" />
            Earlier feedback
            <small>{earlier.length}</small>
          </span>
        }
      >
        <ol className="ir-history">
          {earlier.map((c) => (
            <li key={c.id}>
              <div className="ir-history-where">
                <b>{placeOf(c)}</b>
                <time dateTime={new Date(c.created).toISOString()}>{when(c.created)}</time>
              </div>
              {c.quote ? <q>{c.quote}</q> : null}
              <p>{c.remark}</p>
              {c.answer ? (
                <p className="ir-history-answer">
                  <span>Agent</span> {c.answer}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </Disclosure>
    </section>
  )
}
