// The Files tab opens with the checkout: its branch and pull request, View changes (the code viewer at
// its first file, the same one a file row opens) and Open in the editor the person chose, then what
// the build changed (each file with its mark and counts).
// Counts read "+N" in the muted colour and "−N" in red; a file nobody counted says it is a large file.

import {
  CircleCheckIcon,
  CircleXIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitPullRequestIcon,
} from "lucide-react"
import { type RefObject, useEffect, useRef, useState } from "react"
import type { Editor } from "../../core/config-values.ts"
import type { Api, TaskDetail } from "../api.ts"
import { useQuery } from "../hooks.ts"
import { FileIcon } from "../kit/marks/index.ts"
import { offersHostActions } from "../machines/framed.ts"
import { PULL_REQUEST_VIEW } from "../model-core.ts"
import { openReviewWorkspace, publishCodeSummary } from "../review-workspace/open.ts"
import { branchOf, type PrFacts, prFacts } from "../sidebar/row-facts.ts"
import { hasPullRequestPage } from "../steps/verify/pull-request-view.ts"
import { plural } from "../timeline/parts.tsx"
import { type ChangeRow, type ChangeSummary, splitPath, summarizeChanges } from "./changes-card.ts"
import { openInEditor, useEditor } from "./editor.ts"
import { OpenIn } from "./OpenIn.tsx"
import "./files.css"

/** Files shown before "Show all". */
const FIRST = 3

type CardApi = Pick<Api, "changes" | "config" | "putConfig" | "openIn">

/** Whether an `Api` can draw the card: a stub that serves no change has none. */
export const hasCardApi = <A extends Partial<CardApi>>(api: A | undefined): api is A & CardApi =>
  api?.changes !== undefined &&
  api.config !== undefined &&
  api.putConfig !== undefined &&
  api.openIn !== undefined

function PrMark({ state }: { state: PrFacts["state"] }) {
  if (state === "pass") return <CircleCheckIcon className="size-[11px]" aria-hidden="true" />
  if (state === "fail") return <CircleXIcon className="size-[11px]" aria-hidden="true" />
  return state === "run" ? <i className="chg-dot" aria-hidden="true" /> : null
}

function PullRequestNote({ url, pr }: { url: string; pr: PrFacts }) {
  const words = pr.title.replace(/^Pull request #\d+ · /, "")
  return (
    <span className={`chg-pr ${pr.state}`} title={pr.title} data-testid="card-pull-request">
      <span className="chg-dim">·</span>
      <GitPullRequestIcon className="size-3" aria-hidden="true" />
      {/^https?:\/\//.test(url) ? (
        <a href={url} target="_blank" rel="noreferrer" className="chg-pr-link">
          #{pr.number}
        </a>
      ) : (
        <span>#{pr.number}</span>
      )}
      <PrMark state={pr.state} />
      <span className="chg-dim">· {words}</span>
    </span>
  )
}

/** The pull request as a line of the card: where it stands, opening the page that reads it. */
function PullRequestLine({ task, onOpen }: { task: TaskDetail; onOpen: () => void }) {
  const pr = prFacts(task)
  const words = pr?.title.replace(/^Pull request #\d+ · /, "")
  return (
    <button
      type="button"
      className="chg-changes chg-request"
      data-testid="card-pull-request-page"
      onClick={onOpen}
    >
      <GitPullRequestIcon size={13} aria-hidden="true" />
      <span>Pull request{pr !== null ? ` #${pr.number}` : ""}</span>
      <span className="chg-sp" />
      <span className={`chg-pr ${pr?.state ?? ""}`}>
        {pr !== null ? <PrMark state={pr.state} /> : null}
        {words ?? (task.pullRequest !== undefined ? "opening" : "not sent yet")}
      </span>
    </button>
  )
}

function BranchRow({
  task,
  noted,
  editor,
  onView,
  onOpen,
  onChoose,
}: {
  task: Pick<TaskDetail, "branch" | "pullRequest">
  /** The pull request has a line of its own below. */
  noted: boolean
  editor: Editor
  /** The code viewer at its first file; absent while there is nothing to view. */
  onView: (() => void) | undefined
  onOpen: () => void
  onChoose: (editor: Editor) => void
}) {
  const branch = branchOf(task)
  const pr = prFacts(task)
  return (
    <div className="chg-row">
      <GitBranchIcon className="chg-ic" size={13} aria-hidden="true" />
      {branch !== null ? (
        <span className="chg-br" title={`Branch ${branch}`} data-testid="card-branch">
          {branch}
        </span>
      ) : (
        <span className="chg-dim">No branch yet</span>
      )}
      {noted ? null : pr !== null ? (
        <PullRequestNote url={task.pullRequest?.url ?? ""} pr={pr} />
      ) : (
        <span className="chg-dim chg-nopr" title="No pull request yet">
          · no pull request yet
        </span>
      )}
      <span className="chg-sp" />
      {onView !== undefined ? (
        <button
          type="button"
          className="chg-view"
          data-testid="card-view-changes"
          title="View the changes in the code viewer"
          aria-label="View changes"
          onClick={onView}
        >
          <FileDiffIcon size={14} aria-hidden="true" />
          <span className="chg-view-label">View changes</span>
        </button>
      ) : null}
      {offersHostActions() ? <OpenIn editor={editor} onOpen={onOpen} onChoose={onChoose} /> : null}
    </div>
  )
}

function Counts({ row }: { row: ChangeRow }) {
  if (row.unmeasured) return null
  if (row.added === null) return <span className="chg-dim chg-large">large file</span>
  return (
    <>
      <span className="chg-add">+{row.added}</span>
      <span className="chg-del">
        {row.removed !== null && row.removed > 0 ? `−${row.removed}` : ""}
      </span>
    </>
  )
}

function ChangeFile({ row, onReview }: { row: ChangeRow; onReview: (file: string) => void }) {
  const { dir, name } = splitPath(row.path)
  return (
    <li>
      <button
        type="button"
        title={row.path}
        aria-label={`Review ${row.path}`}
        onClick={() => onReview(row.path)}
      >
        <FileIcon path={row.path} size={13} />
        <span className="chg-path">
          <span className="chg-dir">{dir}</span>
          <span className="chg-name">{name}</span>
        </span>
        <Counts row={row} />
      </button>
    </li>
  )
}

/** The totals line and the first files; the rest are one click away. */
function ChangeList({
  summary,
  onReview,
}: {
  summary: ChangeSummary
  onReview: (file: string | null) => void
}) {
  const [showAll, setShowAll] = useState(false)
  const rows = showAll ? summary.rows : summary.rows.slice(0, FIRST)
  return (
    <>
      <button
        type="button"
        className="chg-changes"
        data-testid="changes-line"
        onClick={() => onReview(null)}
      >
        <span>View {plural(summary.rows.length, "changed file")}</span>
        {summary.added > 0 ? <span className="chg-add">+{summary.added}</span> : null}
        {summary.removed > 0 ? <span className="chg-del">−{summary.removed}</span> : null}
        <span className="chg-sp" />
      </button>
      <ul className="chg-files">
        {rows.map((row) => (
          <ChangeFile key={row.path} row={row} onReview={onReview} />
        ))}
      </ul>
      {summary.rows.length > FIRST ? (
        <button
          type="button"
          className="chg-lnk chg-more"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? "Show fewer" : `Show all ${summary.rows.length} files`}
        </button>
      ) : null}
    </>
  )
}

/** What the card says of the changes: that they are read, could not be, are none, or the list. */
function ChangesBody({
  summary,
  unreadable,
  onRetry,
  onReview,
}: {
  summary: ChangeSummary | null
  unreadable: boolean
  onRetry: () => void
  onReview: (file: string | null) => void
}) {
  if (unreadable)
    return (
      <p className="chg-note" role="alert">
        The changes could not be read.{" "}
        <button type="button" className="chg-lnk" onClick={onRetry}>
          Try again
        </button>
      </p>
    )
  if (summary === null)
    return (
      <p className="chg-changes chg-dim" role="status">
        Reading the changes…
      </p>
    )
  if (summary.rows.length === 0)
    return (
      <p className="chg-changes chg-dim" data-testid="changes-clean">
        No changes yet
      </p>
    )
  return <ChangeList summary={summary} onReview={onReview} />
}

/**
 * Whether the card is on screen: a Files tab that is not the one in view, or a closed sidebar, is not
 * read again while the task changes. Without a way to tell, it is always on screen.
 */
function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [shown, setShown] = useState(true)
  useEffect(() => {
    const card = ref.current
    if (card === null || typeof IntersectionObserver === "undefined") return
    const watch = new IntersectionObserver((entries) =>
      setShown(entries.at(-1)?.isIntersecting === true),
    )
    watch.observe(card)
    return () => watch.disconnect()
  }, [ref])
  return shown
}

export function ChangesCard({
  task,
  api,
  version,
  onReview = (file) => openReviewWorkspace(task.id, file),
  onOpen,
}: {
  task: TaskDetail
  api: CardApi
  /** Read again when this changes; the files on screen stay until the new answer comes. */
  version: number
  /** Review the code, at one file or at the first. */
  onReview?: (file: string | null) => void
  /** Opens a view of the task; the pull request's line needs it. */
  onOpen?: ((view: string) => void) | undefined
}) {
  const card = useRef<HTMLElement>(null)
  // The version the card last saw while it was on screen: the read waits for the person to come back.
  const seen = useRef(version)
  const readVersion = useRef<number | null>(null)
  const onScreen = useOnScreen(card)
  if (onScreen) seen.current = version
  const readingVersion = seen.current
  const changes = useQuery(
    () =>
      api.changes(task.id, { preview: false }).then((data) => {
        readVersion.current = readingVersion
        return data
      }),
    [task.id, api, seen.current],
  )
  useEffect(() => {
    // The review page publishes its own summary of the code.
    const reviewing =
      task.stage === "shipped" || task.verifyMode === "yours" || task.verifyMode === "rechecking"
    if (!changes.data?.changeScope || reviewing) return
    const current =
      readVersion.current === version &&
      !changes.loading &&
      changes.error === null &&
      changes.data.error === undefined
    const files = current ? summarizeChanges(changes.data).rows.length : 0
    publishCodeSummary(
      current && files > 0 ? { taskId: task.id, files, read: 0, comments: 0 } : null,
    )
    return () => publishCodeSummary(null)
  }, [changes.data, changes.loading, changes.error, task.id, task.stage, task.verifyMode, version])
  const { editor, choose } = useEditor(api)
  const open = (place: Editor) => void openInEditor(api, task.id, place, ".")
  const summary = changes.data !== null ? summarizeChanges(changes.data) : null
  const readsPullRequest = onOpen !== undefined && hasPullRequestPage(task)
  const unreadable = changes.error !== null || changes.data?.error !== undefined
  return (
    <section
      ref={card}
      className="chg-card"
      aria-label="Branch and changes"
      data-testid="changes-card"
    >
      <BranchRow
        task={task}
        noted={readsPullRequest}
        editor={editor}
        onView={
          summary !== null && summary.rows.length > 0 && !unreadable
            ? () => onReview(null)
            : undefined
        }
        onOpen={() => open(editor)}
        onChoose={(place) => {
          void choose(place)
          open(place)
        }}
      />
      {readsPullRequest ? (
        <PullRequestLine task={task} onOpen={() => onOpen(PULL_REQUEST_VIEW)} />
      ) : null}
      <ChangesBody
        summary={summary}
        unreadable={unreadable}
        onRetry={changes.reload}
        onReview={onReview}
      />
    </section>
  )
}

/** The card for a task page whose `Api` can read the change; nothing for a stub that cannot. */
export function TaskChanges({
  task,
  api,
  version,
  onOpen,
}: {
  task: TaskDetail
  api: Partial<CardApi> | undefined
  version: number
  onOpen: (view: string) => void
}) {
  return hasCardApi(api) ? (
    <ChangesCard task={task} api={api} version={version} onOpen={onOpen} />
  ) : null
}
