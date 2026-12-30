import type { ReactNode } from "react"
import { pageAhead } from "../core/factory-runtime/stage-hold.ts"
import { STANDARD_FACTORY_ID } from "../factory-contracts.ts"
import type { DocSections } from "../server/doc-sections-split.ts"
import type { Api, TaskDetail } from "./api.ts"
import { ArtifactHostProvider } from "./artifact/ArtifactPreview.tsx"
import type { useTaskArtifacts } from "./artifact/TaskArtifact.tsx"
import type { ClipboardCopy } from "./clipboard.ts"
import { ImplementStart } from "./ImplementStart.tsx"
import { LoadingState } from "./kit/LoadingState.tsx"
import { PULL_REQUEST_VIEW, stepView, viewedStep } from "./model.ts"
import { OutlineColumn, type OutlineEntry } from "./reader/DocOutline.tsx"
import { ScheduledBuildCard } from "./ScheduledBuildCard.tsx"
import { StartSay } from "./StartSay.tsx"
import { useBuildSchedules } from "./schedules-api.ts"
import type { StepDocument } from "./step-page/document.ts"
import type { StepLive } from "./step-page/live.ts"
import { ApprovedOutside } from "./steps/implement/ApprovedOutside.tsx"
import { StagePage } from "./steps/StagePage.tsx"
import { StepQuiet } from "./steps/StepQuiet.tsx"
import { type StageView, stageView } from "./steps/stage-view.ts"
import { PullRequestPage } from "./steps/verify/PullRequestPage.tsx"
import type { DerivedTaskViewState } from "./task-view-derived.ts"
import { FutureStepQuiet } from "./turn/YourTurn.tsx"

type DocContent = Awaited<ReturnType<Api["doc"]>>
type SteadyStepState = { doc: StepDocument | null; sections: DocSections | null }

function TaskUnopenedBody({
  task,
  derived,
  open,
}: {
  task: TaskDetail
  derived: DerivedTaskViewState
  open: (next: string) => void
}) {
  // The questions above are the page now; an empty one below them says nothing more.
  if (derived.writingStep !== null && task.question) return null
  if (derived.writingStep !== null) {
    const before = derived.writingBefore
    return (
      <StepQuiet
        step={derived.writingStep}
        kind="future"
        back={
          before === null
            ? null
            : { label: before.label, open: () => open(stepView(task, before.id)) }
        }
      />
    )
  }
  return (
    <p className="q-body q-dim m-0" data-testid="step-not-started">
      {derived.unopened?.sentence ?? ""}
    </p>
  )
}

function TaskDocContentBody({
  view,
  derived,
  outline,
  activeSection,
  jumpTo,
  openDoc,
  reader,
}: {
  view: string
  derived: DerivedTaskViewState
  outline: OutlineEntry[]
  activeSection: string | null
  jumpTo: (slug: string) => void
  openDoc: (doc: string, heading?: string) => void
  reader: ReactNode
}) {
  const { additions, planPage } = derived
  return (
    <div className={outline.length > 0 ? "doc-with-outline" : undefined}>
      <div className={outline.length > 0 ? "doc-main" : undefined}>
        {additions !== null && viewedStep(view) === additions.stage ? (
          <p
            className="m-0 mx-8 mt-6 max-w-[716px] rounded-lg border border-line bg-sunken px-3 py-2 text-[12.5px] @max-[900px]:mx-5"
            data-testid="also-in-review"
          >
            <b>Also in this review:</b> {additions.count}{" "}
            {additions.count === 1 ? "addition" : "additions"} to{" "}
            {additions.docs.map((d, i) => (
              <span key={d.name}>
                {i > 0 ? ", " : ""}
                <button
                  type="button"
                  className="cursor-pointer underline underline-offset-2"
                  onClick={() => openDoc(d.name, d.anchor)}
                >
                  {d.words}
                </button>
              </span>
            ))}
            , from {additions.from}.
          </p>
        ) : null}
        <div className={planPage ? "plan-reader" : undefined}>{reader}</div>
      </div>
      {outline.length > 0 ? (
        <OutlineColumn entries={outline} active={activeSection} onJump={jumpTo} />
      ) : null}
    </div>
  )
}

function isApprovedOutsideView(opts: {
  task: TaskDetail
  view: string
  managedRun: boolean
  buildsNext: string | null
  steady: SteadyStepState
}): boolean {
  const { task, view, managedRun, buildsNext, steady } = opts
  if (viewedStep(view) !== "implement" || task.action !== "implement") return false
  if (managedRun || buildsNext === null) return false
  return steady.doc === null || steady.doc.markdown.trim() === ""
}

function ImplementWaitingBody({
  task,
  artifacts,
  derived,
  onCopy,
}: {
  task: TaskDetail
  artifacts: ReturnType<typeof useTaskArtifacts>
  derived: DerivedTaskViewState
  onCopy: ClipboardCopy
}) {
  const schedules = useBuildSchedules()
  const scheduled = schedules.find((s) => s.taskId === task.id)
  if (scheduled) {
    return (
      <div className="px-8 py-6 @max-[900px]:px-5">
        <ScheduledBuildCard schedule={scheduled} />
      </div>
    )
  }
  return (
    <div className="px-8 py-6 @max-[900px]:px-5">
      <p className="m-0 mb-3 text-[13.5px] text-muted-foreground">
        <StartSay />
      </p>
      <ImplementStart
        task={task.slug}
        planned={derived.agent.id}
        flow={task.flow}
        onCopy={onCopy}
        artifacts={{
          data: artifacts.list.data?.task ?? null,
          loading: artifacts.list.loading,
          error: artifacts.list.error,
          reload: artifacts.list.reload,
        }}
      />
    </div>
  )
}

function renderBuiltInStepFallback(opts: {
  task: TaskDetail
  view: string
  managedRun: boolean
  artifacts: ReturnType<typeof useTaskArtifacts>
  derived: DerivedTaskViewState
  open: (next: string) => void
  onCopy: ClipboardCopy
}): ReactNode | undefined {
  const { task, view, managedRun, artifacts, derived, open, onCopy } = opts
  if (derived.unopened !== undefined) {
    return <TaskUnopenedBody task={task} derived={derived} open={open} />
  }
  if (view === "checkpoint" || view === "verify") {
    return (
      <div className="px-10 py-16 text-muted-foreground">
        {["implement", "verify", "shipped"].includes(task.stage)
          ? "The build's record is not available."
          : "Implement starts once the Plan is approved."}
      </div>
    )
  }
  if (view !== "implement") return undefined
  if (task.action === "implement" && !managedRun) {
    return (
      <ImplementWaitingBody task={task} artifacts={artifacts} derived={derived} onCopy={onCopy} />
    )
  }
  return (
    <p className="q-body q-dim m-0" data-testid="implement-start-note">
      The agents build the Plan step by step, every task test first. Each step, what it decided on
      its own and what changed shows here as it goes.
    </p>
  )
}

function ApprovedOutsideBody({
  task,
  scheduled,
  open,
  onCopy,
  onBuildHere,
}: {
  task: TaskDetail
  scheduled: ReturnType<typeof useBuildSchedules>[number] | undefined
  open: (next: string) => void
  onCopy: ClipboardCopy
  onBuildHere?: () => void
}) {
  if (scheduled !== undefined) {
    return (
      <div className="px-8 py-6 @max-[900px]:px-5">
        <ScheduledBuildCard schedule={scheduled} />
      </div>
    )
  }
  return (
    <ApprovedOutside
      task={task}
      onRead={() => open(stepView(task, "plan"))}
      onCopy={onCopy}
      {...(onBuildHere !== undefined ? { onBuildHere } : {})}
    />
  )
}

function TaskFallbackOrDocBody(opts: {
  task: TaskDetail
  view: string
  managedRun: boolean
  artifacts: ReturnType<typeof useTaskArtifacts>
  derived: DerivedTaskViewState
  open: (next: string) => void
  openDoc: (doc: string, heading?: string) => void
  onCopy: ClipboardCopy
  contentData: DocContent | null
  contentError: Error | null
  reloadContent: () => void
  outline: OutlineEntry[]
  activeSection: string | null
  jumpTo: (slug: string) => void
  reader: ReactNode
}) {
  const builtIn = renderBuiltInStepFallback(opts)
  if (builtIn !== undefined) return builtIn
  if (opts.contentData !== null) {
    return (
      <TaskDocContentBody
        view={opts.view}
        derived={opts.derived}
        outline={opts.outline}
        activeSection={opts.activeSection}
        jumpTo={opts.jumpTo}
        openDoc={opts.openDoc}
        reader={opts.reader}
      />
    )
  }
  return opts.task.handedBack !== undefined ? null : (
    <div className="px-10 py-8">
      <LoadingState
        kind="task"
        what={`Opening the ${opts.derived.tabs.find((tab) => tab.key === opts.view)?.label ?? "page"}`}
        error={opts.contentError}
        failedTitle="This page didn't open"
        onRetry={opts.reloadContent}
      />
    </div>
  )
}

type TaskPrimaryBodyProps = {
  task: TaskDetail
  visibleTask: TaskDetail
  view: string
  managedRun: boolean
  buildsNext: string | null
  steady: SteadyStepState
  artifacts: ReturnType<typeof useTaskArtifacts>
  stepLive: StepLive
  api: Api
  reload: () => void
  derived: DerivedTaskViewState
  open: (next: string) => void
  openDoc: (doc: string, heading?: string) => void
  onCopy: ClipboardCopy
  onBuildHere?: () => void
  contentData: DocContent | null
  contentError: Error | null
  reloadContent: () => void
  outline: OutlineEntry[]
  activeSection: string | null
  jumpTo: (slug: string) => void
  reader: ReactNode
  viewedStageId?: string
  viewedAttemptId?: string
  approvalActive?: boolean
  onSelectAttempt?: (attemptId: string) => void
}

const STEP_SURFACES = new Set<StageView["surface"]>(["plan", "build", "verify"])

/**
 * The stage this address shows as a page, or null where the task's own words stand instead: a step it
 * has not reached, a file opened in the reader.
 */
function pagedStage(opts: TaskPrimaryBodyProps): StageView | null {
  const { task, view, steady, derived, viewedStageId, viewedAttemptId } = opts
  const shown = stageView(task, view, { stageId: viewedStageId, attemptId: viewedAttemptId })
  if (shown === null) return null
  if (shown.surface === "review") return view === "verify" ? shown : null
  // A step the agent is writing has no document yet: its list says what happens.
  if (steady.doc !== null || derived.writingQuiet !== null) return shown
  // A stage of the factory's own has no document: its route alone is its page.
  const custom = shown.run !== null && shown.run.factoryId !== STANDARD_FACTORY_ID
  const routed = Boolean(viewedStageId) || view === "verify" || view.startsWith("stage:")
  if (!custom || !routed) return null
  return !STEP_SURFACES.has(shown.surface) || shown.hold !== null ? shown : null
}

/**
 * What the build's page shows before there is a build: the stages ahead of it, its schedule, or the
 * approved Plan waiting to start outside the App. Undefined once the stage or its document stands.
 */
function beforeBuildBody(
  opts: TaskPrimaryBodyProps,
  stage: StageView | null,
  scheduled: ReturnType<typeof useBuildSchedules>[number] | undefined,
): ReactNode | undefined {
  const { task, view, managedRun, buildsNext, steady, open, onCopy, onBuildHere } = opts
  if (stage?.surface === "build" && task.factoryRun && pageAhead(task.factoryRun, "build"))
    return <FutureStepQuiet props={{ task, onOpen: open }} step="implement" />
  if (
    viewedStep(view) === "implement" &&
    task.action === "implement" &&
    !managedRun &&
    scheduled !== undefined
  ) {
    return (
      <div className="px-8 py-6 @max-[900px]:px-5">
        <ScheduledBuildCard schedule={scheduled} />
      </div>
    )
  }
  if (isApprovedOutsideView({ task, view, managedRun, buildsNext, steady })) {
    return (
      <ApprovedOutsideBody
        task={task}
        scheduled={scheduled}
        open={open}
        onCopy={onCopy}
        onBuildHere={onBuildHere}
      />
    )
  }
  return undefined
}

export function TaskPrimaryBody(opts: TaskPrimaryBodyProps) {
  const {
    task,
    visibleTask,
    view,
    steady,
    artifacts,
    stepLive,
    api,
    reload,
    approvalActive,
    onSelectAttempt,
  } = opts
  const schedules = useBuildSchedules()
  const scheduled = schedules.find((s) => s.taskId === task.id)
  if (view === PULL_REQUEST_VIEW)
    return (
      <ArtifactHostProvider value={artifacts.host}>
        <PullRequestPage task={task} api={api} live={stepLive} reload={reload} />
      </ArtifactHostProvider>
    )
  const stage = pagedStage(opts)
  const waiting = beforeBuildBody(opts, stage, scheduled)
  if (waiting !== undefined) return waiting
  if (stage !== null)
    return (
      <ArtifactHostProvider value={artifacts.host}>
        <StagePage
          key={`${task.id}:${stage.key}`}
          task={visibleTask}
          view={stage}
          document={steady.doc}
          sections={steady.sections}
          host={artifacts.host}
          live={stepLive}
          api={api}
          reload={reload}
          approvalActive={approvalActive}
          onSelectAttempt={onSelectAttempt}
          onOpenStage={(id) => opts.open(`stage:${id}`)}
        />
      </ArtifactHostProvider>
    )
  return <TaskFallbackOrDocBody {...opts} />
}
