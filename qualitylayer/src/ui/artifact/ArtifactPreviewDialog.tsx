// The card an embed opens in: the whole artifact page in a body that scrolls, opened at the
// referenced section, with Open full size. Comment points and asks the way Feedback does on an
// artifact page: click a part (Shift or + adds one), say the change in the quick field at the place,
// and the words go to the task's planner.

import { ChevronLeftIcon, ChevronRightIcon, Maximize2Icon, MessageSquareIcon } from "lucide-react"
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react"
import { QuickAskHost } from "../quick-ask/QuickAsk.tsx"
import { FullscreenDialog } from "../reader/VisualParts.tsx"
import {
  type ArtifactLayout,
  ArtifactPageFrame,
  type ArtifactScroll,
} from "./ArtifactPageFrame.tsx"
import { scrollUnitMultiplier } from "./artifact-page-keys.ts"
import {
  PREVIEW_SURFACE,
  type PreviewAsk,
  previewDelivery,
  usePreviewAsk,
} from "./use-preview-ask.ts"
import "./annotate.css"
import {
  type PreviewScreenEntry,
  resolvePagerScreens,
  usePreviewPager,
} from "./use-preview-pager.ts"

export { type PreviewScreenEntry, resolvePagerScreens }

const PAD = 16
const LEAD = 12
const MAX_WIDTH = 1100
/** Wide enough for the bar on one row: name, pager, Use screen · Comment and its hint. */
const MIN_WIDTH = 980

export function DialogPager({
  index,
  total,
  label,
  onPrev,
  onNext,
}: {
  index: number
  total: number
  label: string
  onPrev: () => void
  onNext: () => void
}) {
  if (total <= 1) return null
  return (
    <fieldset className="dg-ann-pager" aria-label="Screen pager" data-testid="screen-pager">
      <button
        type="button"
        aria-label="Previous screen"
        data-testid="screen-pager-prev"
        disabled={index <= 0}
        onClick={onPrev}
      >
        <ChevronLeftIcon size={14} aria-hidden="true" />
      </button>
      <span className="dg-ann-pager-label" data-testid="screen-pager-label">
        {index + 1} / {total} · {label}
      </span>
      <button
        type="button"
        aria-label="Next screen"
        data-testid="screen-pager-next"
        disabled={index >= total - 1}
        onClick={onNext}
      >
        <ChevronRightIcon size={14} aria-hidden="true" />
      </button>
    </fieldset>
  )
}

/** While Comment points: what a click does now, as its hint says it on an artifact page. */
export function annotateHint(places: number, adding: boolean): string {
  if (places === 0) return "Click an element or drag an area · Esc exits"
  if (adding) return "Click another place to add it"
  return "Shift-click adds a place · Esc clears"
}

function DialogModeBar({
  name,
  pager,
  canAnnotate,
  armed,
  hint,
  onArmed,
}: {
  name: string
  pager: {
    index: number
    total: number
    label: string
    onPrev: () => void
    onNext: () => void
  } | null
  canAnnotate: boolean
  armed: boolean
  hint: string
  onArmed: (next: boolean) => void
}) {
  return (
    <span className="dg-ann-bar-group">
      <b>{name}</b>
      {pager !== null ? <DialogPager {...pager} /> : null}
      {canAnnotate ? (
        <>
          <fieldset className="dg-ann-seg" aria-label="Interaction mode">
            <button
              type="button"
              aria-pressed={!armed}
              data-testid="annotate-mode-use"
              onClick={() => onArmed(false)}
            >
              Use screen
            </button>
            <button
              type="button"
              aria-label={`Comment on ${name}`}
              aria-pressed={armed}
              data-testid="annotate-mode-arm"
              onClick={() => onArmed(true)}
            >
              <MessageSquareIcon size={12} aria-hidden="true" />
              Comment
            </button>
          </fieldset>
          {armed ? (
            <span className="dg-ann-hint" role="status">
              {hint}
            </span>
          ) : null}
        </>
      ) : null}
    </span>
  )
}

function useDialogViewportMetrics(
  viewport: HTMLDivElement | null,
  top: number | undefined,
  scale: number,
) {
  const [room, setRoom] = useState(0)
  const taken = useRef(false)
  const placed = useRef(0)

  useLayoutEffect(() => {
    if (!viewport) {
      taken.current = false
      placed.current = 0
      return
    }
    const measure = () => setRoom(viewport.clientWidth)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [viewport])

  useLayoutEffect(() => {
    if (!viewport || top === undefined || taken.current) return
    placed.current = Math.max(0, PAD + top * scale - LEAD)
    viewport.scrollTop = placed.current
  }, [viewport, top, scale])

  return {
    room,
    onScroll: (scrollTop: number) => {
      if (Math.abs(scrollTop - placed.current) > 2) taken.current = true
    },
  }
}

function focusedPartOf(measured: ArtifactLayout | null, section?: string) {
  if (!section || !measured) return null
  const matches = measured.parts.filter((part) => part.id === section)
  return matches.length === 1 ? (matches[0] ?? null) : null
}

function OpenFullSizeButton({ onOpen, close }: { onOpen: (() => void) | null; close: () => void }) {
  if (!onOpen) return undefined
  return (
    <button
      className="q-btn sm"
      type="button"
      onClick={() => {
        close()
        onOpen()
      }}
    >
      <Maximize2Icon size={14} aria-hidden="true" />
      Open full size
    </button>
  )
}

function useScrollOnPageChange(
  safeIndex: number,
  viewport: HTMLDivElement | null,
  focusedTop: number | undefined,
  scale: number,
) {
  const lastPagedIndex = useRef(safeIndex)
  useEffect(() => {
    if (lastPagedIndex.current === safeIndex) return
    lastPagedIndex.current = safeIndex
    if (!viewport || focusedTop === undefined) return
    viewport.scrollTop = Math.max(0, PAD + focusedTop * scale - LEAD)
  }, [safeIndex, viewport, focusedTop, scale])
}

function scrollPreviewViewport(
  viewport: HTMLDivElement | null,
  scroll: ArtifactScroll,
  scale: number,
  onScroll: (scrollTop: number) => void,
) {
  if (!viewport) return
  const left = scroll.x * scrollUnitMultiplier(scroll.unit, viewport.clientWidth, scale)
  const top = scroll.y * scrollUnitMultiplier(scroll.unit, viewport.clientHeight, scale)
  if (typeof viewport.scrollBy === "function") {
    viewport.scrollBy({ left, top })
  } else {
    viewport.scrollLeft += left
    viewport.scrollTop += top
  }
  onScroll(viewport.scrollTop)
}

function handlePreviewFrameKey(
  key: string,
  totalScreens: number,
  onEscape: () => void,
  pageBy: (delta: -1 | 1) => void,
) {
  if (key === "Escape") onEscape()
  else if (key === "ArrowLeft" && totalScreens > 1) pageBy(-1)
  else if (key === "ArrowRight" && totalScreens > 1) pageBy(1)
}

export function ArtifactPreviewDialog({
  open,
  close,
  name,
  file,
  html,
  error,
  width,
  layout,
  section,
  screens,
  loadScreenHtml,
  theme,
  onOpen,
  ask,
  initialAnnotate = false,
  returnFocus,
}: {
  open: boolean
  close: () => void
  name: string
  file?: string
  html: string
  error?: string | null
  width: number
  layout: ArtifactLayout | null
  section?: string
  screens?: readonly PreviewScreenEntry[]
  loadScreenHtml?: ((file: string) => Promise<string>) | null
  theme?: "light" | "dark"
  onOpen: (() => void) | null
  /** Comment points and asks; the words go to this task's planner. Absent: no Comment. */
  ask?: PreviewAsk | null
  initialAnnotate?: boolean
  returnFocus: RefObject<HTMLElement | null>
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const [layer, setLayer] = useState<HTMLDivElement | null>(null)
  const [current, setCurrent] = useState<ArtifactLayout | null>(null)
  const measured = current ?? layout
  const paging = usePreviewPager({
    open,
    name,
    file,
    html,
    section,
    screens,
    measured,
    loadScreenHtml,
  })
  const focused = focusedPartOf(measured, paging.activeSection)
  const shownFile = paging.activeFile ?? file
  const fileNow = useRef(shownFile)
  fileNow.current = shownFile
  const point = usePreviewAsk({
    open,
    ask,
    file: shownFile,
    title: paging.activeTitle,
    html: paging.shownHtml,
    initialAnnotate,
    close,
  })
  const [roomHint, setRoomHint] = useState(0)
  const scale = roomHint ? Math.min(1, (roomHint - 2 * PAD) / width) : 1
  const metrics = useDialogViewportMetrics(viewport, focused?.top, scale)
  if (metrics.room !== roomHint) setRoomHint(metrics.room)
  useScrollOnPageChange(paging.safeIndex, viewport, focused?.top, scale)

  const height = measured?.contentHeight || measured?.height || 900
  const onFrameKey = (key: string) =>
    handlePreviewFrameKey(key, paging.totalScreens, point.handleEscape, paging.pageBy)
  const handleFrameScroll = (scroll: ArtifactScroll) =>
    scrollPreviewViewport(viewport, scroll, scale, metrics.onScroll)

  return (
    <FullscreenDialog
      open={open}
      onClose={close}
      title={`Preview: ${name}`}
      testId="artifact-preview-overlay"
      returnFocus={returnFocus}
      overflowHidden
      style={{
        width: `min(${Math.max(MIN_WIDTH, Math.min(width + 2 * PAD + 16, MAX_WIDTH))}px, 95vw)`,
        height: "min(88vh, 920px)",
      }}
      bar={
        <DialogModeBar
          name={name}
          pager={paging.pager}
          canAnnotate={point.canAsk}
          armed={point.armed}
          hint={annotateHint(point.places, point.adding)}
          onArmed={point.setArmed}
        />
      }
      actions={OpenFullSizeButton({ onOpen, close })}
    >
      <div className="flex h-full min-h-0 flex-1 flex-col">
        <div
          className="dg-preview-dialog-viewport"
          data-testid="artifact-preview-body"
          data-quick-ask-bounds={PREVIEW_SURFACE}
          ref={setViewport}
          style={{ overflowY: "auto" }}
          onScroll={(event) => metrics.onScroll(event.currentTarget.scrollTop)}
        >
          {paging.shownHtml ? (
            <div
              className="dg-preview-dialog-picture"
              data-testid="artifact-preview-page"
              style={{ width: width * scale, height: height * scale }}
            >
              <ArtifactPageFrame
                html={paging.shownHtml}
                title={`${paging.activeTitle}, enlarged preview`}
                width={width}
                height={Math.max(900, height)}
                scale={scale}
                theme={theme}
                armed={point.armed}
                select={point.canAsk}
                tellRef={point.tellRef}
                pins={point.canAsk ? point.pins : undefined}
                onMark={point.onMark}
                blank="card"
                onAsk={point.onMark}
                state={focused?.state}
                onLayout={setCurrent}
                onKey={onFrameKey}
                onScroll={handleFrameScroll}
                className="dg-preview-dialog-frame"
              />
            </div>
          ) : (
            <p className="p-4 text-sm text-muted-foreground" role="status">
              {error ?? "Loading preview"}
            </p>
          )}
        </div>
        <div ref={setLayer} />
        {ask && open && layer ? (
          <QuickAskHost
            task={ask.task}
            agentName={ask.agentName}
            surface={PREVIEW_SURFACE}
            container={layer}
            deliver={previewDelivery(ask, () => fileNow.current)}
          />
        ) : null}
      </div>
    </FullscreenDialog>
  )
}
