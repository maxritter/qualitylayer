// Glance-level Implement Slices list (challenged by Opus 5.5 & Astra 6.3):
// authoritative 24 px numbered slice badges over 12 px task indicators, aligned single-slot
// trailing column, active-only default expansion preserving manual toggles.

import { CheckIcon, ChevronRightIcon, FileDiffIcon } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import { Disclosure } from "../../kit/Fold.tsx"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { jumpTo } from "../../step-page/jump.ts"
import { TaskCards } from "../../step-page/RecordDrawer.tsx"
import type { BoardSlice } from "../../step-page/state.ts"

const FOLD_DONE_PAST = 5

function Segments({ slice }: { slice: BoardSlice }) {
  const done = slice.segs.filter((g) => g === "d").length
  return (
    <span
      className="ib-segs"
      role="img"
      aria-label={`${done} of ${slice.tasks} tasks done${slice.status === "done" ? ", slice done" : ""}`}
    >
      {slice.segs.map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: one segment per task, in order
        <i key={i} className={g} />
      ))}
    </span>
  )
}

function defaultOpenSlices(slices: readonly BoardSlice[]): Set<number> {
  const running = slices.filter((slice) => slice.status === "run")
  if (running.length > 0) return new Set(running.map((slice) => slice.n))
  const firstPending = slices.find((slice) => slice.status !== "done")
  return firstPending ? new Set([firstPending.n]) : new Set()
}

function SliceRow({
  slice,
  open,
  onToggle,
  taskId,
}: {
  slice: BoardSlice
  open: boolean
  onToggle: () => void
  taskId?: string
}) {
  const expandable = slice.cards !== undefined && slice.cards.length > 0
  const canDiff = taskId !== undefined && slice.status === "done"
  const done = slice.status === "done"
  const filesLabel = slice.filesChanged
    ? slice.filesChanged === 1
      ? "1 file"
      : `${slice.filesChanged} files`
    : "View diff"

  const trailing = canDiff ? (
    <button
      type="button"
      className="ib-diff-btn"
      data-testid={`implement-view-diff-${slice.n}`}
      onClick={(event) => {
        event.stopPropagation()
        openReviewWorkspace(taskId, { slice: slice.n })
      }}
    >
      <FileDiffIcon className="size-3" aria-hidden="true" />
      {filesLabel}
    </button>
  ) : (
    <Segments slice={slice} />
  )

  const lead = (
    <>
      <span
        className={`ib-no${done ? " done" : slice.status === "run" ? " run" : ""}`}
        title={done ? `Slice ${slice.n} completed` : `Slice ${slice.n}`}
      >
        <span className="sr-only">Slice {slice.n}</span>
        {done ? <CheckIcon className="size-3.5" strokeWidth={2.5} aria-hidden="true" /> : slice.n}
      </span>
      <span className="ib-title">
        <InlineMarkdown text={slice.title} />
      </span>
    </>
  )

  return (
    <div
      id={`ib-slice-${slice.n}`}
      className="ib-slice"
      data-testid="slice"
      data-status={slice.status}
      data-open={open}
    >
      <div className="ib-head-wrap">
        {expandable ? (
          <button
            type="button"
            className="ib-head"
            aria-expanded={open}
            aria-label={`Slice ${slice.n}: ${slice.title}`}
            onClick={onToggle}
          >
            {lead}
          </button>
        ) : (
          <div className="ib-head plain">{lead}</div>
        )}
        <span className="ib-trail">{trailing}</span>
        {expandable ? (
          <button
            type="button"
            className="ib-chev-btn"
            aria-expanded={open}
            aria-label={open ? `Collapse slice ${slice.n}` : `Expand slice ${slice.n}`}
            onClick={onToggle}
          >
            <ChevronRightIcon
              className={`ib-chev size-3.5${open ? " open" : ""}`}
              aria-hidden="true"
            />
          </button>
        ) : (
          <span className="ib-chev-spacer" aria-hidden="true" />
        )}
      </div>
      {open && expandable ? (
        <div className="ib-tasks" data-testid="slice-open">
          <TaskCards
            cards={slice.cards ?? []}
            initial={(slice.cards ?? []).filter((c) => c.state === "building").map((c) => c.id)}
          />
        </div>
      ) : null}
    </div>
  )
}

export function Board({
  slices,
  taskId,
  focusSlice,
}: {
  slices: readonly BoardSlice[]
  taskId?: string
  focusSlice?: { n: number; seq: number; card?: string } | null
}) {
  // Explicit user toggles override default active-only expansion and persist across live updates.
  const [manual, setManual] = useState<Record<number, boolean>>({})
  const board = useRef<HTMLDivElement>(null)
  const landed = useRef<typeof focusSlice>(null)
  const defaults = defaultOpenSlices(slices)

  useLayoutEffect(() => {
    if (!focusSlice || landed.current === focusSlice) return
    const currentlyOpen = manual[focusSlice.n] ?? defaults.has(focusSlice.n)
    if (!currentlyOpen) {
      setManual((old) => ({ ...old, [focusSlice.n]: true }))
      return
    }
    const target = focusSlice.card
      ? board.current?.querySelector<HTMLElement>(
          `[id="ib-slice-${focusSlice.n}"] [data-task-id="${CSS.escape(focusSlice.card)}"] .sp-task-row`,
        )
      : document.getElementById(`ib-slice-${focusSlice.n}`)
    landed.current = focusSlice
    if (target) jumpTo(target)
  }, [focusSlice, manual, defaults])

  const done = slices.filter((s) => s.status === "done")
  const folded = done.length > FOLD_DONE_PAST ? done : []
  const shown = slices.filter((s) => !folded.includes(s))

  const isSliceOpen = (slice: BoardSlice) => {
    if (!slice.cards?.length) return false
    const override = manual[slice.n]
    return override !== undefined ? override : defaults.has(slice.n)
  }

  const row = (slice: BoardSlice) => {
    const open = isSliceOpen(slice)
    return (
      <SliceRow
        key={slice.n}
        slice={slice}
        taskId={taskId}
        open={open}
        onToggle={() => setManual((old) => ({ ...old, [slice.n]: !open }))}
      />
    )
  }

  return (
    <div ref={board} className="ib-board" data-testid="board">
      {folded.length > 0 ? (
        <Disclosure
          className="sp-done-fold ib-slice"
          data-testid="done-slices"
          chevronClassName="bd-chev size-3.5"
          head={
            <>
              <WhoMark who="done" />
              <b>{folded.length} completed</b>
              <span className="sp-done-n">{folded.reduce((sum, s) => sum + s.tasks, 0)} tasks</span>
            </>
          }
        >
          {folded.map(row)}
        </Disclosure>
      ) : null}
      {shown.map(row)}
    </div>
  )
}
