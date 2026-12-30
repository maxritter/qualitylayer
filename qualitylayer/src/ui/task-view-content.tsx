import { useState } from "react"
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
  cover,
}: {
  cover: (hide: boolean) => void
  parts: TaskViewParts
  asides: TaskAsides
  file: string
}) {
  const { c, props, surfaceProps } = parts
  const { api, go, reload, railOpen, resizing, fullScreen, onFullScreen, menu } = props
  return (
    <TaskArtifactFrame
      {...asides}
      resizing={resizing}
      railShown={railOpen && !fullScreen}
      compact={c.compact}
      effectiveRailWidth={c.effectiveRailWidth}
      surfaceProps={surfaceProps}
      costData={c.cost.data}
      api={api}
      task={c.task}
      artifacts={c.artifacts}
      artifactFile={file}
      artifactFrom={c.artifactFrom.current}
      artifactReturnFull={c.artifactReturnFull.current}
      artifactReturnReading={c.artifactReturnReading.current}
      tabs={c.derived.tabs}
      bindArtifactContext={c.bindArtifactContext}
      version={props.version + c.slow + props.artifacts}
      go={go}
      railOpen={railOpen}
      cover={cover}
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
  // Comments can borrow the sidebar's space without changing the saved task layout.
  const [covered, cover] = useState(false)
  const parts = useTaskViewParts(
    covered
      ? {
          ...props,
          railOpen: false,
          onRail: (open) => {
            cover(false)
            props.onRail(open)
          },
        }
      : props,
  )
  const asides = taskAsides(parts)
  const file = parts.c.artifactFile
  if (covered && file === null) cover(false)
  if (file !== null)
    return <TaskArtifactPage cover={cover} parts={parts} asides={asides} file={file} />
  return <TaskPage parts={parts} asides={asides} />
}
