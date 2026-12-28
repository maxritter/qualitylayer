// Everything one task's page is drawn from: its controller, the decisions made on it, and what its
// steps, its header and its sidebar share.

import type { Item } from "../core/items.ts"
import { ItemMedia } from "./ItemMedia.tsx"
import type { TaskSurfaceProps } from "./interaction/props.ts"
import { forAgentOf } from "./step-page/StepTools.tsx"
import { useRecommendationReview } from "./steps/plan/RecommendationReview.tsx"
import { useFeedbackGuard } from "./steps/verify/FeedbackGuard.tsx"
import { useTaskAttention } from "./task-view-attention.ts"
import { useTaskViewController } from "./task-view-controller.ts"
import { useTaskFocusSurface } from "./task-view-focus.ts"
import { buildStepLive, buildSurfaceProps } from "./task-view-surface.tsx"
import { RAIL_FALLBACK, type TaskViewProps } from "./task-view-types.ts"
import { useHeaderStartBuild } from "./use-header-start-build.ts"

function renderTaskItemMedia(
  item: Item,
  artifactHost: ReturnType<typeof useTaskViewController>["artifacts"]["host"],
  theme: TaskViewProps["theme"],
  loadArtifact: ReturnType<typeof useTaskViewController>["loadArtifact"],
  loadEvidence: ReturnType<typeof useTaskViewController>["loadEvidence"],
) {
  if (item.media === undefined || (item.step === "verify" && item.state === "settled")) {
    return undefined
  }
  return (
    <ItemMedia
      artifactHost={artifactHost}
      media={item.media}
      theme={theme}
      loadArtifact={loadArtifact}
      loadEvidence={loadEvidence}
    />
  )
}

const nothing = () => {}

/** The shell's props with what a host may leave out (a test, the demo). */
const withDefaults = (props: TaskViewProps) => ({
  ...props,
  artifacts: props.artifacts ?? 0,
  railSize: props.railSize ?? RAIL_FALLBACK,
  resizing: props.resizing ?? false,
  fullScreen: props.fullScreen ?? false,
  onFullScreen: props.onFullScreen ?? nothing,
  menu: props.menu ?? null,
})

export function useTaskViewParts(given: TaskViewProps) {
  const props = withDefaults(given)
  const { version, theme, api, go, reload, onCopy, railOpen, onRail, onFullScreen } = props
  const c = useTaskViewController(given)
  const recommendations = useRecommendationReview(c.task, api, reload)
  // The step action bar and review queue can also approve without going through the header.
  const stepFeedback = useFeedbackGuard(c.task, api, reload, () => c.approval.decide("changes"))
  const decideStep: typeof c.approval.decide = (...args) => {
    if (c.task.stage === "verify" && args[0] === "approved" && !stepFeedback.confirm())
      return Promise.resolve(false)
    return c.approval.decide(...args)
  }
  const startBuild = useHeaderStartBuild(c.task.id, c.approval.openBuildChoice, () => {
    reload()
    void c.windows?.refresh()
  })
  const attention = useTaskAttention(props, c, startBuild)
  useTaskFocusSurface({
    taskId: c.task.id,
    focusSurface: props.focusSurface,
    setPanel: c.terminalLayout?.setPanel,
    onRail,
    showConversation: c.sidebarState.showConversation,
    open: c.open,
    revealQuestion: c.turnFocusState.revealQuestion,
  })
  const forAgent = forAgentOf(c.task)
  const agentTabVisible =
    railOpen && Boolean(c.terminalLayout?.rightActive && c.terminalLayout.panel === "terminal")
  const stepLive = buildStepLive({
    task: c.task,
    api,
    reload,
    view: c.view,
    theme,
    busy: c.approval.busy,
    forAgent,
    artifacts: c.artifacts,
    answer: c.answer,
    markTarget: c.markTarget,
    stepDoc: c.stepDoc,
    steadyDoc: c.steady.doc,
    markdown: c.docState.markdown,
    markPassage: c.markPassage,
    decide: decideStep,
    questionActions: c.questionActions,
    open: c.open,
    setNeed: c.setNeed,
    onCopy,
    loadArtifact: c.loadArtifact,
    loadEvidence: c.loadEvidence,
    ...(agentTabVisible ? {} : { onOpenAgent: c.sidebarState.showConversation }),
  })
  const renderMedia = (item: Item) =>
    renderTaskItemMedia(item, c.artifacts.host, theme, c.loadArtifact, c.loadEvidence)
  const surfaceProps: TaskSurfaceProps = {
    asks: attention,
    ...buildSurfaceProps({
      task: c.task,
      visibleTask: c.visibleTask,
      api,
      view: c.view,
      version,
      slow: c.slow,
      theme,
      stepLive,
      step: c.derived.step,
      tabs: c.derived.tabs,
      open: c.open,
      revealQuestion: c.turnFocusState.revealQuestion,
      goToStatus: c.goToStatus,
      activeTurnFocus: c.activeTurnFocus,
      onTurnFocusHandled: (sequence) =>
        c.turnFocusState.setTurnFocus((current) =>
          current?.sequence === sequence ? null : current,
        ),
      openDoc: c.openDoc,
      onCopy,
      reload,
      windows: c.windows,
      go,
      onPlanDiff: () => c.setDiffOpen(true),
      onStartBuild: startBuild,
      decide: c.approval.decide,
      takeDecisionFailure: c.approval.takeDecisionFailure,
      handoff: c.handoff,
      showSidebar: c.sidebarState.showSidebar,
      railOpen,
      agentTabVisible,
      reopenSidebar: c.sidebarState.reopenSidebar,
      showConversation: c.sidebarState.showConversation,
      onFullScreen,
      renderMedia,
    }),
  }
  return {
    props,
    c,
    recommendations,
    stepFeedback,
    decideStep,
    attention,
    forAgent,
    stepLive,
    renderMedia,
    surfaceProps,
  }
}

export type TaskViewParts = ReturnType<typeof useTaskViewParts>
