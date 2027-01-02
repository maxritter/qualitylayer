// The canvas owns pages and zoom. Plain clicks, drags and selections use the artifact; what the person does
// to it is deliberate: Edit puts the cursor into the page and takes comments beside it, and selected words
// offer the same field. The bar is drawn above the canvas and its sidebar, or in a task's own rows, so
// changing it never replaces the iframe.

import { type RefObject, useLayoutEffect, useRef, useState } from "react"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import { useCommandKeys } from "../kit/command-keys.ts"
import { ArtifactCanvas } from "./ArtifactCanvas.tsx"
import { ArtifactCommentsPanel } from "./ArtifactCommentsPanel.tsx"
import { ArtifactPageBar } from "./ArtifactPageBar.tsx"
import { ArtifactPageCanvas } from "./ArtifactPageCanvas.tsx"
import type { ArtifactManager } from "./artifact-manager.ts"
import { useArtifactPageKeys } from "./artifact-page-keys.ts"
import type { ArtifactPageProps } from "./artifact-page-props.ts"
import { type CanvasMode, DesignCanvas } from "./canvas/DesignCanvas.tsx"
import { JoinDialog, joinableTo } from "./JoinDialog.tsx"
import { type ArtifactViewer, useArtifactViewer } from "./use-artifact-viewer.ts"

import { VersionCompare } from "./VersionCompare.tsx"
import { OlderVersion } from "./VersionStage.tsx"

export type { ArtifactPageMark, ArtifactPageProps } from "./artifact-page-props.ts"
export { DEFAULT_WIDTH } from "./artifact-width.ts"

function useFullScreenSync(
  fullScreen: boolean,
  menuButton: RefObject<HTMLButtonElement | null>,
  onFullScreen: (on: boolean) => void,
  onFitZoom: () => void,
) {
  const focusFullScreen = useRef(false)
  const expanded = useRef(fullScreen)
  // biome-ignore lint/correctness/useExhaustiveDependencies: leaving full screen is what moves the focus
  useLayoutEffect(() => {
    if (focusFullScreen.current) {
      focusFullScreen.current = false
      menuButton.current?.focus({ preventScroll: true })
    }
    if (expanded.current !== fullScreen) {
      expanded.current = fullScreen
      onFitZoom()
    }
  }, [fullScreen, menuButton])
  return (on: boolean) => {
    focusFullScreen.current = true
    onFullScreen(on)
  }
}

/** A lasting artifact that is the project's own source, or archived: its canvas and map are to look at. */
function canvasManagerOf(manager: ArtifactManager | undefined) {
  return manager?.fixed ? { ...manager, readOnly: true } : manager
}

/** The page's variations beside it, in the place of the page. */
function PageVariations({
  viewer,
  manager,
  html,
}: {
  viewer: ArtifactViewer
  manager: ArtifactManager
  html: string
}) {
  const { folder, view, layout, feedback, canvasMode, setCanvasMode, editor, showView } = viewer
  const [own, setOwn] = useState<CanvasMode>("design")
  const editing = editor?.on === true
  const close = () => showView("page")
  const show = editing ? setOwn : setCanvasMode
  const { askFromCanvas } = feedback
  return (
    <DesignCanvas
      key={folder.shownFile}
      manager={manager}
      html={html}
      layout={layout}
      view={view.canvasView}
      pages={folder.pages}
      openSourcePage={(file) => {
        folder.switchPage(file)
        show("map")
      }}
      mode={canvasMode ?? own}
      change={(mode) => (mode === null ? close() : show(mode))}
      onCount={viewer.variations.setCount}
      onTarget={viewer.setTarget}
      onPage={(file, section) => {
        folder.switchPage(file)
        if (section) folder.setLinkedSection({ file, section })
        close()
      }}
      ask={
        askFromCanvas
          ? (text, { left, top, width, height }, canvas) => {
              const boxes = [{ x: left, y: top, width, height }]
              askFromCanvas({ mark: "spot", quote: text, canvas, x: 0, y: 0, boxes })
            }
          : undefined
      }
    />
  )
}

/** + on the States strip: the field opens on the page, ready to ask for another state. */
function stateAsk(viewer: ArtifactViewer, title: string) {
  const { feedback, view, layout } = viewer
  const { askAbout } = feedback
  if (askAbout === undefined) return undefined
  const states = layout?.states ?? []
  return ({ left, top, width, height }: DOMRect) =>
    askAbout(
      {
        mark: "spot",
        x: 0,
        y: 0,
        quote: view.shownState ?? states[0] ?? title,
        path: [title, `States · ${states.join(", ")}`],
        boxes: [{ x: left, y: top, width, height }],
      },
      "Add a state: ",
    )
}

function PageOnCanvas({
  viewer,
  props,
  onKey,
}: {
  viewer: ArtifactViewer
  props: ArtifactPageProps
  onKey: (pressed: string) => void
}) {
  const { folder, view, feedback, changes, editor, page, runtime, layout } = viewer
  const { selection, comments } = feedback
  const chosen = editor?.chosen?.box
  return (
    <ArtifactPageCanvas
      canvas={viewer.canvas}
      fragment={view.fragment}
      editor={editor}
      onAskChosen={
        feedback.marks ? () => viewer.tellRef.current?.({ kind: "edit-ask" }) : undefined
      }
      told={chosen !== undefined && comments.at(chosen) !== undefined}
      mark={feedback.choose}
      selection={feedback.words}
      onSelection={feedback.setWords}
      chosenPlaces={selection.places.length}
      adding={selection.adding}
      places={viewer.places}
      onLocated={viewer.onLocated}
      over={
        <>
          {viewer.review.draw(viewer.located, view.scale)}
          {props.received?.draw({
            located: viewer.located,
            scale: view.scale,
            file: folder.shownFile,
          })}
        </>
      }
      pins={viewer.pins}
      tellRef={viewer.tellRef}
      onEdit={(said) => {
        // A text is typed in now: what was being said about another place is kept there.
        if (said.kind === "edit-chosen" && said.chosen !== null) comments.settle()
        editor?.onSaid(said)
      }}
      onSnapshot={changes.onSnapshot}
      // A version says so beside its number; the chip is for what was written in between.
      changes={viewer.versions.numberOf(shownArtifactRevision(page.html)) ? undefined : changes}
      states={layout?.states}
      shownState={view.activeState}
      onState={view.setShownState}
      onAddState={stateAsk(viewer, props.title)}
      title={props.title}
      current={folder.current}
      scale={view.scale}
      width={view.width}
      height={view.height}
      theme={view.theme}
      viewQuery={viewer.viewQuery}
      reload={`${runtime.reload}:${page.n}`}
      pageHtml={page.drawn}
      pageNow={page.html}
      pageError={folder.pageError}
      runtimeError={runtime.error}
      retryPage={folder.retryPage}
      back={props.back}
      onClearRuntimeError={runtime.again}
      onLayout={viewer.setLayout}
      onRuntimeError={runtime.setError}
      onTheme={view.setTheme}
      onAsk={feedback.askAbout}
      paged={folder.paged}
      pages={folder.pages}
      entryPage={folder.entryPage}
      onSwitchPage={folder.switchPage}
      onLinkedSection={folder.setLinkedSection}
      onKey={onKey}
    />
  )
}

function PageBody(props: {
  viewer: ArtifactViewer
  props: ArtifactPageProps
  onKey: (key: string) => void
}) {
  const { inCanvas, folder, page } = props.viewer
  const manager = canvasManagerOf(folder.pageManager)
  if (inCanvas && manager && page.html)
    return <PageVariations viewer={props.viewer} manager={manager} html={page.html} />
  const { older, comparing } = props.viewer.versions
  return (
    <>
      {comparing ? (
        <VersionCompare viewer={props.viewer} />
      ) : older !== undefined ? (
        <OlderVersion key={older} viewer={props.viewer} version={older} />
      ) : null}
      <div className={comparing || older !== undefined ? "av-under" : "contents"}>
        <PageOnCanvas {...props} />
      </div>
    </>
  )
}

function leaveReview({ feedback, versions, review }: ArtifactViewer) {
  if (feedback.letGo()) return true
  if (versions.comparing) versions.close()
  else if (versions.older !== undefined) versions.reset()
  else if (review.open) review.close()
  else return false
  return true
}

export function ArtifactPage(props: ArtifactPageProps) {
  const { artifact, collection, fullScreen, onFullScreen, panel } = props
  const viewer = useArtifactViewer(props)
  const { view, overview, setOverview } = viewer
  const requestFullScreen = useFullScreenSync(fullScreen, viewer.menuButton, onFullScreen, view.fit)
  const onKey = useArtifactPageKeys({
    canvas: viewer.canvas,
    fragment: view.fragment,
    fullScreen,
    onFullScreen,
    step: view.step,
    onResetZoom: view.resetZoom,
    commentKey: viewer.review.key,
    letGo: () => leaveReview(viewer),
  })
  useCommandKeys({ sidebar: fullScreen ? undefined : panel?.onToggle })

  if (collection && overview)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="artifact-page">
        <ArtifactCanvas
          artifacts={collection.artifacts}
          current={artifact?.file ?? ""}
          load={collection.load}
          onOpen={(next) => {
            setOverview(false)
            collection.onOpen(next)
          }}
          onClose={() => setOverview(false)}
          theme={view.theme}
        />
      </div>
    )
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="artifact-page">
      <ArtifactPageBar viewer={viewer} props={props} requestFullScreen={requestFullScreen} />
      {view.sectionProblem ? (
        <p className="dg-note" role="status">
          {view.sectionProblem}
        </p>
      ) : null}
      <div className="ar-work">
        <PageBody viewer={viewer} props={props} onKey={onKey} />
        {viewer.review.open ? (
          <ArtifactCommentsPanel located={viewer.located} viewer={viewer} />
        ) : null}
      </div>
      {viewer.joining && props.manager ? (
        <JoinDialog
          title={props.title}
          place={props.place ?? props.project?.label ?? "this project"}
          api={props.manager.api}
          where={props.manager.where}
          choices={joinableTo(props.manager.file, collection?.artifacts ?? [])}
          versions={viewer.versions}
          onClose={() => viewer.setJoining(false)}
        />
      ) : null}
    </div>
  )
}
