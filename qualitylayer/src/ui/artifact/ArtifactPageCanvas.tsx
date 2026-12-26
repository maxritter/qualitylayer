import { cn } from "cn"
import type { RefObject } from "react"
import type { ArtifactPageInfo } from "../../core/artifact/format.ts"
import { LoadingState } from "../kit/LoadingState.tsx"
import { ArtifactChangeChip, type useArtifactChanges } from "./ArtifactChanges.tsx"
import { FeedbackHint, SelectionChip } from "./ArtifactFeedback.tsx"
import { ArtifactManage, type ArtifactManager } from "./ArtifactManage.tsx"
import {
  type ArtifactLayout,
  type ArtifactMark,
  ArtifactPageFrame,
  type ArtifactPinOverlay,
  type ArtifactScroll,
  type ArtifactSnapshotItem,
} from "./ArtifactPageFrame.tsx"
import { ArtifactStates } from "./ArtifactStates.tsx"
import { scrollUnitMultiplier } from "./artifact-page-keys.ts"

function CanvasFeedbackOverlays({
  armed,
  places,
  adding,
  mark,
  selection,
  onSelection,
  disarm,
}: {
  armed: boolean
  places: number
  adding: boolean
  mark?: (said: ArtifactMark) => void
  selection: ArtifactMark | null
  onSelection: (next: ArtifactMark | null) => void
  disarm: (returnFocus: boolean) => void
}) {
  if (mark === undefined) return null
  if (armed) return <FeedbackHint places={places} adding={adding} onCancel={() => disarm(true)} />
  if (selection === null) return null
  return (
    <SelectionChip
      selection={selection}
      onMark={(words) => {
        onSelection(null)
        mark(words)
      }}
    />
  )
}

function CanvasStatusBlocks({
  pageError,
  runtimeError,
  pageHtml,
  currentTitle,
  title,
  retryPage,
  back,
  onClearRuntimeError,
}: {
  pageError: string | null
  runtimeError: string | null
  pageHtml: string | null
  currentTitle: string | undefined
  title: string
  retryPage: (() => void) | undefined
  back: { label: string; onClick: () => void; labelled?: boolean }
  onClearRuntimeError: () => void
}) {
  return (
    <>
      {pageError !== null ? (
        <LoadingState
          kind="artifact"
          what="Drawing"
          error={new Error(pageError)}
          failedTitle="This page didn't load"
          onRetry={retryPage}
          back={back}
        />
      ) : null}
      {runtimeError !== null ? (
        <div className="dg-note" role="alert">
          <p>The artifact's script failed: {runtimeError}</p>
          <button type="button" className="q-btn sm" onClick={onClearRuntimeError}>
            Reload artifact
          </button>
        </div>
      ) : null}
      {pageHtml === null && pageError === null ? (
        <LoadingState kind="artifact" what={`Drawing ${currentTitle ?? title}`} back={back} />
      ) : null}
    </>
  )
}

export function ArtifactPageCanvas({
  canvas,
  fragment,
  armed,
  mark,
  selection,
  onSelection,
  disarm,
  places = 0,
  adding = false,
  pins,
  tellRef,
  onSnapshot,
  changes,
  states,
  shownState,
  onState,
  onAddState,
  title,
  current,
  scale,
  width,
  height,
  theme,
  viewQuery,
  reload,
  pageHtml,
  pageError,
  runtimeError,
  retryPage,
  back,
  onClearRuntimeError,
  onLayout,
  onRuntimeError,
  onTheme,
  onAsk,
  paged,
  pages,
  entryPage,
  onSwitchPage,
  onLinkedSection,
  onKey,
  pageManager,
  managing,
  onCloseManage,
}: {
  canvas: RefObject<HTMLElement | null>
  fragment: RefObject<{ x: number; y: number } | null>
  armed: boolean
  mark?: (said: ArtifactMark) => void
  selection: ArtifactMark | null
  onSelection: (next: ArtifactMark | null) => void
  disarm: (returnFocus: boolean) => void
  /** How many places Feedback has chosen, for the hint. */
  places?: number
  /** + was pressed: the next click adds a place. */
  adding?: boolean
  pins?: readonly ArtifactPinOverlay[]
  tellRef?: { current: ((data: Record<string, unknown>) => void) | null }
  onSnapshot?: (items: ArtifactSnapshotItem[], document?: string) => void
  changes?: ReturnType<typeof useArtifactChanges>
  states?: readonly string[]
  shownState?: string
  onState?: (name: string) => void
  onAddState?: (anchor: DOMRect) => void
  title: string
  current: ArtifactPageInfo | undefined
  scale: number
  width: number
  height: number
  theme: "light" | "dark"
  viewQuery: string | undefined
  reload: number
  pageHtml: string | null
  pageError: string | null
  runtimeError: string | null
  retryPage: (() => void) | undefined
  back: { label: string; onClick: () => void; labelled?: boolean }
  onClearRuntimeError: () => void
  onLayout: (next: ArtifactLayout) => void
  onRuntimeError: (message: string) => void
  onTheme: (theme: "light" | "dark") => void
  /** Opens the field that asks the page's agent about it. */
  onAsk?: (said: ArtifactMark) => void
  paged: boolean
  pages: readonly ArtifactPageInfo[]
  entryPage: ArtifactPageInfo | undefined
  onSwitchPage: (file: string | null) => void
  onLinkedSection: (next: { file: string; section: string }) => void
  onKey: (pressed: string) => void
  pageManager?: ArtifactManager
  managing: boolean
  onCloseManage: () => void
}) {
  const handleFrameScroll = ({ x, y, unit }: ArtifactScroll) => {
    fragment.current = null
    const el = canvas.current
    if (!el) return
    el.scrollBy?.({
      left: x * scrollUnitMultiplier(unit, el.clientWidth, scale),
      top: y * scrollUnitMultiplier(unit, el.clientHeight, scale),
    })
  }

  const handleFramePage = (name: string, targetSection?: string) => {
    const target = paged ? pages.find((p) => p.page === name) : undefined
    if (target === undefined) return
    onSwitchPage(target === entryPage ? null : target.file)
    if (targetSection) onLinkedSection({ file: target.file, section: targetSection })
  }

  // Feedback stays on while the person points: each click chooses, Escape clears, then leaves.
  const markProps = mark
    ? {
        armed,
        select: true,
        onMark: (said: ArtifactMark) => mark(said),
        onSelection,
      }
    : {}
  const chip = changes?.chip

  return (
    <div
      className={cn("dm-workspace flex min-h-0 flex-1", (armed || chip) && "dg-workspace-armed")}
    >
      <CanvasFeedbackOverlays
        armed={armed}
        places={places}
        adding={adding}
        mark={mark}
        selection={selection}
        onSelection={onSelection}
        disarm={disarm}
      />
      <section
        ref={canvas}
        className={cn("dg-cvs min-w-0 flex-1", armed && places === 0 && "armed")}
        onScroll={() => onSelection(null)}
        data-testid="artifact-canvas"
        data-quick-ask-bounds
        data-scale={scale}
        onWheelCapture={() => {
          fragment.current = null
        }}
        onPointerDownCapture={() => {
          fragment.current = null
        }}
        aria-label={`Artifact preview: ${title}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the overflow region accepts keyboard scrolling
        tabIndex={0}
      >
        <CanvasStatusBlocks
          pageError={pageError}
          runtimeError={runtimeError}
          pageHtml={pageHtml}
          currentTitle={current?.title}
          title={title}
          retryPage={retryPage}
          back={back}
          onClearRuntimeError={onClearRuntimeError}
        />
        {pageHtml !== null && states && states.length > 1 && onState ? (
          <div className="dg-states" style={{ width: width * scale }}>
            <ArtifactStates
              label={`States of ${current?.title ?? title}`}
              states={states}
              value={shownState}
              onChange={onState}
              onAdd={
                onAddState
                  ? () => {
                      const add = canvas.current?.querySelector(".as-add")
                      if (add) onAddState(add.getBoundingClientRect())
                    }
                  : undefined
              }
            />
          </div>
        ) : null}
        {pageHtml !== null ? (
          <div className="dg-stage" style={{ width: width * scale, height: height * scale }}>
            <ArtifactPageFrame
              query={viewQuery}
              key={reload}
              html={pageHtml}
              title={title}
              className="dg-frame"
              width={width}
              height={height}
              scale={scale}
              theme={theme}
              {...markProps}
              {...(pins !== undefined ? { pins } : {})}
              {...(tellRef ? { tellRef } : {})}
              {...(onSnapshot ? { onSnapshot } : {})}
              {...(shownState !== undefined ? { state: shownState } : {})}
              onLayout={onLayout}
              onRuntimeError={onRuntimeError}
              blank="card"
              onTheme={onTheme}
              onAsk={onAsk}
              onPage={handleFramePage}
              onKey={onKey}
              onAnchor={({ x, y }) => {
                fragment.current = { x, y }
                canvas.current?.scrollTo?.({ left: x * scale, top: y * scale })
              }}
              onScroll={handleFrameScroll}
            />
          </div>
        ) : null}
      </section>
      {chip && changes ? (
        <ArtifactChangeChip
          chip={chip}
          onShow={changes.show}
          onUndo={changes.undo}
          onDismiss={changes.dismiss}
        />
      ) : null}
      {pageManager && managing ? (
        <ArtifactManage key={pageManager.file} manager={pageManager} onClose={onCloseManage} />
      ) : null}
    </div>
  )
}
