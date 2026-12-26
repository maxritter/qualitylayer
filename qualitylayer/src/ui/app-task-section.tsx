// The task's place in the shell: its page once it is read, until then the outline that waits for it.

import type { TaskDetail } from "./api.ts"
import type { AppRoutesProps } from "./app-route-props.ts"
import type { Route } from "./hooks.ts"
import type { BuildLaunchSelection } from "./ImplementStart.tsx"
import { PageBoundary } from "./kit/PageBoundary.tsx"
import { viewedFactoryStage } from "./model-tabs-factory.ts"
import { projectFacts } from "./sidebar/project-model.ts"
import { StartContext } from "./start-context.ts"
import { TaskLoading } from "./TaskLoading.tsx"
import { TaskView } from "./TaskView.tsx"

type TaskRoute = Extract<Route, { view: "task" }>

function TaskOpening({ p, route }: { p: AppRoutesProps; route: TaskRoute }) {
  return (
    <TaskLoading
      title={p.opening?.title}
      project={
        p.opening
          ? projectFacts({ id: p.opening.project, name: p.opening.projectName }, p.looks)
          : undefined
      }
      view={route.doc}
      menu={p.opening && p.listToggle && !p.compact ? { onOpen: p.setNavOpen } : null}
      error={p.openTaskError}
      onRetry={p.reloadOpenTask}
      onHome={() => p.go({ view: "home" })}
      onSearch={p.openCommandBox}
      railWidth={
        p.railOpen && !p.compact ? (p.terminalLayout?.width ?? p.railWidthFallback) : undefined
      }
    />
  )
}

function OpenTask({ p, route, task }: { p: AppRoutesProps; route: TaskRoute; task: TaskDetail }) {
  return (
    <StartContext.Provider
      value={{
        task,
        config: p.config,
        installed: p.subagents?.filter((entry) => entry.runnable).map((entry) => entry.agent),
        launchAgents: p.subagents ?? undefined,
        runSupport: p.runs?.support,
        saveConfig: p.changeConfig,
        openSettings: (agent) =>
          p.go({ view: "settings", tab: "models", ...(agent ? { modelAgent: agent } : {}) }),
        recordStart: async (id, choice) => {
          await p.api.start(id, choice)
        },
      }}
    >
      <PageBoundary kind="task" title="This task could not be shown" page={task.id}>
        <TaskView
          contextTarget={p.draftTarget}
          task={task}
          plainTerminal={p.plainTerminal}
          plainTerminalShown={p.workspaceMode === "shell"}
          archiveRequest={p.chatArchive?.task === task.id ? p.chatArchive.request : undefined}
          onArchiveRequested={p.consumeChatArchive}
          planControls={p.planControls?.task === route.id ? p.planControls.controls : undefined}
          doc={route.doc}
          at={route.at}
          focusSurface={route.focus}
          viewedStageId={viewedFactoryStage(task, route)}
          viewedAttemptId={route.attemptId}
          version={p.streamedTaskFiles}
          activity={p.streamedTaskSlow}
          artifacts={p.streamedArtifacts}
          theme={p.theme}
          api={p.api}
          go={p.go}
          reload={p.reloadTask}
          onQuestionAnswer={p.previewAnswer}
          onVisibleTask={p.showVisibleTask}
          onCopy={p.onCopy}
          onBuildLaunch={(selection: BuildLaunchSelection) =>
            p.rememberTaskLaunch(route.id, {
              agent: selection.agent,
              model: selection.model,
              effort: selection.effort,
              runWhere: selection.runWhere,
            })
          }
          onArtifactContext={p.bindArtifact}
          railOpen={p.railOpen}
          onRail={p.railToggle}
          railSize={p.railFit}
          resizing={p.resizing}
          onResizing={p.setResizing}
          fullScreen={p.fullScreen}
          onFullScreen={p.askFullScreen}
          menu={p.artifactMenu}
        />
      </PageBoundary>
    </StartContext.Provider>
  )
}

export function AppTaskSection({ p }: { p: AppRoutesProps }) {
  const { route, openTask } = p
  if (route.view !== "task") return null
  if (openTask === null || openTask.id !== route.id) return <TaskOpening p={p} route={route} />
  return <OpenTask p={p} route={route} task={openTask} />
}
