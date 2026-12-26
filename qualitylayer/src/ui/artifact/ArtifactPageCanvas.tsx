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
import type { EditSaid, FrameEdit } from "./edit/frame-edit.ts"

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

type Props = {
  canvas: RefObject<HTMLElement | null>
  fragment: RefObject<{ x: number; y: number } | null>
  armed: boolean
  mark?: (said: ArtifactMark) => void
  selection: ArtifactMark | null
  onSelection: (next: ArtifactMark | null) => void
  disarm: (returnFocus: boolean) => void
  /** How many places Annotate has chosen, for the hint. */
  places?: number
  /** + was pressed: the next click adds a place. */
  adding?: boolean
  pins: readonly ArtifactPinOverlay[]
  tellRef: { current: ((data: Record<string, unknown>) => void) | null }
  /** The texts of the page the person changes on it, and what they typed. */
  edit?: FrameEdit
  onEdit?: (said: EditSaid) => void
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
  /** Another value loads the page anew. */
  reload: string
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
}

/** The page's states, one shown at a time, and the way to ask for another. */
function StatesStrip({
  canvas,
  title,
  current,
  states,
  shownState,
  onState,
  onAddState,
  width,
  scale,
}: Pick<
  Props,
  | "canvas"
  | "title"
  | "current"
  | "states"
  | "shownState"
  | "onState"
  | "onAddState"
  | "width"
  | "scale"
>) {
  if (!states || states.length < 2 || !onState) return null
  const add = onAddState
    ? () => {
        const button = canvas.current?.querySelector(".as-add")
        if (button) onAddState(button.getBoundingClientRect())
      }
    : undefined
  return (
    <div className="dg-states" style={{ width: width * scale }}>
      <ArtifactStates
        label={`States of ${current?.title ?? title}`}
        states={states}
        value={shownState}
        onChange={onState}
        onAdd={add}
      />
    </div>
  )
}

/** What the page's links, wheel and marks do to the canvas around it. */
function usePageMoves(props: Props) {
  const { canvas, fragment, scale, paged, pages, entryPage, onSwitchPage, onLinkedSection } = props
  return {
    onScroll: ({ x, y, unit }: ArtifactScroll) => {
      fragment.current = null
      const el = canvas.current
      el?.scrollBy?.({
        left: x * scrollUnitMultiplier(unit, el.clientWidth, scale),
        top: y * scrollUnitMultiplier(unit, el.clientHeight, scale),
      })
    },
    onPage: (name: string, section?: string) => {
      const target = paged ? pages.find((page) => page.page === name) : undefined
      if (target === undefined) return
      onSwitchPage(target === entryPage ? null : target.file)
      if (section) onLinkedSection({ file: target.file, section })
    },
    onAnchor: ({ x, y }: { x: number; y: number }) => {
      fragment.current = { x, y }
      canvas.current?.scrollTo?.({ left: x * scale, top: y * scale })
    },
  }
}

function PageFrame(props: Props & { html: string }) {
  const { html, mark, armed, onSelection, width, height, scale, shownState } = props
  const moves = usePageMoves(props)
  // Annotate stays on while the person points: each click chooses, Escape clears, then leaves.
  const markProps = mark ? { armed, select: true, onMark: mark, onSelection } : {}
  return (
    <div className="dg-stage" style={{ width: width * scale, height: height * scale }}>
      <ArtifactPageFrame
        query={props.viewQuery}
        key={props.reload}
        html={html}
        title={props.title}
        className="dg-frame"
        width={width}
        height={height}
        scale={scale}
        theme={props.theme}
        {...markProps}
        pins={props.pins}
        tellRef={props.tellRef}
        edit={props.edit}
        onEdit={props.onEdit}
        onSnapshot={props.onSnapshot}
        {...(shownState !== undefined ? { state: shownState } : {})}
        onLayout={props.onLayout}
        onRuntimeError={props.onRuntimeError}
        blank="card"
        onTheme={props.onTheme}
        onAsk={props.onAsk}
        onKey={props.onKey}
        {...moves}
      />
    </div>
  )
}

export function ArtifactPageCanvas(props: Props) {
  const {
    canvas,
    fragment,
    armed,
    places = 0,
    title,
    scale,
    current,
    pageHtml,
    pageManager,
  } = props
  const { changes, onSelection } = props
  const chip = changes?.chip
  const release = () => {
    fragment.current = null
  }
  return (
    <div
      className={cn("dm-workspace flex min-h-0 flex-1", (armed || chip) && "dg-workspace-armed")}
    >
      <CanvasFeedbackOverlays
        armed={armed}
        places={places}
        adding={props.adding ?? false}
        mark={props.mark}
        selection={props.selection}
        onSelection={onSelection}
        disarm={props.disarm}
      />
      <section
        ref={canvas}
        className={cn("dg-cvs min-w-0 flex-1", armed && places === 0 && "armed")}
        onScroll={() => onSelection(null)}
        data-testid="artifact-canvas"
        data-quick-ask-bounds
        data-scale={scale}
        onWheelCapture={release}
        onPointerDownCapture={release}
        aria-label={`Artifact preview: ${title}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the overflow region accepts keyboard scrolling
        tabIndex={0}
      >
        <CanvasStatusBlocks
          pageError={props.pageError}
          runtimeError={props.runtimeError}
          pageHtml={pageHtml}
          currentTitle={current?.title}
          title={title}
          retryPage={props.retryPage}
          back={props.back}
          onClearRuntimeError={props.onClearRuntimeError}
        />
        {pageHtml === null ? null : (
          <>
            <StatesStrip {...props} />
            <PageFrame {...props} html={pageHtml} />
          </>
        )}
      </section>
      {chip && changes ? (
        <ArtifactChangeChip
          chip={chip}
          onShow={changes.show}
          onUndo={changes.undo}
          onDismiss={changes.dismiss}
        />
      ) : null}
      {pageManager && props.managing ? (
        <ArtifactManage
          key={pageManager.file}
          manager={pageManager}
          onClose={props.onCloseManage}
        />
      ) : null}
    </div>
  )
}
