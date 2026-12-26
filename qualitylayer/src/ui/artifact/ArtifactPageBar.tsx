// The viewer's bar with what the page being looked at says to it: how far it folds, which page Export
// means, and what Annotate, Edit, Variations and Source each put away as they open.

import type { Artifact } from "../../core/artifact/format.ts"
import { agoPhrase } from "../hooks.ts"
import { ArtifactPageToolbar } from "./ArtifactPageToolbar.tsx"
import type { ArtifactPageProps } from "./artifact-page-props.ts"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import { useToolbarFold } from "./use-toolbar-fold.ts"

/** The bar gives up its parts one after the other as its room shrinks; Edit's tools have more to give. */
function mostFolds(joined: boolean, editing: boolean): number {
  if (editing) return 5
  return joined ? 6 : 3
}

const updatedWords = (artifact: Artifact | null) =>
  artifact !== null && artifact.updated > 0 ? `Updated ${agoPhrase(artifact.updated)}` : ""

/** Edit ends, and its agent hears of it, before another page of the artifact takes the place. */
function switchTo({ editor, folder }: ArtifactViewer, file: string | null) {
  if (!editor?.on) {
    folder.switchPage(file)
    return
  }
  void editor.done().then((ended) => {
    if (ended) folder.switchPage(file)
  })
}

export function ArtifactPageBar({
  viewer,
  props,
  requestFullScreen,
}: {
  viewer: ArtifactViewer
  props: ArtifactPageProps
  requestFullScreen: (on: boolean) => void
}) {
  const { folder, view, feedback, changes, editor, page, canvasMode, setCanvasMode, target } =
    viewer
  const { artifact, manager, title, compact = false, inHeader = false, fullScreen } = props
  const barRoom = viewer.toolbarRoom || viewer.room
  const joined = inHeader && !fullScreen
  const editing = editor?.on === true
  const narrow = compact || (!joined && barRoom > 0 && barRoom < 1100)
  const foldKey = [
    ...[viewer.toolbarRoom, title, folder.current?.file ?? "", fullScreen, narrow],
    ...[Boolean(props.share), Boolean(props.agent), joined ? Math.round(barRoom / 8) : ""],
    ...[viewer.variations.count, viewer.inCanvas, editing],
  ].join("|")
  const fold = useToolbarFold(viewer.toolbar, barRoom, foldKey, mostFolds(joined, editing))
  const inTarget = canvasMode !== null && target !== undefined
  return (
    <ArtifactPageToolbar
      toolbar={viewer.toolbar}
      toolbarHost={props.toolbarHost}
      inHeader={inHeader}
      fullScreen={fullScreen}
      compact={compact}
      narrow={narrow}
      header={props.header}
      menu={props.menu ?? null}
      back={props.back}
      title={title}
      updated={updatedWords(artifact)}
      paged={folder.paged}
      pages={folder.pages}
      current={folder.current}
      entryPage={folder.entryPage}
      pageMarks={props.pageMarks}
      relation={props.relation}
      onSwitchPage={(file) => switchTo(viewer, file)}
      fold={fold}
      zoom={view.zoom}
      scale={view.scale}
      theme={view.theme}
      viewport={view.viewport}
      onStep={view.step}
      onResetZoom={view.resetZoom}
      onTheme={view.setTheme}
      onViewport={view.onViewport}
      rail={props.rail}
      agent={props.agent}
      share={props.share}
      canMark={feedback.marks}
      feedbackButton={feedback.button}
      armed={feedback.armed}
      onToggleFeedback={() => {
        setCanvasMode(null)
        feedback.setWords(null)
        changes.dismiss()
        feedback.setArmed((was) => !was)
      }}
      editor={editor}
      variations={viewer.variations.count}
      onStartEdit={() => {
        setCanvasMode(null)
        viewer.setManaging(false)
        feedback.setArmed(false)
        changes.dismiss()
        editor?.start()
      }}
      manager={manager}
      artifact={artifact}
      views={
        viewer.canVary || canvasMode !== null
          ? {
              value: canvasMode === null ? "page" : "variations",
              count: viewer.variations.count,
              onChange: (next) => setCanvasMode(next === "page" ? null : "design"),
            }
          : undefined
      }
      pageHtml={inTarget ? target.html : page.html}
      exportWidth={canvasMode ? target?.width : undefined}
      shownFile={folder.shownFile}
      exportSection={canvasMode ? target?.section || undefined : view.exportSection}
      exportState={canvasMode ? target?.state : view.activeState}
      loadPage={props.loadPage}
      actions={props.actions}
      moreItems={props.moreItems}
      pageManager={folder.pageManager}
      hasCollection={Boolean(props.collection)}
      status={props.status}
      onToggleManage={() => {
        setCanvasMode(null)
        editor?.setView("page")
        viewer.setManaging((was) => !was)
      }}
      onOpenOverview={() => viewer.setOverview(true)}
      onOpenBrowser={() =>
        props.onOpenBrowser({ file: folder.shownFile ?? undefined, section: view.partInView() })
      }
      onLeaveFullScreen={() => requestFullScreen(false)}
      notice={props.notice}
    />
  )
}
