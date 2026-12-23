import { useRecommendationReview } from "./steps/plan/RecommendationReview.tsx"
import { stageOf } from "./steps/stage-view.ts"
import { useFeedbackGuard } from "./steps/verify/FeedbackGuard.tsx"
// One task: the header (title, the file chip, Cost, Archive and Delete), the three step tabs, the
// step line of the step in view, the Needs you card, the document or view, and the right sidebar
// (Conversation, Terminal and Files) as a column beside it. Marking text, an artifact or code lines
// opens the quick field, which sends to the task's session. In a narrow window the sidebar is a sheet.

import { cn } from "cn"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { Item } from "../core/items.ts"
import { artifactFileOfView, planningOver, TaskArtifactsTab } from "./artifact/TaskArtifact.tsx"
import { ChatPage } from "./chat/ChatPage.tsx"
import { ArchiveConfirmDialog } from "./chat/ChatPageDialogs.tsx"
import { viewFile } from "./DocPathChip.tsx"
import { DocumentWorkspace } from "./docs/DocumentWorkspace.tsx"
import { useDocumentRecord } from "./docs/mode.ts"
import { ItemMedia } from "./ItemMedia.tsx"
import { StepWork } from "./interaction/StepWork.tsx"
import { TaskWorkspace } from "./interaction/TaskWorkspace.tsx"
import { PageBoundary } from "./kit/PageBoundary.tsx"
import { defaultDoc, fileOf, viewedStep } from "./model.ts"
import { factoryStageDoc } from "./model-tabs.ts"
import { QuickAskHost } from "./quick-ask/QuickAsk.tsx"
import { openQuickAsk } from "./quick-ask/store.ts"
import { codeMark } from "./quick-ask/task-marks.ts"
import { type MarkRoute, ReviewWorkspaceHost } from "./review-workspace/Host.tsx"
import { openReviewWorkspace } from "./review-workspace/open.ts"
import type { CodeMark } from "./review-workspace/ReviewWorkspace.tsx"
import { explicitAttention, stoppedBuildReason } from "./run-attention.ts"
import { type RunWindow, useOptionalRuns } from "./run-context.tsx"
import { buildRunForTask, taskAgentRuns } from "./runs-api.ts"
import {
  AttentionBanner,
  type BannerPendingApproval,
  useTaskAttentionAction,
} from "./shell/AttentionBanner.tsx"
import { focusAgentInput, revealStageDecision } from "./shell/reveal.ts"
import { SidebarButton } from "./sidebar/HeaderButtons.tsx"
import { RightSidebar } from "./sidebar/RightSidebar.tsx"
import { StatusPill } from "./status/StatusPill.tsx"
import { forAgentOf } from "./step-page/StepTools.tsx"
import { TaskDialogs } from "./task-view/TaskDialogs.tsx"
import { TaskArtifactFrame } from "./task-view-artifact.tsx"
import { TaskPrimaryBody } from "./task-view-body.tsx"
import { useTaskViewController } from "./task-view-controller.ts"
import { TaskStepControls } from "./task-view-controls.tsx"
import { TaskBuildDialog, TaskDeleteDialog, TaskPlanDiffDialog } from "./task-view-dialogs.tsx"
import { TaskBanners, TaskHeaderSection, TaskSidebarColumn } from "./task-view-header.tsx"
import { buildTaskDocReaders } from "./task-view-reader.tsx"
import { buildStepLive, buildSurfaceProps } from "./task-view-surface.tsx"
import { RAIL_FALLBACK, type TaskViewProps, TOP_BAR_TOOLS, viewOf } from "./task-view-types.ts"
import { YourTurn } from "./turn/YourTurn.tsx"
import { useHeaderStartBuild } from "./use-header-start-build.ts"
import { artifactViewing, ViewingProvider } from "./viewing.tsx"

export { defaultDoc, TOP_BAR_TOOLS }

function useTaskViewDocSelection(props: TaskViewProps) {
  const implicitPlan = useRef({
    task: props.task.id,
    hold: props.doc === null && props.task.stage === "plan",
  })
  if (implicitPlan.current.task !== props.task.id)
    implicitPlan.current = { task: props.task.id, hold: false }
  if (props.doc !== null || (props.task.stage !== "plan" && props.task.action !== "implement"))
    implicitPlan.current.hold = false
  else if (props.task.stage === "plan") implicitPlan.current.hold = true
  return props.doc === null && implicitPlan.current.hold && props.task.action === "implement"
    ? fileOf(props.task, "plan")
    : props.doc
}

function resolveViewingLocation(
  task: TaskViewProps["task"],
  selectedDoc: string | null,
  recordTaskId: string | undefined,
) {
  if (recordTaskId === task.id) return null
  const view = viewOf(task, selectedDoc)
  const artifact = artifactFileOfView(view)
  if (artifact !== null) return artifactViewing(artifact)
  const file = viewFile(task, view)
  return file?.exists ? { doc: file.name } : null
}

function resolveChatSnapshot(
  task: TaskViewProps["task"],
  handoffTask: string | undefined,
  snapshot: TaskViewProps["task"] | undefined,
) {
  if (task.type === "chat") return task
  if (!task.archived && handoffTask === task.id && snapshot?.id === task.id) return snapshot
  return undefined
}

const NO_RUNS: readonly RunWindow[] = []

/** The task as its page shows it: its build's agent stopped early while its session still runs. */
function useStoppedTask(task: TaskViewProps["task"], runs: readonly RunWindow[]) {
  const stopped = explicitAttention(task) ? null : stoppedBuildReason(runs, task.id)
  return useMemo(() => (stopped === null ? task : { ...task, stopped }), [task, stopped])
}

export function TaskView(props: TaskViewProps) {
  const [handoffTask, setHandoffTask] = useState<string>()
  const chatSnapshot = useRef<TaskViewProps["task"] | undefined>(undefined)
  if (props.task.type === "chat") chatSnapshot.current = props.task
  const handoffFlight = useCallback(
    (active: boolean) => {
      setHandoffTask((current) =>
        active ? props.task.id : current === props.task.id ? undefined : current,
      )
    },
    [props.task.id],
  )
  const chatTask = resolveChatSnapshot(props.task, handoffTask, chatSnapshot.current)
  const windows = useOptionalRuns()
  const task = useStoppedTask(props.task, windows?.runs ?? NO_RUNS)
  const record = useDocumentRecord()
  const eligible =
    (props.task.viewingEligible ?? props.task.session !== null) ||
    (windows?.runs.some((run) => buildRunForTask(run, props.task.id)) ?? false)
  const selectedDoc = useTaskViewDocSelection(props)
  const location = resolveViewingLocation(props.task, selectedDoc, record?.taskId)
  if (chatTask)
    return (
      <ChatPage
        archiveRequest={props.archiveRequest}
        onArchiveRequested={props.onArchiveRequested}
        version={props.version}
        onDeleted={() => props.go({ view: "home" })}
        key={props.task.id}
        task={chatTask}
        doc={props.doc}
        go={props.go}
        onHandoffFlight={handoffFlight}
        api={props.api}
        reload={props.reload}
        theme={props.theme}
        onCopy={props.onCopy}
        menu={props.menu}
        plainTerminal={props.plainTerminal}
        plainTerminalShown={props.plainTerminalShown}
      />
    )
  return (
    <ViewingProvider api={props.api} task={props.task.id} location={location} eligible={eligible}>
      <TaskViewContent {...props} task={task} doc={selectedDoc} />
    </ViewingProvider>
  )
}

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

function taskFrameColumns(railOpen: boolean, compact: boolean, effectiveRailWidth: number): string {
  return railOpen && !compact ? `minmax(0,1fr) ${effectiveRailWidth}px` : "minmax(0,1fr) 0px"
}

function useTaskFocusSurface(opts: {
  taskId: string
  focusSurface: TaskViewProps["focusSurface"]
  setPanel?: (panel: "terminal") => void
  onRail: (open: boolean) => void
  showConversation: () => void
  open: (step: string, replace?: boolean) => void
  revealQuestion: (origin?: HTMLElement, replace?: boolean) => void
}) {
  const { taskId, focusSurface, setPanel, onRail, showConversation, open, revealQuestion } = opts
  const focused = useRef<string | null>(null)
  useEffect(() => {
    if (!focusSurface) {
      focused.current = null
      return
    }
    const key = `${taskId}:${focusSurface}`
    if (focused.current === key) return
    focused.current = key
    if (focusSurface === "terminal") {
      setPanel?.("terminal")
      onRail(true)
    } else if (focusSurface === "conversation") {
      showConversation()
    } else if (focusSurface === "verify") {
      // A focus link only redirects: replacing it keeps Back on the page that linked here.
      open("verify", true)
    } else if (focusSurface === "plan") {
      revealQuestion(undefined, true)
    }
  }, [focusSurface, onRail, open, revealQuestion, setPanel, showConversation, taskId])
}

function TaskViewContent(props: TaskViewProps) {
  const {
    at,
    version,
    artifacts: artifactEvents = 0,
    theme,
    api,
    go,
    reload,
    onCopy,
    railOpen,
    onRail,
    railSize = RAIL_FALLBACK,
    resizing = false,
    onResizing,
    fullScreen = false,
    onFullScreen = () => {},
    menu = null,
  } = props
  const c = useTaskViewController(props)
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
  const pendingApprovalRun = c.windows?.runs.find(
    (run) =>
      run.pendingApproval !== undefined &&
      (run.task === c.task.id || (run.purpose.kind === "task" && run.purpose.task === c.task.id)),
  )
  const bannerApproval: BannerPendingApproval | null =
    pendingApprovalRun?.pendingApproval && c.windows?.adapter.answerApproval
      ? {
          run: pendingApprovalRun,
          approval: pendingApprovalRun.pendingApproval,
          answer: async (approval, decision) => {
            await c.windows?.adapter.answerApproval?.(pendingApprovalRun, approval.id, decision)
            reload()
            void c.windows?.refresh()
          },
          onFocusTerminal: () => {
            c.terminalLayout?.setPanel("terminal")
            onRail(true)
          },
        }
      : null
  const lastRun = taskAgentRuns(c.windows?.runs ?? NO_RUNS, c.task.id)[0]
  const resumable =
    lastRun?.nativeSession &&
    lastRun.canResume &&
    (lastRun.status === "stopped" || lastRun.status === "failed")
      ? lastRun
      : undefined
  const resumeStopped = async (run: RunWindow) => {
    try {
      await c.windows?.control(run.id, {
        action: "resume",
        mode: "continue",
        generation: run.generation,
      })
      reload()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The session could not resume.")
    }
  }
  const {
    attention: taskAttention,
    onAction: handleAttentionAction,
    waking,
  } = useTaskAttentionAction({
    taskId: c.task.id,
    visibleTask: c.visibleTask,
    compact: c.compact,
    outsideTask: c.outsideTask,
    hasInlineApproval: bannerApproval !== null,
    setPanel: c.terminalLayout?.setPanel,
    onRail,
    showConversation: () => {
      c.sidebarState.showConversation()
      if (c.task.stopped !== undefined) focusAgentInput()
    },
    openStep: c.open,
    onReviewChange: () => {
      if (viewedStep(c.view) !== "verify") c.open("verify")
      openReviewWorkspace(c.task.id)
    },
    onOpenFactoryStage: (stageId, attemptId) => {
      const stage = c.task.factoryRun?.pinnedSpec.blueprint.stages[stageId]
      go({
        view: "task",
        id: c.task.id,
        doc: stage ? factoryStageDoc(c.task, stage) : c.view,
        stageId,
        // The live round needs no address: the page then follows it into the next round.
        ...(attemptId && attemptId !== c.task.factoryRun?.executingAttemptId ? { attemptId } : {}),
      })
      revealStageDecision()
    },
    onOpenFactoryReadiness: (projectId, factoryId) => {
      go({ view: "factories", project: projectId, factoryId })
    },
    onRevealTurn: () => {
      c.turnFocusState.revealQuestion()
    },
    onStartBuild: startBuild,
    ...(resumable ? { onResume: () => resumeStopped(resumable) } : {}),
    onWake: async () => {
      try {
        const res = await api.wakeTask(c.task.id)
        if (res.wake.status === "delivered") {
          toast.success(
            res.wake.mode === "resumed"
              ? "Resuming agent session…"
              : "Wake-up delivered to the agent",
          )
        } else if (res.wake.status === "queued-for-external" && res.wake.copyCommand) {
          void onCopy(res.wake.copyCommand, "Wake command copied")
        } else {
          toast.message("No pending wake-up to deliver")
        }
        reload()
        void c.windows?.refresh()
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : "Could not wake the agent")
      }
    },
  })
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
  const outsideTask = c.outsideTask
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
  const surfaceProps = buildSurfaceProps({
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
      c.turnFocusState.setTurnFocus((current) => (current?.sequence === sequence ? null : current)),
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
  })
  const toggleSidebar = () =>
    railOpen ? c.sidebarState.closeSidebar() : c.sidebarState.reopenSidebar()
  const onMarkCode =
    c.markTarget !== null && !c.derived.closed
      ? (mark: CodeMark, route: MarkRoute) =>
          openQuickAsk(
            codeMark(c.task, c.markTarget as NonNullable<typeof c.markTarget>, mark, route),
          )
      : undefined
  const sidebar = (
    <RightSidebar
      surface={surfaceProps}
      open={railOpen}
      tab={c.sidebarState.sideTab}
      onTab={c.sidebarState.setSideTab}
      artifactCount={c.artifacts.count}
      artifactsNew={c.artifacts.fresh}
      filesFirst={outsideTask}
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
  if (c.artifactFile !== null) {
    return (
      <TaskArtifactFrame
        reviewWorkspace={reviewWorkspace}
        resizing={resizing}
        railShown={railOpen && !fullScreen}
        compact={c.compact}
        effectiveRailWidth={c.effectiveRailWidth}
        surfaceProps={surfaceProps}
        costData={c.cost.data}
        topBar={c.topBar}
        api={api}
        task={c.task}
        visibleTask={c.visibleTask}
        artifacts={c.artifacts}
        artifactFile={c.artifactFile}
        artifactFrom={c.artifactFrom.current}
        artifactReturnFull={c.artifactReturnFull.current}
        artifactReturnReading={c.artifactReturnReading.current}
        tabs={c.derived.tabs}
        bindArtifactContext={c.bindArtifactContext}
        version={version + c.slow + artifactEvents}
        go={go}
        goToStatus={c.goToStatus}
        onCopy={onCopy}
        open={c.open}
        railOpen={railOpen}
        closeSidebar={c.sidebarState.closeSidebar}
        reopenSidebar={c.sidebarState.reopenSidebar}
        fullScreen={fullScreen}
        at={at}
        onFullScreen={onFullScreen}
        menu={menu}
        markTarget={c.markTarget}
        closed={c.derived.closed}
        reload={reload}
        quickAsk={quickAsk}
        sidebarColumn={sidebarColumn}
        taskDialogs={taskDialogs}
      />
    )
  }
  const { reader, outlinedReader, readerBar } = buildTaskDocReaders({
    task: c.task,
    view: c.view,
    at,
    isDoc: c.isDoc,
    readsFile: c.readsFile,
    readsPlanReview: c.readsPlanReview,
    fileInView: c.fileInView,
    contentData: c.content.data,
    derived: c.derived,
    docState: c.docState,
    artifacts: c.artifacts,
    api,
    theme,
    forAgent,
    loadArtifact: c.loadArtifact,
    loadEvidence: c.loadEvidence,
    markTarget: c.markTarget,
    markPassage: c.markPassage,
    back: c.back,
    open: c.open,
    onCopy,
  })
  return (
    <>
      {stepFeedback.dialog(async () => {
        await c.approval.decide("approved", undefined, "only")
      })}
      {recommendations.dialog}
      {c.docMenu.menu}
      {quickAsk}
      {reviewWorkspace}
      <div
        className={cn(
          "ir-task-frame grid min-h-0 flex-1 grid-rows-[auto_auto_minmax(0,1fr)]",
          !resizing && "transition-[grid-template-columns] duration-200 ease-ql",
        )}
        style={{ gridTemplateColumns: taskFrameColumns(railOpen, c.compact, c.effectiveRailWidth) }}
        onClickCapture={recommendations.capture}
        onKeyDownCapture={recommendations.capture}
        data-task-stage={c.task.stage}
        data-testid="task-view"
        data-rail={railOpen ? "open" : "closed"}
      >
        <TaskHeaderSection
          surfaceProps={surfaceProps}
          viewedStageId={props.viewedStageId}
          costData={c.cost.data}
          task={c.task}
          visibleTask={c.visibleTask}
          view={c.view}
          pinned={c.pinned}
          compact={c.compact}
          topBar={c.topBar}
          menu={menu}
          turnLayoutReady={c.turnLayoutReady}
          isDoc={c.isDoc}
          hasValidation={Boolean(c.content.data?.validation)}
          derived={c.derived}
          pill={
            <StatusPill
              task={c.visibleTask}
              compact={c.compact}
              onGo={c.goToStatus}
              onCopy={onCopy}
              onOpen={c.open}
            />
          }
          sidebarToggle={<SidebarButton shown={railOpen} onOpen={toggleSidebar} />}
          onOpen={c.open}
        />
        <main
          className="@container flex min-h-0 min-w-0 flex-col"
          data-viewed-step={viewedStep(c.view)}
        >
          <AttentionBanner
            attention={taskAttention}
            onAction={handleAttentionAction}
            waking={waking}
            pendingApproval={bannerApproval}
            viewed={viewedStep(c.view)}
            stage={
              c.task.factoryRun
                ? (stageOf(c.task.factoryRun, c.view, props.viewedStageId)?.id ?? null)
                : null
            }
          />
          <TaskBanners
            task={c.task}
            decisionError={c.approval.decisionError}
            onRestore={() => void c.archive(false)}
            onConfirmDelete={() => c.setConfirmDelete(true)}
          />
          <TaskPlanDiffDialog
            open={c.diffOpen}
            onOpenChange={c.setDiffOpen}
            planDiff={c.task.planDiff}
          />
          <TaskDeleteDialog
            open={c.confirmDelete}
            onOpenChange={c.setConfirmDelete}
            task={c.task}
            onArchive={() => void c.archive(true)}
            onDelete={() => void c.remove()}
          />
          <ArchiveConfirmDialog
            open={c.archiveConfirm.open}
            busy={c.archiveConfirm.busy}
            problem={c.archiveConfirm.problem}
            keepLabel="Keep working"
            onClose={c.archiveConfirm.close}
            onAccept={c.archiveConfirm.accept}
          />
          <TaskWorkspace now={<YourTurn {...surfaceProps} />}>
            <DocumentWorkspace {...surfaceProps}>
              <div className="flex min-h-0 flex-1">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  {readerBar}
                  <div
                    ref={c.docState.setScroller}
                    data-testid="task-scroll"
                    data-scroll-root
                    className="min-h-0 flex-1 overflow-auto @max-[680px]:[&_.page]:pr-5 max-[680px]:[&_.page]:pl-5 min-[681px]:@max-[680px]:[&_.page]:pl-12"
                  >
                    <StepWork {...surfaceProps} documentReader={outlinedReader}>
                      <TaskStepControls
                        task={c.task}
                        view={c.view}
                        theme={theme}
                        api={api}
                        compact={c.compact}
                        turnLayoutReady={c.turnLayoutReady}
                        readsPlanReview={c.readsPlanReview}
                        derived={c.derived}
                        answers={c.answers}
                        answer={c.answer}
                        renderMedia={renderMedia}
                        busy={c.approval.busy}
                        decide={decideStep}
                        onDiff={() => c.setDiffOpen(true)}
                        showSidebar={c.sidebarState.showSidebar}
                        open={c.open}
                        openDoc={c.openDoc}
                        onCopy={onCopy}
                        setNeed={c.setNeed}
                        focus={c.focus}
                        card={c.card}
                        questionActions={c.questionActions}
                        startupRun={c.startupRun}
                        startupAgent={c.startupAgent}
                        railOpen={railOpen}
                        terminalLayout={c.terminalLayout}
                      />
                      <PageBoundary
                        kind="task"
                        title="This page could not be shown"
                        page={`${c.task.id}:${c.view}:${props.viewedStageId ?? ""}`}
                      >
                        <TaskPrimaryBody
                          task={c.task}
                          visibleTask={c.visibleTask}
                          view={c.view}
                          managedRun={c.managedRun}
                          buildsNext={c.buildsNext}
                          steady={c.steady}
                          artifacts={c.artifacts}
                          answers={c.answers}
                          stepLive={stepLive}
                          api={api}
                          reload={reload}
                          derived={c.derived}
                          open={c.open}
                          openDoc={c.openDoc}
                          onCopy={onCopy}
                          onBuildHere={() => c.approval.openBuildChoice()}
                          contentData={c.content.data}
                          contentError={c.content.error}
                          reloadContent={c.content.reload}
                          outline={c.docState.outline}
                          activeSection={c.docState.activeSection}
                          jumpTo={c.docState.jumpTo}
                          reader={reader}
                          viewedStageId={props.viewedStageId}
                          viewedAttemptId={props.viewedAttemptId}
                          approvalActive={
                            c.approval.implementationChoice === c.task.id || c.approval.busy
                          }
                          onSelectAttempt={(attemptId) =>
                            go({
                              view: "task",
                              id: c.task.id,
                              doc: c.view,
                              ...(props.viewedStageId ? { stageId: props.viewedStageId } : {}),
                              attemptId,
                            })
                          }
                        />
                      </PageBoundary>
                    </StepWork>
                  </div>
                </div>
              </div>
            </DocumentWorkspace>
          </TaskWorkspace>
        </main>
        {sidebarColumn}
      </div>
      {taskDialogs}
    </>
  )
}
