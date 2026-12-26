// One task's page: the header with the step tabs, what waits for the person, and the step, document or
// file in view, with the sidebar as a column beside it.

import { cn } from "cn"
import { ArchiveConfirmDialog } from "./chat/ChatPageDialogs.tsx"
import { DocumentWorkspace } from "./docs/DocumentWorkspace.tsx"
import { StepWork } from "./interaction/StepWork.tsx"
import { TaskWorkspace } from "./interaction/TaskWorkspace.tsx"
import { PageBoundary } from "./kit/PageBoundary.tsx"
import { viewedStep } from "./model.ts"
import { AttentionBanner } from "./shell/AttentionBanner.tsx"
import { SidebarButton } from "./sidebar/HeaderButtons.tsx"
import { StatusPill } from "./status/StatusPill.tsx"
import { stageOf } from "./steps/stage-view.ts"
import type { TaskAsides } from "./task-view-asides.tsx"
import { TaskPrimaryBody } from "./task-view-body.tsx"
import { TaskStepControls } from "./task-view-controls.tsx"
import { TaskDeleteDialog, TaskPlanDiffDialog } from "./task-view-dialogs.tsx"
import { TaskBanners, TaskHeaderSection } from "./task-view-header.tsx"
import type { TaskViewParts } from "./task-view-parts.tsx"
import { buildTaskDocReaders } from "./task-view-reader.tsx"
import { YourTurn } from "./turn/YourTurn.tsx"

function taskFrameColumns(railOpen: boolean, compact: boolean, effectiveRailWidth: number): string {
  return railOpen && !compact ? `minmax(0,1fr) ${effectiveRailWidth}px` : "minmax(0,1fr) 0px"
}

/** The factory stage behind the page in view, when a factory runs the task. */
function viewedStageOf({ c, props }: TaskViewParts): string | null {
  const run = c.task.factoryRun
  return run ? (stageOf(run, c.view, props.viewedStageId)?.id ?? null) : null
}

const readersOf = ({ c, props, forAgent }: TaskViewParts) =>
  buildTaskDocReaders({
    task: c.task,
    view: c.view,
    at: props.at,
    isDoc: c.isDoc,
    readsFile: c.readsFile,
    readsPlanReview: c.readsPlanReview,
    fileInView: c.fileInView,
    contentData: c.content.data,
    derived: c.derived,
    docState: c.docState,
    artifacts: c.artifacts,
    api: props.api,
    theme: props.theme,
    forAgent,
    loadArtifact: c.loadArtifact,
    loadEvidence: c.loadEvidence,
    markTarget: c.markTarget,
    markPassage: c.markPassage,
    back: c.back,
    open: c.open,
    onCopy: props.onCopy,
  })

/** The step in view: its controls and questions, then its page. */
function StepBody({
  parts,
  readers,
}: {
  parts: TaskViewParts
  readers: ReturnType<typeof readersOf>
}) {
  const { c, props, surfaceProps, stepLive, decideStep, renderMedia } = parts
  const { api, theme, reload, go, onCopy, railOpen } = props
  return (
    <StepWork {...surfaceProps} documentReader={readers.outlinedReader}>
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
          reader={readers.reader}
          viewedStageId={props.viewedStageId}
          viewedAttemptId={props.viewedAttemptId}
          approvalActive={c.approval.implementationChoice === c.task.id || c.approval.busy}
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
  )
}

function TaskMain({ parts }: { parts: TaskViewParts }) {
  const { c, attention, surfaceProps } = parts
  const readers = readersOf(parts)
  return (
    <main
      className="@container flex min-h-0 min-w-0 flex-col"
      data-viewed-step={viewedStep(c.view)}
    >
      <AttentionBanner
        attention={attention.attention}
        onAction={attention.onAction}
        waking={attention.waking}
        pendingApproval={attention.pendingApproval}
        viewed={viewedStep(c.view)}
        stage={viewedStageOf(parts)}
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
              {readers.readerBar}
              <div
                ref={c.docState.setScroller}
                data-testid="task-scroll"
                data-scroll-root
                className="min-h-0 flex-1 overflow-auto @max-[680px]:[&_.page]:pr-5 max-[680px]:[&_.page]:pl-5 min-[681px]:@max-[680px]:[&_.page]:pl-12"
              >
                <StepBody parts={parts} readers={readers} />
              </div>
            </div>
          </div>
        </DocumentWorkspace>
      </TaskWorkspace>
    </main>
  )
}

export function TaskPage({ parts, asides }: { parts: TaskViewParts; asides: TaskAsides }) {
  const { c, props, recommendations, stepFeedback, surfaceProps } = parts
  const { menu, onCopy, railOpen, resizing } = props
  const toggleSidebar = () =>
    railOpen ? c.sidebarState.closeSidebar() : c.sidebarState.reopenSidebar()
  return (
    <>
      {stepFeedback.dialog(async () => {
        await c.approval.decide("approved", undefined, "only")
      })}
      {recommendations.dialog}
      {c.docMenu.menu}
      {asides.quickAsk}
      {asides.reviewWorkspace}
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
        <TaskMain parts={parts} />
        {asides.sidebarColumn}
      </div>
      {asides.taskDialogs}
    </>
  )
}
