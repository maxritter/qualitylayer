import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import type { TaskAgentControls } from "./agent-window/task-controls.ts"
import type { Api, TaskDetail } from "./api.ts"
import type { ArtifactFeedbackAddress } from "./artifact/feedback-api.ts"
import type { ClipboardCopy } from "./clipboard.ts"
import type { Route } from "./hooks.ts"
import type { BuildLaunchSelection } from "./ImplementStart.tsx"
import { defaultDoc, PULL_REQUEST_VIEW, stepView, viewedStep } from "./model.ts"
import type { StoredWidth } from "./Resizer.tsx"
import { hasPullRequestPage } from "./steps/verify/pull-request-view.ts"

export type TaskViewProps = {
  contextTarget?: ContextDraftTarget
  task: TaskDetail
  archiveRequest?: number
  onArchiveRequested?(request: number): void
  planControls?: TaskAgentControls
  plainTerminal?: import("./run/AgentTab.tsx").AgentTabTerminal
  plainTerminalShown?: boolean
  doc: string | null
  /** A heading's slug in `doc` to jump to. */
  at?: string
  /** Optional target surface to focus (e.g. from an OS notification click). */
  focusSurface?: import("./hooks-route.ts").TaskFocusSurface
  /** Viewed factory stage id (strictly separate from executing stage). */
  viewedStageId?: string
  /** Viewed factory attempt id (strictly separate from executing attempt). */
  viewedAttemptId?: string
  /** Moves when the task's files changed on disk. */
  version: number
  /**
   * Moves, at a calm pace, when the task's files changed or its agent showed a sign of life: what
   * the work changed in the checkout and what it cost move with the agent, not with a file. Without
   * it (the demo has no events) `version` stands for it.
   */
  activity?: number
  /** Moves when an artifact's page, note or picture changed. */
  artifacts?: number
  theme: string
  api: Api
  go: (route: Route, replace?: boolean) => void
  reload: () => void
  onQuestionAnswer?: (
    id: string,
    answer: import("../core/task/question.ts").AnsweredQuestion | null,
  ) => void
  onVisibleTask?: (task: TaskDetail) => void
  onCopy: ClipboardCopy
  onBuildLaunch?: (selection: BuildLaunchSelection) => void
  onArtifactContext?: (address: ArtifactFeedbackAddress, title: string) => void
  /** The right sidebar (Comments | Files) is open. */
  railOpen: boolean
  onRail: (open: boolean) => void
  railSize?: StoredWidth
  resizing?: boolean
  onResizing?: (dragging: boolean) => void
  /** An artifact open full screen: both sidebars give way (the App hides its own). */
  fullScreen?: boolean
  onFullScreen?: (on: boolean) => void
  /** The left sidebar is hidden: an artifact's bar brings it back. */
  menu?: { compact: boolean; onOpen: () => void } | null
}

export const RAIL_FALLBACK: StoredWidth = {
  width: 320,
  min: 280,
  max: 600,
  setWidth: () => {},
  reset: () => {},
}

export const VIEWS = new Set(["checkpoint", "implement", "verify", PULL_REQUEST_VIEW])

/** Whether any stage of the task's factory is its build: a large change has that done by other tasks. */
function builds({ factoryRun }: TaskDetail): boolean {
  const stages = Object.values(factoryRun?.pinnedSpec.blueprint.stages ?? {})
  return stages.length === 0 || stages.some(({ stepProjection }) => stepProjection === "implement")
}

/**
 * The view to show. The Implement start card is for a Plan that waits to be started: once the build
 * has begun (or finished), that address shows the build instead of a prompt that no longer applies.
 * Where no stage is the build there is no such page: the stage the task is at shows.
 * The pull request's page gives way to Verify while there is none to read: sent back, or landed without one.
 */
export function viewOf(task: TaskDetail, doc: string | null): string {
  const view = doc ?? defaultDoc(task)
  if (viewedStep(view) === "implement" && !builds(task))
    return stepView(task, task.stage === "plan" ? "plan" : "verify")
  if (view === "implement" && task.action !== "implement") {
    const started = ["implement", "verify", "shipped"].includes(task.stage)
    if (started) return "checkpoint"
  }
  if (view === PULL_REQUEST_VIEW && !hasPullRequestPage(task)) return stepView(task, "verify")
  return view
}
