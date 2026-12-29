import type { AppDockProps } from "./app-dock.tsx"
import { artifactFeedbackApi as realArtifactFeedbackApi } from "./artifact/feedback-api.ts"
import { ArtifactAgentLaunch } from "./run/ArtifactAgentLaunch.tsx"
import { OpenTerminal } from "./run/OpenTerminal.tsx"
import { taskAgentEmpty } from "./run/OutsideLead.tsx"
import { TaskAgentLaunch, taskLaunchKey } from "./run/TaskAgentLaunch.tsx"

export function renderDockAgentEmpty(props: AppDockProps) {
  const {
    route,
    workspaceMode,
    workspaceKey,
    artifactDetail,
    artifactAddress,
    standaloneArtifactAddress,
    artifactBinding,
    artifactFeedback,
    shellRun,
    draftTarget,
    subagents,
    config,
    outside,
    showOutside,
    plainTerminal,
    terminalLayout,
    openTask,
    taskLaunchChoices,
    rememberTaskLaunch,
    onCopy,
  } = props
  if (workspaceMode === "shell" && (route.view === "task" || artifactDetail)) {
    return (
      <OpenTerminal
        key={workspaceKey}
        autoStart={!shellRun}
        context={async () => {
          if (standaloneArtifactAddress) {
            return {
              kind: "artifact",
              ...standaloneArtifactAddress,
              revision: (
                await (artifactFeedback ?? realArtifactFeedbackApi).context(
                  standaloneArtifactAddress,
                )
              ).revision,
            }
          }
          if (route.view === "task") return { kind: "task", task: route.id }
          throw new Error("Open a task or artifact first.")
        }}
        onStarted={() => terminalLayout?.setPanel("terminal")}
      />
    )
  }
  if (route.view === "artifact") {
    return artifactAddress && artifactBinding ? (
      <ArtifactAgentLaunch
        contextTarget={draftTarget}
        key={`${artifactAddress.scope}:${artifactAddress.id}:${artifactAddress.file}`}
        address={artifactAddress}
        title={artifactBinding.title}
        installed={subagents}
        config={config}
        outside={outside}
        onOutside={showOutside}
        terminal={plainTerminal}
        contextApi={artifactFeedback}
        onStarted={() => terminalLayout?.setPanel("terminal")}
      />
    ) : undefined
  }
  if (route.view !== "task" || openTask?.id !== route.id) return undefined
  return taskAgentEmpty(
    openTask,
    <TaskAgentLaunch
      contextTarget={draftTarget}
      key={route.id}
      task={openTask}
      config={config}
      outside={outside}
      onOutside={showOutside}
      terminal={plainTerminal}
      installed={subagents}
      value={taskLaunchChoices[taskLaunchKey(openTask)]}
      onChange={(choice) => rememberTaskLaunch(taskLaunchKey(openTask), choice)}
      onCopy={onCopy}
      onStarted={() => terminalLayout?.setPanel("terminal")}
      onBuildOptions={() => {
        window.dispatchEvent(new CustomEvent("qualitylayer:build-options", { detail: openTask.id }))
      }}
    />,
    plainTerminal,
  )
}
