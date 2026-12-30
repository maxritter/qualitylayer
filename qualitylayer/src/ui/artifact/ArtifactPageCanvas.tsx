import { cn } from "cn"
import type { ReactNode, RefObject } from "react"
import { useScrollStop } from "@/components/ui/scroll-stop"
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
  type ArtifactPlace,
  type ArtifactScroll,
  type ArtifactSnapshotItem,
  type LocatedPlace,
} from "./ArtifactPageFrame.tsx"
import { ArtifactStates } from "./ArtifactStates.tsx"
import { scrollAsAsked } from "./artifact-page-keys.ts"
import type { EditSaid } from "./edit/frame-edit.ts"
import { SpotTools } from "./edit/SpotTools.tsx"
import type { PageEditor } from "./edit/use-page-editor.ts"

/** How another place joins the ones chosen, while the page is edited; the way to comment on selected words. */
function CanvasFeedbackOverlays({
  editing,
  chosenPlaces,
  adding,
  mark,
  selection,
  onSelection,
}: Pick<Props, "chosenPlaces" | "adding" | "mark" | "selection" | "onSelection"> & {
  editing: boolean
}) {
  if (mark === undefined) return null
  if (editing)
    return chosenPlaces > 0 ? <FeedbackHint places={chosenPlaces} adding={adding} /> : null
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
  back: { label: string; onClick: () => void }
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
  editor: PageEditor | null
  /** Asks for words about the text that is chosen; absent where no comment is taken. */
  onAskChosen: (() => void) | undefined
  /** A comment on that text waits already. */
  told: boolean
  mark?: (said: ArtifactMark) => void
  selection: ArtifactMark | null
  onSelection: (next: ArtifactMark | null) => void
  /** How many places the open comment is about. */
  chosenPlaces: number
  /** + was pressed: the next click adds a place. */
  adding: boolean
  /** Comments to find on the page, and where they stand now. */
  places: readonly ArtifactPlace[]
  onLocated: (places: LocatedPlace[]) => void
  /** Drawn over the page, in a box as large as it. */
  over?: ReactNode
  pins: readonly ArtifactPinOverlay[]
  tellRef: { current: ((data: Record<string, unknown>) => void) | null }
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
  /** The page as it is now, where the person changed it in the frame since that was loaded. */
  pageNow: string | null
  pageError: string | null
  runtimeError: string | null
  retryPage: (() => void) | undefined
  back: { label: string; onClick: () => void }
  onClearRuntimeError: () => void
  onLayout: (next: ArtifactLayout) => void
  onDrawn?: ((html: string) => void) | undefined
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
  comparing: boolean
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
    onScroll: (scroll: ArtifactScroll) => {
      fragment.current = null
      scrollAsAsked(canvas.current, scroll, scale)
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
  const { html, mark, editor, onSelection, width, height, scale, shownState } = props
  const moves = usePageMoves(props)
  const markProps = mark ? { select: true, onMark: mark, onSelection } : {}
  return (
    <div className="dg-stage" style={{ width: width * scale, height: height * scale }}>
      <ArtifactPageFrame
        query={props.viewQuery}
        key={props.reload}
        html={html}
        now={props.pageNow ?? html}
        title={props.title}
        className="dg-frame"
        width={width}
        height={height}
        scale={scale}
        theme={props.theme}
        {...markProps}
        pins={props.pins}
        tellRef={props.tellRef}
        edit={editor?.frame}
        onEdit={props.onEdit}
        places={props.places}
        onLocated={props.onLocated}
        onSnapshot={props.onSnapshot}
        {...(shownState !== undefined ? { state: shownState } : {})}
        onLayout={props.onLayout}
        onDrawn={props.onDrawn}
        onRuntimeError={props.onRuntimeError}
        blank="card"
        onTheme={props.onTheme}
        onAsk={props.onAsk}
        onKey={props.onKey}
        {...moves}
      />
      {props.over}
      <SpotTools editor={editor} scale={scale} tell={props.onAskChosen} told={props.told} />
    </div>
  )
}

export function ArtifactPageCanvas(props: Props) {
  const { canvas, fragment, editor, title, scale, current, pageHtml, pageManager } = props
  const { changes, onSelection } = props
  const scroller = useScrollStop(canvas)
  const chip = changes?.chip
  const release = () => {
    fragment.current = null
  }
  return (
    <div
      className={cn(
        "dm-workspace flex min-h-0 flex-1",
        (props.chosenPlaces > 0 || chip) && "dg-workspace-armed",
      )}
    >
      <CanvasFeedbackOverlays
        editing={editor?.on === true}
        chosenPlaces={props.chosenPlaces}
        adding={props.adding}
        mark={props.mark}
        selection={props.selection}
        onSelection={onSelection}
      />
      <section
        ref={scroller}
        className="dg-cvs min-w-0 flex-1"
        onScroll={() => onSelection(null)}
        data-testid="artifact-canvas"
        data-quick-ask-bounds
        data-scale={scale}
        onWheelCapture={release}
        onPointerDownCapture={release}
        aria-label={`Artifact preview: ${title}`}
      >
        {props.comparing ? <div className="ar-caption">Current</div> : null}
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
