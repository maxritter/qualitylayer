import { ArrowDownIcon, ArrowUpIcon, CheckIcon, XIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { folderArtifactOf } from "../../core/artifact/format.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import { isPlaceOf, placeOfComment } from "../steps/stop/page-comments.ts"
import type { LocatedPlace } from "./ArtifactPageFrame.tsx"
import type { ArtifactCommentReview } from "./use-artifact-comment-review.ts"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import "./artifact-comments.css"

function CommentActions({
  thread,
  review,
}: {
  thread: CommentThread
  review: ArtifactCommentReview
}) {
  if (review.readOnly) return null
  const closed = thread.state === "resolved"
  const response = thread.comments[0]?.artifactResponse
  const canReopen = closed || (response && !response.reopened)
  return (
    <div className="ar-comment-actions">
      {closed ? null : (
        <button
          type="button"
          disabled={review.pending}
          onClick={() => void review.state(thread, false)}
        >
          Resolve
        </button>
      )}
      {canReopen ? (
        <button
          type="button"
          disabled={review.pending}
          onClick={() => void review.state(thread, true)}
        >
          {closed ? "Reopen" : "Reopen request"}
        </button>
      ) : null}
    </div>
  )
}

/** Where the agent answered it: the version, and the way there. */
function Handled({ thread, viewer }: { thread: CommentThread; viewer: ArtifactViewer }) {
  const response = thread.comments[0]?.artifactResponse
  if (!response || response.reopened) return null
  const version = viewer.versions.numberOf(response.revision)
  const see = (number: number) => {
    viewer.showVersion(number)
    viewer.review.visit(thread)
  }
  return (
    <div className="av-handled">
      <CheckIcon size={14} aria-hidden="true" />
      <span>{version ? `Handled in version ${version}` : "Handled"}</span>
      {version ? (
        <>
          <span aria-hidden="true">·</span>
          <button type="button" className="av-link" onClick={() => see(version)}>
            See it
          </button>
        </>
      ) : null}
    </div>
  )
}

function CommentCard({
  thread,
  num,
  viewer,
  located,
}: {
  thread: CommentThread
  num: number
  viewer: ArtifactViewer
  located: readonly LocatedPlace[]
}) {
  const root = thread.comments[0]
  if (!root) return null
  const { review, versions } = viewer
  const closed = thread.state === "resolved"
  const response = root.artifactResponse
  const selected = thread.id === review.selected
  const page = folderArtifactOf(thread.doc)?.page
  const place = placeOfComment(root, page === review.page ? located : [])
  const positioned = Boolean(root.spot?.section ?? root.spot?.target ?? root.spot?.quote)
  const missingPage = page !== undefined && !review.pageExists(page)
  const written = versions.numberOf(root.artifactRevision)
  const missing = missingPage || (positioned && place.gone)
  return (
    <article className="ar-comment-card" data-selected={selected} data-comment-id={thread.id}>
      <button
        type="button"
        className="ar-comment-heading"
        aria-current={selected ? "true" : undefined}
        onClick={() => review.visit(thread)}
      >
        <span className="ar-comment-number">{num}</span>
        <span>{root.remark}</span>
      </button>
      <div className="ar-comment-detail">
        <small title={root.artifactRevision}>
          {place.words}
          {written ? ` · written on version ${written}` : missing ? " · Target missing" : ""}
        </small>
        {response || root.answer ? <p>{response?.note ?? root.answer}</p> : null}
        <Handled thread={thread} viewer={viewer} />
        {closed ? <small>Resolved</small> : response?.reopened ? <small>Reopened</small> : null}
        <CommentActions thread={thread} review={review} />
      </div>
    </article>
  )
}

export function ArtifactCommentsPanel({
  viewer,
  located,
}: {
  viewer: ArtifactViewer
  located: readonly LocatedPlace[]
}) {
  const { review } = viewer
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!review.selected) return
    const row = list.current?.querySelector(`[data-comment-id="${CSS.escape(review.selected)}"]`)
    row?.scrollIntoView?.({ block: "nearest" })
  }, [review.selected])
  return (
    <aside className="ar-comments" aria-label="Artifact comments">
      <header className="ar-comments-header">
        <h2>Comments</h2>
        <div>
          <button
            type="button"
            title="Previous comment (K)"
            aria-label="Previous comment"
            disabled={review.stepping < 2}
            onClick={() => review.step(-1)}
          >
            <ArrowUpIcon size={16} />
          </button>
          <button
            type="button"
            title="Next comment (J)"
            aria-label="Next comment"
            disabled={review.stepping < 2}
            onClick={() => review.step(1)}
          >
            <ArrowDownIcon size={16} />
          </button>
          <button
            type="button"
            title="Close comments"
            aria-label="Close comments"
            onClick={review.close}
          >
            <XIcon size={17} />
          </button>
        </div>
      </header>
      <div ref={list} className="ar-comments-list">
        {review.loading ? <p role="status">Loading comments…</p> : null}
        {review.error ? (
          <p role="alert">
            {review.error}{" "}
            <button type="button" onClick={review.reload}>
              Try again
            </button>
          </p>
        ) : null}
        {!review.loading && !review.error && review.threads.length === 0 ? (
          <p>No comments yet.</p>
        ) : null}
        {review.threads.map((thread, index) => (
          <CommentCard
            key={thread.id}
            num={index + 1}
            thread={thread}
            viewer={viewer}
            located={located}
          />
        ))}
      </div>
    </aside>
  )
}

export function ArtifactCommentPins({
  threads,
  page,
  latest,
  located,
  scale,
  selected,
  reveal,
  onPick,
}: {
  threads: readonly CommentThread[]
  page: string | undefined
  latest: string | undefined
  located: readonly LocatedPlace[]
  scale: number
  selected: string | undefined
  reveal: () => void
  onPick(thread: CommentThread): void
}) {
  // Revealing the chosen pin can wait for the next page's layout before scrolling.
  useEffect(reveal)
  const stacked = new Map<string, number>()
  return (
    <div className="ar-comment-pins">
      {threads.flatMap((thread, index) => {
        const root = thread.comments[0]
        if (!root?.spot || thread.state !== "open" || folderArtifactOf(thread.doc)?.page !== page)
          return []
        const matches = located.filter((place) => isPlaceOf(place.key, thread.id))
        const points = matches.flatMap((place) =>
          place.how !== "gone" && !place.hidden
            ? [{ key: place.key, x: place.box.x + place.box.width, y: place.box.y }]
            : [],
        )
        const coordinate = root.spot.target === undefined && root.spot.quote === undefined
        const sameRevision = latest !== undefined && root.artifactRevision === latest
        if (!points.length && sameRevision && coordinate)
          points.push({ key: thread.id, x: root.spot.x, y: root.spot.y })
        return points.map(({ key, x, y }) => {
          const slot = `${Math.round(x * scale)}:${Math.round(y * scale)}`
          const offset = stacked.get(slot) ?? 0
          stacked.set(slot, offset + 1)
          return (
            <button
              key={key}
              type="button"
              className="ar-comment-pin"
              style={{
                left: `clamp(22px, ${x * scale - offset * 26}px, 100% - 22px)`,
                top: `clamp(22px, ${y * scale}px, 100% - 22px)`,
              }}
              aria-label={`Comment ${index + 1}`}
              aria-pressed={thread.id === selected}
              onClick={() => onPick(thread)}
            >
              <span className="ar-comment-number">{index + 1}</span>
            </button>
          )
        })
      })}
    </div>
  )
}
