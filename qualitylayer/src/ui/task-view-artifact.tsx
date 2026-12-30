import { cn } from "cn"
import { type ReactNode, useEffect } from "react"
import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import type { Api, TaskCost, TaskDetail } from "./api.ts"
import type { ArtifactPageMark } from "./artifact/ArtifactPage.tsx"
import type { ArtifactFeedbackAddress } from "./artifact/feedback-api.ts"
import { backWords, TaskArtifactView, type useTaskArtifacts } from "./artifact/TaskArtifact.tsx"
import { setDocumentFullSize, setDocumentReturn } from "./docs/mode.ts"
import type { Route } from "./hooks.ts"
import type { TaskSurfaceProps } from "./interaction/props.ts"
import { defaultDoc, type StageTab, viewedStep } from "./model.ts"
import { artifactMark } from "./quick-ask/task-marks.ts"
import { useCodeOpen } from "./review-workspace/open.ts"
import { TaskBarProvider } from "./shell/bar-slots.tsx"

export function TaskArtifactFrame(opts: {
  reviewWorkspace: ReactNode
  resizing: boolean
  railShown: boolean
  compact: boolean
  effectiveRailWidth: number
  surfaceProps: TaskSurfaceProps
  costData: TaskCost | null
  api: Api
  task: TaskDetail
  artifacts: ReturnType<typeof useTaskArtifacts>
  artifactFile: string
  artifactFrom: string | null
  artifactReturnFull: boolean
  artifactReturnReading: { taskId: string; view: string } | null
  tabs: StageTab[]
  bindArtifactContext: (address: ArtifactFeedbackAddress, title: string) => void
  version: number
  go: (route: Route) => void
  cover: (hide: boolean) => void
  railOpen: boolean
  closeSidebar: () => void
  reopenSidebar: () => void
  fullScreen: boolean
  at?: string
  onFullScreen: (on: boolean) => void
  menu: { compact: boolean; onOpen: () => void } | null
  markTarget: ContextDraftTarget | null
  closed: boolean
  reload: () => void
  quickAsk: ReactNode
  sidebarColumn: ReactNode
  taskDialogs: ReactNode
}) {
  const {
    reviewWorkspace,
    resizing,
    railShown,
    compact,
    effectiveRailWidth,
    surfaceProps,
    costData,
    api,
    task,
    artifacts,
    artifactFile,
    artifactFrom,
    artifactReturnFull,
    artifactReturnReading,
    tabs,
    bindArtifactContext,
    version,
    go,
    railOpen,
    closeSidebar,
    reopenSidebar,
    fullScreen,
    at,
    onFullScreen,
    menu,
    markTarget,
    closed,
    reload,
    quickAsk,
    sidebarColumn,
    taskDialogs,
  } = opts
  const fromTab =
    tabs.find((t) => t.step === viewedStep(artifactFrom ?? "")) ??
    tabs.find((t) => t.key === defaultDoc(task))
  // Code opens under the task's two rows; full screen has none.
  const codeOpen = useCodeOpen(task.id)
  useEffect(() => {
    if (codeOpen && fullScreen) onFullScreen(false)
  }, [codeOpen, fullScreen, onFullScreen])
  return (
    <TaskBarProvider>
      <div
        className={cn(
          "ir-task-frame grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)]",
          !resizing && "transition-[grid-template-columns] duration-200 ease-ql",
        )}
        style={{
          gridTemplateColumns:
            railShown && !compact ? `minmax(0,1fr) ${effectiveRailWidth}px` : "minmax(0,1fr) 0px",
        }}
        data-testid="task-view"
        data-rail={railShown ? "open" : "closed"}
      >
        <TaskArtifactView
          surface={surfaceProps}
          cost={costData}
          api={api}
          task={task}
          state={artifacts}
          file={artifactFile}
          chooseDraft={
            artifactFrom === null ? (id, doc) => go({ view: "task", id, doc }) : undefined
          }
          onArtifactContext={bindArtifactContext}
          version={version}
          back={{
            label: backWords(fromTab?.label ?? "the task"),
            onClick: () => {
              onFullScreen(false)
              setDocumentFullSize(artifactReturnFull)
              setDocumentReturn(artifactReturnReading)
              go({
                view: "task",
                id: task.id,
                doc: artifactFrom ?? fromTab?.key ?? defaultDoc(task),
              })
            },
          }}
          rail={{
            open: railOpen,
            cover: opts.cover,
            onToggle: () => (railOpen ? closeSidebar() : reopenSidebar()),
          }}
          fullScreen={fullScreen}
          section={at}
          onFullScreen={onFullScreen}
          menu={menu}
          {...(markTarget !== null && !closed
            ? {
                request: (mark: ArtifactPageMark, title: string) =>
                  artifactMark(task, markTarget, title, artifactFile, mark),
              }
            : {})}
          reload={reload}
        />
        {reviewWorkspace}
        {quickAsk}
        {fullScreen ? <div /> : sidebarColumn}
      </div>
      {taskDialogs}
    </TaskBarProvider>
  )
}
