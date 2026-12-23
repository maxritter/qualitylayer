// The code review section (Workflow model, Verify): viewed progress bar, secondary Review the code
// button (Approve stays the sole primary CTA), and the deterministic ordered Change Stack of slices
// jumping straight into ReviewWorkspace scoped to that slice.

import { CheckIcon, ChevronDownIcon, FileDiffIcon, FileQuestionMarkIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { isGeneratedPath } from "../../../core/review/generated.ts"
import type { WalkFile, WalkSlice, Walkthrough } from "../../../core/review/walkthrough.ts"
import type { Query } from "../../hooks.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { openReviewWorkspace, useCodeSummary } from "../../review-workspace/open.ts"
import { stripInlineCode } from "../../step-page/graph-edges.tsx"
import { rowsOf, UNTRACED_TITLE, UNTRACED_WHY } from "../../timeline/Walkthrough.tsx"

const SHOW_SLICES = 6

const stampOf = (f: WalkFile) => f.stamp ?? `${f.additions}-${f.deletions}`

function readViewedMarks(taskId: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(`ql:review-viewed:${taskId}`) ?? "{}") as Record<
      string,
      string
    >
  } catch {
    return {}
  }
}

function generatedCountOf(walk: Walkthrough | null): number {
  if (walk === null) return 0
  return new Set(
    rowsOf(walk).flatMap((entry) =>
      entry.files.filter((file) => isGeneratedPath(file.path)).map((file) => file.path),
    ),
  ).size
}

function SliceMeta({ slice, readable }: { slice: WalkSlice; readable: readonly WalkFile[] }) {
  if (readable.length === 0) {
    const count = slice.tasks.length
    return (
      <span className="rvw-stack-meta">
        <span>{count === 1 ? "1 task" : `${count} tasks`}</span>
      </span>
    )
  }
  const add = slice.additions ?? 0
  const del = slice.deletions ?? 0
  return (
    <span className="rvw-stack-meta">
      <span>{readable.length === 1 ? "1 file" : `${readable.length} files`}</span>
      {add > 0 ? <span className="plus">+{add}</span> : null}
      {del > 0 ? <span className="minus">−{del}</span> : null}
    </span>
  )
}

function comparisonText(text: string) {
  const value = stripInlineCode(text).trim().replace(/\s+/g, " ").toLowerCase()
  let end = value.length
  while (end > 0 && ".!?".includes(value.charAt(end - 1))) end--
  return value.slice(0, end)
}

/** One group of changed files: its number or mark, what it is and how much it holds. */
function StackRow({
  testId,
  name,
  mark,
  done,
  title,
  summary,
  meta,
  onOpen,
}: {
  testId: string
  name: string
  mark: ReactNode
  done: boolean
  title: string
  summary: string
  meta: ReactNode
  onOpen: () => void
}) {
  return (
    <li>
      <button
        type="button"
        className={`rvw-stack-row${done ? " viewed" : ""}`}
        data-testid={testId}
        onClick={onOpen}
      >
        <span className={`rvw-stack-num${done ? " done" : ""}`} aria-hidden="true">
          {done ? <CheckIcon className="size-3" strokeWidth={2.5} /> : mark}
        </span>
        <span className="sr-only">
          {name}
          {done ? ", viewed" : ""}:{" "}
        </span>
        <span className="rvw-stack-body">
          <span className="rvw-stack-title">
            <b>
              <InlineMarkdown text={title} />
            </b>
          </span>
          {summary !== "" ? <span className="rvw-stack-sum">{summary}</span> : null}
        </span>
        {meta}
      </button>
    </li>
  )
}

function ChangeStackRow({
  taskId,
  slice,
  walkthrough,
  isFileViewed,
}: {
  taskId: string
  slice: WalkSlice
  walkthrough: Walkthrough | null
  isFileViewed: (file: WalkFile) => boolean
}) {
  const readable = slice.files.filter((f) => !isGeneratedPath(f.path))
  const done = readable.length > 0 && readable.every(isFileViewed)
  const summary = stripInlineCode(slice.summary).trim()
  const showSummary = summary !== "" && comparisonText(summary) !== comparisonText(slice.title)
  return (
    <StackRow
      testId={`review-stack-slice-${slice.n}`}
      name={`Group ${slice.n}`}
      mark={slice.n}
      done={done}
      title={slice.title}
      summary={showSummary ? summary : ""}
      meta={<SliceMeta slice={slice} readable={readable} />}
      onOpen={() =>
        openReviewWorkspace(taskId, {
          walkthrough,
          slice: slice.n,
          file: readable[0]?.path ?? null,
        })
      }
    />
  )
}

/** The checkout's changed files no record names, after the slices: shown, and never called the task's. */
function UntracedRow({
  taskId,
  walkthrough,
  isFileViewed,
}: {
  taskId: string
  walkthrough: Walkthrough
  isFileViewed: (file: WalkFile) => boolean
}) {
  const readable = (walkthrough.untraced ?? []).filter((f) => !isGeneratedPath(f.path))
  if (readable.length === 0) return null
  return (
    <StackRow
      testId="review-stack-untraced"
      name="Other files"
      mark={<FileQuestionMarkIcon className="size-3" />}
      done={readable.every(isFileViewed)}
      title={UNTRACED_TITLE}
      summary={UNTRACED_WHY}
      meta={
        <span className="rvw-stack-meta">
          <span>{readable.length === 1 ? "1 file" : `${readable.length} files`}</span>
        </span>
      }
      onOpen={() => openReviewWorkspace(taskId, { walkthrough, file: readable[0]?.path ?? null })}
    />
  )
}

function CodeNotice({ taskId, view }: { taskId: string; view: Query<Walkthrough | null> }) {
  if (view.data === null) {
    return (
      <p role={view.error ? "alert" : "status"}>
        {view.error
          ? `The change could not be read. ${view.error.message} `
          : view.loading
            ? "Reading the change…"
            : "File count is not available."}
        {view.error ? (
          <button type="button" className="q-link" onClick={view.reload}>
            Try again
          </button>
        ) : null}
      </p>
    )
  }
  if (!view.data.counted) {
    return (
      <p>
        File count is not available.{" "}
        <button
          type="button"
          className="q-link"
          onClick={() => openReviewWorkspace(taskId, { walkthrough: view.data })}
        >
          Review the code
        </button>
      </p>
    )
  }
  return null
}

function CodeSummaryBar({
  taskId,
  summary,
  walkthrough,
  generated,
}: {
  taskId: string
  summary: NonNullable<ReturnType<typeof useCodeSummary>>
  walkthrough: Walkthrough | null
  generated: number
}) {
  const commentLabel =
    summary.comments > 0
      ? ` · ${summary.comments === 1 ? "1 comment" : `${summary.comments} comments`}`
      : ""
  if (summary.files === 0 && generated === 0 && !walkthrough?.changeScope?.pending.length)
    return (
      <div className="review-code-entry" data-testid="review-code-row">
        <FileDiffIcon className="review-code-icon" aria-hidden="true" />
        <b>No changed files{commentLabel}</b>
      </div>
    )
  const progressPct = `${Math.min(100, (summary.read / Math.max(1, summary.files)) * 100)}%`
  return (
    <div className="review-code-entry" data-testid="review-code-row">
      <FileDiffIcon className="review-code-icon" aria-hidden="true" />
      <b>
        {summary.read} of {summary.files} viewed{commentLabel}
      </b>
      <div
        className="review-code-progress"
        role="progressbar"
        aria-label="Code files viewed"
        aria-valuemin={0}
        aria-valuemax={summary.files}
        aria-valuenow={summary.read}
      >
        <span style={{ width: progressPct }} />
      </div>
      {generated > 0 ? <span className="review-code-generated">+{generated} generated</span> : null}
      <button
        type="button"
        className="q-btn"
        onClick={() => openReviewWorkspace(taskId, { walkthrough })}
      >
        <FileDiffIcon className="size-3.5" aria-hidden="true" />
        Review the code
      </button>
    </div>
  )
}

export function CodeRow({ taskId, view }: { taskId: string; view: Query<Walkthrough | null> }) {
  const summary = useCodeSummary(taskId)
  const [expanded, setExpanded] = useState(false)
  const walk = view.data
  const viewedMarks = walk !== null ? readViewedMarks(taskId) : {}
  const isFileViewed = (file: WalkFile) =>
    viewedMarks[file.path] !== undefined && viewedMarks[file.path] === stampOf(file)
  const generated = generatedCountOf(walk)
  const slices = walk?.counted ? walk.slices : []
  const shownSlices =
    expanded || slices.length <= SHOW_SLICES ? slices : slices.slice(0, SHOW_SLICES)

  return (
    <section className="review-final-code" aria-label="Code review">
      {summary !== null ? (
        <CodeSummaryBar
          walkthrough={walk}
          taskId={taskId}
          summary={summary}
          generated={generated}
        />
      ) : null}
      {shownSlices.length > 0 || walk?.untraced?.length ? (
        <ol className="rvw-stack" aria-label="Changed files" data-testid="review-change-stack">
          {shownSlices.map((slice) => (
            <ChangeStackRow
              key={slice.n}
              taskId={taskId}
              walkthrough={walk}
              slice={slice}
              isFileViewed={isFileViewed}
            />
          ))}
          {walk ? (
            <UntracedRow taskId={taskId} walkthrough={walk} isFileViewed={isFileViewed} />
          ) : null}
        </ol>
      ) : null}
      {slices.length > SHOW_SLICES ? (
        <button
          type="button"
          className="q-link rvw-stack-more"
          onClick={() => setExpanded((open) => !open)}
        >
          <ChevronDownIcon
            className={`size-3.5${expanded ? " rotate-180" : ""}`}
            aria-hidden="true"
          />
          {expanded ? "Show fewer" : `Show all ${slices.length} change groups`}
        </button>
      ) : null}
      <CodeNotice taskId={taskId} view={view} />
    </section>
  )
}
