import { toast } from "sonner"
import { parseArtifactReference } from "../core/artifact/reference.ts"
import { modelLabel } from "../core/cost/labels.ts"
import { recordedDecision } from "../core/export/prepare.ts"
import { flattenItems, type Item, type ItemAnswer } from "../core/items.ts"
import { agentName } from "../core/live/liveness.ts"
import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import type { Api, Evidence, TaskDetail } from "./api.ts"
import type { useTaskArtifacts } from "./artifact/TaskArtifact.tsx"
import { BoardLinks } from "./board/BoardLinks.tsx"
import type { ClipboardCopy } from "./clipboard.ts"
import type { Route } from "./hooks.ts"
import type { TaskSurfaceProps, TurnFocusRequest } from "./interaction/props.ts"
import { PULL_REQUEST_VIEW, type StageTab, type stepLineFor } from "./model.ts"
import { runsInApp } from "./outside.ts"
import { openQuickAsk } from "./quick-ask/store.ts"
import { quoteMark } from "./quick-ask/task-marks.ts"
import type { ReaderMark } from "./reader/DocReader.tsx"
import type { RunWindow, useOptionalRuns } from "./run-context.tsx"
import type { SidebarTab } from "./sidebar/RightSidebar.tsx"
import {
  artifactItem,
  artifactFile as pageArtifactFile,
  type StepDocument,
} from "./step-page/document.ts"
import type { StepLive } from "./step-page/live.ts"
import { pullRequestText } from "./steps/verify/pull-request-view.ts"
import type { questionActionsFor } from "./task-view/question-actions.ts"
import type { useBuildHandoff } from "./task-view/useBuildHandoff.ts"
import type { useTaskApproval } from "./task-view/useTaskApproval.ts"

function buildStepLiveBuildHere(opts: {
  approvedUnstarted: boolean
  waitingHere: string | null
  outlineHere: boolean
  planner: RunWindow | null
  startHere: (planner: RunWindow) => Promise<unknown>
}): Pick<StepLive, "buildHere"> {
  const { approvedUnstarted, waitingHere, outlineHere, planner, startHere } = opts
  if (!approvedUnstarted || (waitingHere === null && !(outlineHere && planner !== null))) return {}
  return {
    buildHere: {
      ...(waitingHere !== null ? { waiting: waitingHere } : {}),
      ...(waitingHere === null && outlineHere && planner !== null
        ? {
            offer: {
              lead: `${agentName(planner.agent)}${planner.settings?.model ? ` · ${modelLabel(planner.settings.model)}` : ""}`,
              start: () => startHere(planner),
            },
          }
        : {}),
    },
  }
}

function buildStepLiveMarks(opts: {
  task: TaskDetail
  view: string
  markTarget: ContextDraftTarget | null
  stepDoc: StepDocument | null
  steadyDoc: StepDocument | null
  markdown: string | undefined
  markPassage: (mark: ReaderMark) => void
}) {
  const { task, view, markTarget, stepDoc, steadyDoc, markdown, markPassage } = opts
  const words = view === PULL_REQUEST_VIEW ? pullRequestText(task).body : markdown
  if (markTarget === null || (stepDoc?.markdown ?? words) === undefined) return {}
  const markSource = steadyDoc?.markdown ?? stepDoc?.markdown ?? words
  return {
    mark: (mark: ReaderMark) => markPassage(mark),
    markSource,
    askAbout: (words: string, anchor: Element) =>
      openQuickAsk(quoteMark(task, markTarget, view, markSource ?? "", words, anchor)),
  }
}

function openTaskFileWithToast(api: Api, taskId: string, path: string) {
  void api
    .openFile(taskId, path, "open")
    .then(() => toast.success(`Opened ${path.split("/").pop() ?? path}`))
    .catch((cause: unknown) => toast.error(cause instanceof Error ? cause.message : String(cause)))
}

export function buildStepLive(opts: {
  task: TaskDetail
  api: Api
  reload: () => void
  view: string
  theme: string
  busy: boolean
  forAgent: string | undefined
  artifacts: ReturnType<typeof useTaskArtifacts>
  answer: (item: Item, given: ItemAnswer | null) => void
  markTarget: ContextDraftTarget | null
  stepDoc: StepDocument | null
  steadyDoc: StepDocument | null
  markdown: string | undefined
  markPassage: (mark: ReaderMark) => void
  decide: ReturnType<typeof useTaskApproval>["decide"]
  questionActions: ReturnType<typeof questionActionsFor>
  open: (next: string) => void
  setNeed: (forTask: string, note: string) => Promise<boolean>
  onCopy: ClipboardCopy
  loadArtifact: (name: string) => Promise<string>
  loadEvidence: (name: string) => Promise<Evidence>
  handoff: ReturnType<typeof useBuildHandoff>
  onOpenAgent?: () => void
}): StepLive {
  const {
    task,
    api,
    view,
    theme,
    busy,
    forAgent,
    artifacts,
    answer,
    markTarget,
    stepDoc,
    steadyDoc,
    markdown,
    markPassage,
    decide,
    questionActions,
    open,
    setNeed,
    onCopy,
    loadArtifact,
    loadEvidence,
    handoff,
  } = opts
  return {
    exportFile: api.exportFile,
    exportContext: {
      title: task.title,
      recordedDecision: recordedDecision(task.gate),
    },
    ...buildStepLiveBuildHere({
      approvedUnstarted: handoff.approvedUnstarted,
      waitingHere: handoff.waitingHere,
      outlineHere: handoff.outlineHere,
      planner: handoff.planner,
      startHere: handoff.startHere,
    }),
    buildArtifacts: {
      data: artifacts.list.data?.task ?? null,
      loading: artifacts.list.loading,
      error: artifacts.list.error,
      reload: artifacts.list.reload,
    },
    answer: (id, given) => {
      const item = flattenItems(task.items ?? []).find((i) => i.id === id)
      if (item !== undefined) answer(item, given)
    },
    ...buildStepLiveMarks({ task, view, markTarget, stepDoc, steadyDoc, markdown, markPassage }),
    decide: (decision) => void decide(decision),
    question: questionActions,
    openArtifact: (name) => {
      const reference = parseArtifactReference(name)
      if (reference && (reference.scope === "project" || reference.section))
        artifacts.host.open(reference.file, reference.section)
      else open(pageArtifactFile(name, artifactItem(task.items ?? [], name)))
    },
    setNeed,
    copy: onCopy,
    open: (path) => openTaskFileWithToast(api, task.id, path),
    dir: task.dir,
    copyDoc: {
      branch: task.branch ?? null,
      ...(forAgent !== undefined ? { forAgent } : {}),
      planExport: task.type === "feature" || task.type === "bugfix",
    },
    loadArtifact,
    loadDoc: (name) => api.doc(task.id, name).then((read) => read.markdown),
    loadEvidence,
    loadRecord: (evidence) =>
      api
        .evidence(task.id, evidence)
        .then((e) => (e.kind === "text" ? e.text : `evidence/${e.name}`)),
    theme,
    busy,
    ...(opts.onOpenAgent !== undefined ? { onOpenAgent: opts.onOpenAgent } : {}),
  }
}

function buildSurfaceBuildHere(
  task: TaskDetail,
  handoff: ReturnType<typeof useBuildHandoff>,
): Pick<TaskSurfaceProps, "buildHere"> {
  const { terminalPlanner, buildInTerminal, buildHereReason, planner, waitingHere, buildHere } =
    handoff
  if (terminalPlanner !== null) {
    return {
      buildHere: {
        available: terminalPlanner.waiting === true,
        ...(terminalPlanner.waiting === true
          ? {}
          : { reason: `${agentName(terminalPlanner.agent ?? "")} is no longer waiting` }),
        lead: agentName(terminalPlanner.agent ?? ""),
        route: "terminal" as const,
        start: buildInTerminal,
      },
    }
  }
  if (!runsInApp(task) || task.outside) return {}
  return {
    buildHere: {
      available: buildHereReason === null,
      ...(buildHereReason !== null ? { reason: buildHereReason } : {}),
      freshAvailable: task.stage === "plan" && !task.archived && !task.handedBack,
      defaultMode: task.planHandover ?? "continue",
      ...(planner
        ? {
            lead: `${agentName(planner.agent)}${planner.settings?.model ? ` · ${modelLabel(planner.settings.model)}` : ""}`,
          }
        : {}),
      ...(waitingHere !== null ? { waiting: waitingHere } : {}),
      start: buildHere,
    },
  }
}

export function buildSurfaceProps(opts: {
  task: TaskDetail
  visibleTask: TaskDetail
  api: Api
  view: string
  version: number
  slow: number
  theme: string
  stepLive: StepLive
  step: ReturnType<typeof stepLineFor>
  tabs: StageTab[]
  open: (next: string) => void
  revealQuestion: (origin?: HTMLElement) => boolean
  goToStatus: () => void
  activeTurnFocus: TurnFocusRequest | undefined
  onTurnFocusHandled: (sequence: number) => void
  openDoc: (doc: string, heading?: string) => void
  onCopy: ClipboardCopy
  reload: () => void
  windows: ReturnType<typeof useOptionalRuns>
  go: (route: Route) => void
  onPlanDiff: () => void
  onStartBuild?: () => void
  decide: ReturnType<typeof useTaskApproval>["decide"]
  takeDecisionFailure: ReturnType<typeof useTaskApproval>["takeDecisionFailure"]
  handoff: ReturnType<typeof useBuildHandoff>
  showSidebar: (tab: SidebarTab | "comments") => void
  railOpen: boolean
  agentTabVisible?: boolean
  reopenSidebar: () => void
  showConversation?: () => void
  onFullScreen: (on: boolean) => void
  renderMedia: (item: Item) => import("react").ReactNode
}): TaskSurfaceProps {
  const {
    task,
    visibleTask,
    api,
    view,
    version,
    slow,
    theme,
    stepLive,
    step,
    tabs,
    open,
    revealQuestion,
    goToStatus,
    activeTurnFocus,
    onTurnFocusHandled,
    openDoc,
    onCopy,
    reload,
    windows,
    go,
    onPlanDiff,
    onStartBuild,
    decide,
    takeDecisionFailure,
    handoff,
    showSidebar,
    railOpen,
    agentTabVisible = railOpen,
    reopenSidebar,
    showConversation,
    onFullScreen,
    renderMedia,
  } = opts
  const openAgent = showConversation ?? reopenSidebar
  return {
    task: visibleTask,
    boardLinks: (
      <BoardLinks project={task.project} title={task.title} target={{ task: task.id }} go={go} />
    ),
    api,
    view,
    version,
    activity: slow,
    theme,
    live: stepLive,
    step,
    tabs,
    onOpen: open,
    onRevealTurn: (origin) => {
      if (!revealQuestion(origin)) {
        if (task.action === "implement" && onStartBuild) onStartBuild()
        else goToStatus()
      }
    },
    ...(activeTurnFocus ? { turnFocus: activeTurnFocus } : {}),
    onTurnFocusHandled,
    onOpenDoc: openDoc,
    onCopy,
    reload,
    onDeleted: () => {
      reload()
      void windows?.refresh()
      go({ view: "home" })
    },
    onPlanDiff,
    ...(onStartBuild ? { onStartBuild } : {}),
    onPlanDecision: decide,
    ...buildSurfaceBuildHere(task, handoff),
    onReviewDecision: async (decision, remark, ship) => {
      const result = await decide(decision, remark, ship)
      if (result === false) {
        const reason = takeDecisionFailure()
        if (reason !== null) throw new Error(reason)
      }
      return result
    },
    onSidebar: showSidebar,
    ...(railOpen && agentTabVisible ? {} : { onOpenAgent: openAgent }),
    onFullScreen,
    planning: { renderMedia: (item) => renderMedia(item) },
  }
}
