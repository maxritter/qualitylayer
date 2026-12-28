import { defaultAgentView } from "../core/config-values.ts"
import {
  type ConversationActions,
  ConversationActionsContext,
} from "./agent-window/conversation/actions.ts"
import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import { RunDock } from "./agent-window/Dock.tsx"
import type { useTerminalLayout } from "./agent-window/layout.tsx"
import type { TaskAgentControls } from "./agent-window/task-controls.ts"
import type { Config, SubagentModels, TaskDetail, TaskSummary } from "./api.ts"
import { renderDockAgentEmpty } from "./app-dock-empty.tsx"
import type { ArtifactFeedbackAddress, ArtifactFeedbackApi } from "./artifact/feedback-api.ts"
import type { ClipboardText } from "./clipboard.ts"
import type { Route } from "./hooks.ts"
import type { AgentLaunchValue } from "./run/AgentLaunchFields.tsx"
import { AgentSwitchDialog } from "./run/AgentSwitch.tsx"
import { ShellBar } from "./run/AgentTab.tsx"
import { AgentTabMenu, type AgentTabMode } from "./run/AgentTabMenu.tsx"
import { canSwitchTaskAgent } from "./run/agent-switch.ts"
import { taskApprovalReady } from "./run/approval-ready.ts"
import { continueOutsideLead } from "./run/OutsideLead.tsx"
import type { RunWindow, useOptionalRuns } from "./run-context.tsx"

export type AppDockProps = {
  route: Route
  go: (route: Route) => void
  routeScope: string
  workspaceKey: string
  workspaceMode: AgentTabMode
  changeWorkspaceMode: (mode: AgentTabMode) => void
  artifactDetail: boolean
  artifactAddress: ArtifactFeedbackAddress | null
  standaloneArtifactAddress: ArtifactFeedbackAddress | null
  artifactBinding: { route: string; address: ArtifactFeedbackAddress; title: string } | null
  artifactFeedback: ArtifactFeedbackApi | undefined
  artifactRun: RunWindow | null
  shellRun: RunWindow | undefined
  shellLive: boolean
  plainTerminal: { live: boolean; open: () => void }
  closeShell: () => Promise<void>
  outside: boolean
  showOutside: (open: boolean) => void
  draftTarget: ContextDraftTarget | undefined
  openTask: TaskDetail | null
  allTasks: TaskSummary[]
  config: Config | null
  subagents: SubagentModels[] | null
  runs: ReturnType<typeof useOptionalRuns>
  terminalLayout: ReturnType<typeof useTerminalLayout>
  conversationActions: ConversationActions
  bindPlanControls: (controls: TaskAgentControls | undefined) => void
  taskLaunchChoices: Record<string, AgentLaunchValue>
  rememberTaskLaunch: (id: string, choice: AgentLaunchValue) => void
  onCopy: (text: ClipboardText, note: string) => Promise<boolean>
  agentSwitch: { task: string; previous: RunWindow } | undefined
  setAgentSwitch: (v: { task: string; previous: RunWindow } | undefined) => void
}

function renderDockAgentMenu(props: AppDockProps, live: boolean) {
  const {
    route,
    openTask,
    workspaceMode,
    shellLive,
    shellRun,
    plainTerminal,
    changeWorkspaceMode,
    closeShell,
    artifactDetail,
    artifactAddress,
    artifactBinding,
    showOutside,
  } = props
  const approvalReady =
    route.view === "task" &&
    openTask &&
    (openTask.outside !== undefined || openTask.answers === "terminal")
      ? taskApprovalReady(openTask) !== null
      : false
  const canOutside =
    (artifactDetail && artifactAddress && artifactBinding) ||
    (route.view === "task" && openTask?.id === route.id)
  return (
    <AgentTabMenu
      approvalReady={approvalReady}
      mode={workspaceMode}
      live={live}
      shellLive={shellLive}
      canClose={shellRun?.viewer?.canStop !== false}
      onShell={plainTerminal.open}
      onBack={() => changeWorkspaceMode("agent")}
      onClose={() => void closeShell()}
      {...(route.view === "task" && openTask?.outside
        ? {
            onContinueHere: () => continueOutsideLead(route.id),
          }
        : {})}
      {...(canOutside ? { onOutside: () => showOutside(true) } : {})}
    />
  )
}

function canShowAgentSwitchDialog(props: AppDockProps): boolean {
  const { agentSwitch, route, openTask, runs } = props
  if (!agentSwitch || route.view !== "task") return false
  if (openTask?.id !== agentSwitch.task || route.id !== agentSwitch.task) return false
  if (!runs?.runs.some((run) => run.id === agentSwitch.previous.id)) return false
  return canSwitchTaskAgent(openTask, agentSwitch.previous)
}

function deriveDockFlags(props: AppDockProps) {
  const {
    route,
    routeScope,
    workspaceMode,
    standaloneArtifactAddress,
    artifactRun,
    shellRun,
    openTask,
    runs,
  } = props
  const taskMatch = route.view === "task" && openTask?.id === route.id
  // A Chat and an open factory hold their own session beside what they show.
  const hideDock =
    (route.view === "factories" && route.factoryId !== undefined) ||
    (taskMatch && openTask.type === "chat" && workspaceMode !== "shell")
  const canContinue =
    taskMatch &&
    workspaceMode === "agent" &&
    Boolean(runs?.support?.supported && runs.support.canStart)
  const agentRunId =
    workspaceMode === "shell"
      ? (shellRun?.id ?? null)
      : route.view === "artifact" || route.view === "product"
        ? (artifactRun?.id ?? null)
        : undefined
  const agentScopeKey = standaloneArtifactAddress
    ? `artifact:${standaloneArtifactAddress.scope}:${standaloneArtifactAddress.id}:${standaloneArtifactAddress.file}`
    : route.view === "task"
      ? `task:${route.id}`
      : routeScope
  return { taskMatch, hideDock, canContinue, agentRunId, agentScopeKey }
}

function renderDockSwitchDialog(props: AppDockProps) {
  const { openTask, agentSwitch, config, subagents, setAgentSwitch, terminalLayout } = props
  if (!canShowAgentSwitchDialog(props) || !openTask || !agentSwitch) return null
  return (
    <AgentSwitchDialog
      key={`${agentSwitch.task}:${agentSwitch.previous.id}:${agentSwitch.previous.generation}`}
      task={openTask}
      previous={agentSwitch.previous}
      config={config}
      installed={subagents}
      onClose={() => setAgentSwitch(undefined)}
      onStarted={() => terminalLayout?.setPanel("terminal")}
    />
  )
}

export function AppRunDock(props: AppDockProps) {
  const {
    route,
    go,
    workspaceMode,
    changeWorkspaceMode,
    artifactDetail,
    shellRun,
    draftTarget,
    openTask,
    allTasks,
    config,
    conversationActions,
    bindPlanControls,
    setAgentSwitch,
  } = props
  const { taskMatch, hideDock, canContinue, agentRunId, agentScopeKey } = deriveDockFlags(props)
  const taskOrArtifact = route.view === "task" || artifactDetail
  const continueAgent =
    canContinue && openTask && route.view === "task"
      ? {
          available: canSwitchTaskAgent.bind(null, openTask),
          open: (run: RunWindow) => setAgentSwitch({ task: route.id, previous: run }),
        }
      : undefined
  const agentHeader =
    workspaceMode === "shell" && taskOrArtifact ? (
      <ShellBar folder={shellRun?.cwd || undefined} onBack={() => changeWorkspaceMode("agent")} />
    ) : undefined
  return (
    <>
      <ConversationActionsContext.Provider value={conversationActions}>
        {hideDock ? null : (
          <RunDock
            continueAgent={continueAgent}
            contextTarget={draftTarget}
            keepSessionControls
            onTaskControls={
              route.view === "task" && workspaceMode !== "shell" ? bindPlanControls : undefined
            }
            agentView={defaultAgentView(config ?? undefined)}
            onOpenTaskFile={(task, name) => go({ view: "task", id: task, doc: name })}
            taskAgent={
              route.view === "task" || route.view === "artifact" || route.view === "product"
            }
            followOutside={taskMatch && openTask?.outside !== undefined}
            agentRunId={agentRunId}
            agentHeader={agentHeader}
            agentMenu={taskOrArtifact ? (live) => renderDockAgentMenu(props, live) : undefined}
            agentScopeKey={agentScopeKey}
            agentEmpty={renderDockAgentEmpty(props)}
            taskTitles={Object.fromEntries(allTasks.map((task) => [task.id, task.title]))}
            currentTask={route.view === "task" ? route.id : undefined}
          />
        )}
      </ConversationActionsContext.Provider>
      {renderDockSwitchDialog(props)}
    </>
  )
}
