import { TaskArtifactFrame } from "./task-view-artifact.tsx"
import { type TaskAsides, taskAsides } from "./task-view-asides.tsx"
import { TaskPage } from "./task-view-page.tsx"
import { type TaskViewParts, useTaskViewParts } from "./task-view-parts.tsx"
import type { TaskViewProps } from "./task-view-types.ts"

/** An artifact of the task, in place of its step. */
function TaskArtifactPage({
  parts,
  asides,
  file,
}: {
  parts: TaskViewParts
  asides: TaskAsides
  file: string
}) {
  const { c, props, surfaceProps } = parts
  const { api, go, reload, onCopy, railOpen, resizing, fullScreen, onFullScreen, menu } = props
  return (
    <TaskArtifactFrame
      {...asides}
      resizing={resizing}
      railShown={railOpen && !fullScreen}
      compact={c.compact}
      effectiveRailWidth={c.effectiveRailWidth}
      surfaceProps={surfaceProps}
      costData={c.cost.data}
      topBar={c.topBar}
      api={api}
      task={c.task}
      visibleTask={c.visibleTask}
      artifacts={c.artifacts}
      artifactFile={file}
      artifactFrom={c.artifactFrom.current}
      artifactReturnFull={c.artifactReturnFull.current}
      artifactReturnReading={c.artifactReturnReading.current}
      tabs={c.derived.tabs}
      bindArtifactContext={c.bindArtifactContext}
      version={props.version + c.slow + props.artifacts}
      go={go}
      goToStatus={c.goToStatus}
      onCopy={onCopy}
      open={c.open}
      railOpen={railOpen}
      closeSidebar={c.sidebarState.closeSidebar}
      reopenSidebar={c.sidebarState.reopenSidebar}
      fullScreen={fullScreen}
      at={props.at}
      onFullScreen={onFullScreen}
      menu={menu}
      markTarget={c.markTarget}
      closed={c.derived.closed}
      reload={reload}
    />
  )
}

export function TaskViewContent(props: TaskViewProps) {
  const parts = useTaskViewParts(props)
  const asides = taskAsides(parts)
  const file = parts.c.artifactFile
  if (file !== null) return <TaskArtifactPage parts={parts} asides={asides} file={file} />
  return <TaskPage parts={parts} asides={asides} />
}
