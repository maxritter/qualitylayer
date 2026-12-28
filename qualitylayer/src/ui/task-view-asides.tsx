// What stands beside a task's page and over it: the sidebar, the quick field, the review of the change
// and the dialogs. An artifact's page and a step's page share them.

import type { ReactNode } from "react"
import { planningOver, TaskArtifactsTab } from "./artifact/TaskArtifact.tsx"
import { QuickAskHost } from "./quick-ask/QuickAsk.tsx"
import { openQuickAsk } from "./quick-ask/store.ts"
import { codeMark } from "./quick-ask/task-marks.ts"
import { type MarkRoute, ReviewWorkspaceHost } from "./review-workspace/Host.tsx"
import type { CodeMark } from "./review-workspace/ReviewWorkspace.tsx"
import { RightSidebar } from "./sidebar/RightSidebar.tsx"
import { TaskDialogs } from "./task-view/TaskDialogs.tsx"
import { TaskBuildDialog } from "./task-view-dialogs.tsx"
import { TaskSidebarColumn } from "./task-view-header.tsx"
import type { TaskViewParts } from "./task-view-parts.tsx"

export type TaskAsides = {
  quickAsk: ReactNode
  sidebarColumn: ReactNode
  reviewWorkspace: ReactNode
  taskDialogs: ReactNode
}

/** Marking code in the review asks the task's session about it; a closed task takes no marks. */
function codeMarker({ c }: TaskViewParts) {
  const { markTarget } = c
  if (markTarget === null || c.derived.closed) return undefined
  return (mark: CodeMark, route: MarkRoute) =>
    openQuickAsk(codeMark(c.task, markTarget, mark, route))
}

function taskSidebar({ c, props, surfaceProps }: TaskViewParts): ReactNode {
  return (
    <RightSidebar
      surface={surfaceProps}
      open={props.railOpen}
      tab={c.sidebarState.sideTab}
      onTab={c.sidebarState.setSideTab}
      artifactCount={c.artifacts.count}
      artifactsNew={c.artifacts.fresh}
      filesFirst={c.outsideTask}
      onClose={c.sidebarState.closeSidebar}
      focusKey={c.sidebarState.focusKey}
      sheet={c.compact}
      headerToggle
      artifacts={(afterDrafts) => (
        <TaskArtifactsTab
          planned={planningOver(c.task)}
          state={c.artifacts}
          current={
            c.artifactFile !== null ? { where: c.artifacts.where, file: c.artifactFile } : null
          }
          onOpen={c.openArtifact}
          afterDrafts={afterDrafts}
        />
      )}
    />
  )
}

export function taskAsides(parts: TaskViewParts): TaskAsides {
  const { c, props } = parts
  const { api, reload, onCopy, onRail, onResizing, railOpen, railSize, fullScreen } = props
  const onMarkCode = codeMarker(parts)
  const sidebar = taskSidebar(parts)
  const quickAsk =
    c.markTarget !== null ? (
      <QuickAskHost
        task={c.task.id}
        agentName={c.derived.agent.name}
        show={c.sidebarState.showConversation}
      />
    ) : null
  const sidebarColumn = (
    <TaskSidebarColumn
      effectiveRailOpen={railOpen}
      compact={c.compact}
      terminalRightActive={Boolean(c.terminalLayout?.rightActive)}
      railSize={railSize}
      onResizing={onResizing}
      closeSidebar={c.sidebarState.closeSidebar}
      sidebar={sidebar}
    />
  )
  const reviewWorkspace = (
    <ReviewWorkspaceHost
      key={c.task.id}
      task={c.task}
      api={api}
      activity={c.slow}
      shown={[c.view, props.viewedStageId, props.viewedAttemptId].join()}
      reload={reload}
      {...(onMarkCode ? { onMark: onMarkCode } : {})}
    />
  )
  const taskDialogs = (
    <TaskDialogs
      key="task-dialogs"
      task={c.task.id}
      compact={c.compact}
      fullScreen={fullScreen}
      sidebarOpen={railOpen}
      foregroundOpen={c.approval.implementationChoice === c.task.id}
      onSidebarChange={(nextOpen) => (nextOpen ? onRail(true) : c.sidebarState.closeSidebar())}
      sidebar={sidebar}
    >
      <TaskBuildDialog
        task={c.task}
        approval={c.approval}
        foreground={c.foreground}
        artifacts={c.artifacts}
        onCopy={onCopy}
      />
    </TaskDialogs>
  )
  return { quickAsk, sidebarColumn, reviewWorkspace, taskDialogs }
}
