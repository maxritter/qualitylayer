// The canvas owns pages and zoom. Plain clicks, drags and selections use the artifact; what the person does
// to it is deliberate: Annotate arms marks (`onMark`), selected words offer the same field, and Edit turns
// the bar into its own tools and puts the cursor into the page. A standalone viewer portals only its
// toolbar and navigation above the canvas/sidebar grid, so changing the chrome never replaces the iframe.

import { type RefObject, useLayoutEffect, useRef, useState } from "react"
import { useCommandKeys } from "../kit/command-keys.ts"
import { ArtifactCanvas } from "./ArtifactCanvas.tsx"
import type { ArtifactManager } from "./ArtifactManage.tsx"
import { ArtifactPageBar } from "./ArtifactPageBar.tsx"
import { ArtifactPageCanvas } from "./ArtifactPageCanvas.tsx"
import { artifactSectionTargets } from "./artifact-page-hooks.ts"
import { useArtifactPageKeys } from "./artifact-page-keys.ts"
import type { ArtifactPageProps } from "./artifact-page-props.ts"
import { type CanvasMode, DesignCanvas } from "./canvas/DesignCanvas.tsx"
import { type ArtifactViewer, useArtifactViewer } from "./use-artifact-viewer.ts"

export type { ArtifactPageMark, ArtifactPageProps } from "./artifact-page-props.ts"
export { DEFAULT_WIDTH } from "./artifact-width.ts"
export { artifactSectionTargets }

function useFullScreenSync(
  fullScreen: boolean,
  toolbar: RefObject<HTMLDivElement | null>,
  onFullScreen: (on: boolean) => void,
  onFitZoom: () => void,
) {
  const focusFullScreen = useRef(false)
  const expanded = useRef(fullScreen)
  // biome-ignore lint/correctness/useExhaustiveDependencies: leaving full screen is what moves the focus
  useLayoutEffect(() => {
    if (focusFullScreen.current) {
      focusFullScreen.current = false
      const action = toolbar.current?.querySelector<HTMLElement>(
        '[aria-label="More artifact tools"], [aria-label="Artifact actions"]',
      )
      action?.focus({ preventScroll: true })
    }
    if (expanded.current !== fullScreen) {
      expanded.current = fullScreen
      onFitZoom()
    }
  }, [fullScreen, toolbar])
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
  const { folder, view, layout, feedback, canvasMode, setCanvasMode, editor } = viewer
  const [own, setOwn] = useState<CanvasMode>("design")
  const editing = editor?.on === true
  const close = () => (editing ? editor.setView("page") : setCanvasMode(null))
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
  const { selection } = feedback
  return (
    <ArtifactPageCanvas
      canvas={viewer.canvas}
      fragment={view.fragment}
      armed={feedback.armed}
      mark={feedback.choose}
      selection={feedback.words}
      onSelection={feedback.setWords}
      disarm={feedback.disarm}
      places={selection.places.length}
      adding={selection.adding}
      pins={viewer.pins}
      tellRef={viewer.tellRef}
      edit={editor?.frame}
      onEdit={editor?.onSaid}
      onSnapshot={changes.onSnapshot}
      changes={changes}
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
      pageManager={folder.pageManager}
      managing={viewer.managing}
      onCloseManage={() => viewer.setManaging(false)}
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
  return <PageOnCanvas {...props} />
}

export function ArtifactPage(props: ArtifactPageProps) {
  const { artifact, collection, fullScreen, onFullScreen, rail } = props
  const viewer = useArtifactViewer(props)
  const { view, feedback, overview, setOverview } = viewer
  const requestFullScreen = useFullScreenSync(fullScreen, viewer.toolbar, onFullScreen, view.fit)
  const onKey = useArtifactPageKeys({
    canvas: viewer.canvas,
    fragment: view.fragment,
    fullScreen,
    onFullScreen,
    step: view.step,
    onResetZoom: view.resetZoom,
    armed: feedback.armed,
    disarm: feedback.disarm,
  })
  useCommandKeys({ sidebar: fullScreen ? undefined : rail?.onToggle })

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
      <PageBody viewer={viewer} props={props} onKey={onKey} />
    </div>
  )
}
