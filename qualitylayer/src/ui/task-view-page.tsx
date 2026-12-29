// One task's page: its two rows, then the step, document or file in view, or its code, with the sidebar
// as a column beside it.

import { cn } from "cn"
import { ArchiveConfirmDialog } from "./chat/ChatPageDialogs.tsx"
import { DocumentWorkspace } from "./docs/DocumentWorkspace.tsx"
import { StepWork } from "./interaction/StepWork.tsx"
import { TaskWorkspace } from "./interaction/TaskWorkspace.tsx"
import { PageBoundary } from "./kit/PageBoundary.tsx"
import { viewedStep } from "./model.ts"
import { TaskBarProvider, useTaskBar } from "./shell/bar-slots.tsx"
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
  const { c, surfaceProps } = parts
  const readers = readersOf(parts)
  const { edge, missing } = useTaskBar()
  const nothing = missing.use()
  return (
    <main
      className="@container flex min-h-0 min-w-0 flex-col"
      data-viewed-step={viewedStep(c.view)}
    >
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
              {readers.fileInBar}
              {nothing === null ? null : (
                <p className="sf-none" role="status">
                  {nothing}
                </p>
              )}
              <div
                hidden={nothing !== null}
                ref={c.docState.setScroller}
                data-testid="task-scroll"
                data-scroll-root
                className="min-h-0 flex-1 overflow-auto @max-[680px]:[&_.page]:pr-5 max-[680px]:[&_.page]:pl-5 min-[681px]:@max-[680px]:[&_.page]:pl-12"
              >
                <div className="tb-edge" ref={edge.set} />
                <StepBody parts={parts} readers={readers} />
              </div>
            </div>
          </div>
        </DocumentWorkspace>
      </TaskWorkspace>
    </main>
  )
}

/** The panel on the right, as the button at the end of the first row opens and closes it. */
export const panelOf = ({ c, props: { railOpen } }: TaskViewParts) => ({
  open: railOpen,
  onToggle: () => (railOpen ? c.sidebarState.closeSidebar() : c.sidebarState.reopenSidebar()),
})

export function TaskPage({ parts, asides }: { parts: TaskViewParts; asides: TaskAsides }) {
  const { c, props, recommendations, stepFeedback, surfaceProps } = parts
  const { menu, railOpen, resizing } = props
  const run = c.task.factoryRun
  const stage = run ? stageOf(run, c.view, props.viewedStageId)?.id : props.viewedStageId
  return (
    <TaskBarProvider>
      {stepFeedback.dialog(async () => {
        await c.approval.decide("approved", undefined, "only")
      })}
      {recommendations.dialog}
      {c.docMenu.menu}
      {asides.quickAsk}
      <div
        className={cn(
          "ir-task-frame grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)]",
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
          viewedStageId={stage}
          costData={c.cost.data}
          menu={menu}
          isDoc={c.isDoc}
          hasValidation={Boolean(c.content.data?.validation)}
          derived={c.derived}
          panel={panelOf(parts)}
        />
        <TaskMain parts={parts} />
        {asides.reviewWorkspace}
        {asides.sidebarColumn}
      </div>
      {asides.taskDialogs}
    </TaskBarProvider>
  )
}
