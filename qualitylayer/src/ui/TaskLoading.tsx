// A task while it opens (App Model: task-loading): the App's frame stays. The header is the loaded
// task's own (the project and name, the three steps under them) and the sidebar's three
// tabs are fixed, so they show at once and nothing moves when the task arrives; only the page waits, as
// an outline under one status line, and a failed open gets one card.
import { FLOW_STEPS, type FlowStepId } from "../core/flow.ts"
import { LoadingRail, LoadingState } from "./kit/LoadingState.tsx"
import { type StageTab, viewedStep } from "./model.ts"
import { BarTitle } from "./shell/BarTitle.tsx"
import { StepTrack } from "./shell/StepTrack.tsx"
import { TaskListToggle } from "./shell/TaskListToggle.tsx"
import { ProjectTile } from "./sidebar/ProjectTile.tsx"
import type { ProjectFacts } from "./sidebar/project-model.ts"
import "./task-loading.css"

/** The three steps as inert tabs: which one is open is known from the address, how far each is is not. */
const TABS: StageTab[] = FLOW_STEPS.map((step) => ({
  key: step.id,
  step: step.id,
  label: step.label,
  state: "",
  tone: "todo",
  enabled: true,
  title: step.label,
  added: 0,
}))

const SIDEBAR_TABS = ["Conversation", "Terminal", "Files"]

export function TaskLoading({
  title,
  project,
  view,
  menu,
  error,
  onRetry,
  onHome,
  onSearch,
  railWidth,
}: {
  title?: string
  project?: ProjectFacts
  /** The step page the address asks for (`01-plan.md`, `implement`); absent: the task's current step. */
  view?: string | null
  /** The task list is closed: the header carries the button that brings it back, as the loaded header does. */
  menu?: { onOpen: () => void } | null
  error: Error | null
  onRetry?: () => void
  onHome?: () => void
  /** "another task": opens the command box. */
  onSearch?: () => void
  /** The right sidebar's width when it is open beside the page. */
  railWidth?: number
}) {
  const step: FlowStepId | null = viewedStep(view ?? "")
  const label = FLOW_STEPS.find((entry) => entry.id === step)?.label
  const what = label !== undefined ? `Opening the ${label}` : "Opening the task"
  return (
    <div
      className="q-task-loading"
      aria-busy={error === null}
      data-testid="task-loading"
      style={
        railWidth !== undefined
          ? { gridTemplateColumns: `minmax(0,1fr) ${railWidth}px` }
          : undefined
      }
    >
      <div className="tb-bars" data-testid="task-loading-header">
        <header className="tb-head">
          {menu ? <TaskListToggle look="bar" onOpen={menu.onOpen} /> : null}
          {project !== undefined ? (
            <>
              <ProjectTile letters={project.letters} color={project.color} label={project.label} />
              <span className="tb-project">{project.label} /</span>
            </>
          ) : null}
          <BarTitle>{title || "Your task"}</BarTitle>
        </header>
        <div aria-hidden="true" inert>
          <StepTrack tabs={TABS} step={step} onOpen={() => {}} />
        </div>
      </div>
      <div className="q-tl-page">
        <LoadingState
          kind="task"
          what={what}
          error={error}
          failedTitle="This task didn't open"
          onRetry={onRetry}
          back={onHome ? { label: "Home", onClick: onHome } : undefined}
          slowNote={
            onHome ? (
              <>
                Large plans take a moment. You can keep working:{" "}
                <button type="button" className="q-link" onClick={onHome}>
                  Home
                </button>
                {onSearch ? (
                  <>
                    {" · "}
                    <button type="button" className="q-link" onClick={onSearch}>
                      another task
                    </button>
                  </>
                ) : null}
              </>
            ) : undefined
          }
        />
      </div>
      {railWidth !== undefined ? (
        <aside className="q-tl-rail" aria-hidden="true">
          <div className="q-tl-rail-tabs">
            {SIDEBAR_TABS.map((name, at) => (
              <span key={name} data-on={at === 0 ? "true" : undefined}>
                {name}
              </span>
            ))}
          </div>
          <LoadingRail />
        </aside>
      ) : null}
    </div>
  )
}
