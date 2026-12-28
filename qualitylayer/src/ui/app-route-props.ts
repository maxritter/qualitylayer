// What the shell hands to the pages it routes to.

import type { DefaultsAgent } from "../core/config-values.ts"
import type { LookPatch, ProjectLooks } from "../core/project-look.ts"
import type { AnsweredQuestion } from "../core/task/question.ts"
import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import type { useTerminalLayout } from "./agent-window/layout.tsx"
import type { TaskAgentControls } from "./agent-window/task-controls.ts"
import type {
  Api,
  Config,
  HomeQuestion,
  Identity,
  Licence,
  Project,
  SubagentModels,
  TaskDetail,
  TaskSummary,
} from "./api.ts"
import type { FactoryStart, OpenSharedAsk } from "./app-workspace.ts"
import type { ArtifactFeedbackAddress, ArtifactFeedbackApi } from "./artifact/feedback-api.ts"
import type { useArtifactsOverview } from "./artifacts/useArtifacts.ts"
import type { ClipboardText } from "./clipboard.ts"
import type { Route } from "./hooks.ts"
import type { useLicenceGate } from "./licence-gate.tsx"
import type { Need } from "./model.ts"
import type { NewTaskCard } from "./new-task-card.ts"
import type { StoredWidth } from "./Resizer.tsx"
import type { AgentLaunchValue } from "./run/AgentLaunchFields.tsx"
import type { AgentTabMode } from "./run/AgentTabMenu.tsx"
import type { RunWindow, useOptionalRuns } from "./run-context.tsx"
import type { SetupPageApi } from "./Setup.tsx"
import type { NewPick } from "./sidebar/NewMenu.tsx"
import type { Updates } from "./Updates.tsx"

export type AppRoutesProps = {
  api: Api
  productionApi: boolean
  setup: SetupPageApi
  route: Route
  go: (route: Route, replace?: boolean) => void
  restored: boolean
  firstRun: boolean
  firstRead: boolean
  theme: "light" | "dark"
  config: Config | null
  identity: Identity | null
  licence: Licence | null
  licenceGate: ReturnType<typeof useLicenceGate>
  subagents: SubagentModels[] | null
  allProjects: Project[]
  allTasks: TaskSummary[]
  looks: ProjectLooks
  /** The one order and hidden flags of the projects, saved for every list that shows them. */
  changeLook: (projectId: string, patch: LookPatch) => void
  changeOrder: (ids: string[]) => void
  homeQuestions: HomeQuestion[]
  reloadHomeQuestions: () => void
  reloadTasks: () => void
  project: string
  agent: string
  need: Need
  setNeed: (need: Need) => void
  newTask: boolean
  /** The New task card's shared half, for the card open on Home. */
  newTaskCard: NewTaskCard | null
  newTaskDraft: string
  newTaskTargetName: string | undefined
  openNewTask: (button: HTMLElement, pick?: NewPick) => void
  openNewTaskOn: (projectId: string, request: string, button: HTMLElement) => void
  openNewTaskWith: (factory: FactoryStart, button: HTMLElement) => void
  openShared: (button: HTMLElement | null, ask?: OpenSharedAsk) => void
  setNewTaskAgent: (agent: DefaultsAgent | null) => void
  discardUnfinished: () => void
  onTour: (at: number) => void
  persistSetting: (patch: unknown) => Promise<string | null>
  saveSetting: (patch: unknown) => Promise<string | null>
  changeConfig: (patch: unknown) => Promise<void>
  onCopy: (text: ClipboardText, note: string) => Promise<boolean>
  updates: Updates
  artifactsOverview: ReturnType<typeof useArtifactsOverview>
  artifactsVersion: number
  artifactFeedback: ArtifactFeedbackApi | undefined
  artifactRun: RunWindow | null
  bindArtifact: (address: ArtifactFeedbackAddress, title: string) => void
  width: number
  compact: boolean
  listToggle: boolean
  setNavOpen: () => void
  railOpen: boolean
  railToggle: (open: boolean) => void
  railFit: StoredWidth
  railWidthFallback: number
  resizing: boolean
  setResizing: (v: boolean) => void
  fullScreen: boolean
  askFullScreen: (on: boolean) => void
  artifactMenu: { compact: boolean; onOpen: () => void } | null
  openTask: TaskDetail | null
  openTaskError: Error | null
  reloadOpenTask: () => void
  opening: TaskSummary | undefined
  runs: ReturnType<typeof useOptionalRuns>
  terminalLayout: ReturnType<typeof useTerminalLayout>
  draftTarget: ContextDraftTarget | undefined
  plainTerminal: { live: boolean; open: () => void }
  workspaceMode: AgentTabMode
  chatArchive: { task: string; request: number } | null
  consumeChatArchive: (request: number) => void
  planControls: { task: string | null; controls: TaskAgentControls | undefined } | undefined
  streamedTaskFiles: number
  streamedTaskSlow: number
  streamedArtifacts: number
  reloadTask: () => void
  previewAnswer: (id: string, answer: AnsweredQuestion | null) => void
  showVisibleTask: (task: TaskDetail) => void
  rememberTaskLaunch: (id: string, choice: AgentLaunchValue) => void
  openCommandBox: () => void
}
