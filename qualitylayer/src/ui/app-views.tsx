import type { TaskDetail } from "./api.ts"
import { AppPrimaryRoute } from "./app-primary-route.tsx"
import type { AppRoutesProps } from "./app-route-props.ts"
import { AppSettingsRoute } from "./app-settings-route.tsx"
import { AppTaskSection } from "./app-task-section.tsx"
import type { Route } from "./hooks.ts"
import { Logo } from "./Logo.tsx"
import type { useOptionalRuns } from "./run-context.tsx"
import { NeedsYouBeacon } from "./shell/NeedsYouBeacon.tsx"
import { TaskListToggle } from "./shell/TaskListToggle.tsx"
import { NewMenu, type NewPick } from "./sidebar/NewMenu.tsx"
import { TOP_BAR_TOOLS } from "./TaskView.tsx"

export function AppTopChrome({
  showTopBar,
  productionApi,
  route,
  openTask,
  compact,
  navToggle,
  onOpenNav,
  newTask,
  openNewTask,
}: {
  showTopBar: boolean
  productionApi: boolean
  route: Route
  openTask: TaskDetail | null
  compact: boolean
  navToggle: React.RefObject<HTMLButtonElement | null>
  onOpenNav: () => void
  newTask: boolean
  openNewTask: (button: HTMLElement, pick?: NewPick) => void
}) {
  if (!showTopBar) return null
  return (
    <div
      className="flex h-12 flex-none items-center gap-2.5 border-b border-line bg-sidebar px-3 text-sm"
      data-testid="top-bar"
      data-interaction-task={productionApi && route.view === "task" ? "true" : undefined}
    >
      <TaskListToggle look="ghost" compact={compact} ref={navToggle} onOpen={onOpenNav} />
      <Logo className="size-[18px]" />
      <b className="min-w-0 truncate">
        {route.view === "task" && openTask !== null ? openTask.title : "QualityLayer"}
      </b>
      <span className="flex-1" />
      <NeedsYouBeacon />
      <NewMenu cardOpen={newTask} onPick={openNewTask} />
      <span id={TOP_BAR_TOOLS} className="contents" />
    </div>
  )
}

export function AppQuitFailureAlert({ runs }: { runs: ReturnType<typeof useOptionalRuns> }) {
  const failure = runs?.support?.appQuitFailure
  if (!failure) return null
  return (
    <div role="alert" className="q-run-error px-4 py-3 border-b border-line">
      <b>Some agents could not be stopped when the App quit.</b>
      <ul>
        {failure.failures.map((item) => (
          <li key={item.run}>{item.message}</li>
        ))}
      </ul>
      <span>Open the agent's window to check it.</span>
    </div>
  )
}

export function AppMainRoutes({ p }: { p: AppRoutesProps }) {
  const shut = p.licenceGate.shut && p.route.view !== "settings"
  return (
    <>
      {shut ? null : <AppPrimaryRoute p={p} />}
      <AppSettingsRoute p={p} />
      {shut ? p.licenceGate.card : <AppTaskSection p={p} />}
    </>
  )
}
