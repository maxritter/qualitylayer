import { cn } from "cn"
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Columns3Icon,
  CompassIcon,
  FactoryIcon,
  HouseIcon,
  PanelLeftIcon,
  ShapesIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { TaskSummary } from "./api.ts"
import type { Route } from "./hooks.ts"
import { appShortcut, CHORD } from "./kit/command-keys.ts"
import { Logo } from "./Logo.tsx"
import { MachineSwitch, type SwitchView } from "./machines/MachineSwitch.tsx"
import { NEED_WORD, type TaskFilter } from "./model.ts"
import type { RunWindow } from "./run-context.tsx"
import { NewMenu, type NewPick } from "./sidebar/NewMenu.tsx"
import type { ProjectFacts, RowGroup } from "./sidebar/project-model.ts"
import { SearchRow } from "./sidebar/SearchRow.tsx"
import { RunRow, TaskRow } from "./sidebar/TaskRow.tsx"
import type { StatusTaskGroups } from "./sidebar-helpers.ts"

/** Home in the sidebar's places, with how many tasks wait for the person. */
function HomePlace({
  current,
  interaction,
  waiting,
  onHome,
}: {
  current: boolean
  interaction: boolean
  waiting: number
  onHome: () => void
}) {
  return (
    <button
      type="button"
      className="q-sitem ir-home-nav"
      aria-current={current ? "page" : undefined}
      onClick={onHome}
      title={appShortcut(
        interaction ? "Home · Questions, approvals and running tasks" : "Home",
        CHORD.home,
      )}
    >
      <HouseIcon className="size-4" aria-hidden="true" />
      <span className="ir-place-label">Home</span>
      {interaction ? null : <small>Your tasks on this computer</small>}
      {waiting > 0 ? <span className="ir-place-count">{waiting}</span> : null}
    </button>
  )
}

export function SidebarTopChrome({
  machines,
  onHome,
  onHide,
  onNewTask,
  newTaskOpen,
  onOpenSearch,
  route,
  interaction,
  homeWaiting,
  onBoard,
  onProduct,
  onArtifacts,
  onFactories,
}: {
  machines: SwitchView | null
  onHome: () => void
  onHide: () => void
  onNewTask?: (button: HTMLElement, pick: NewPick) => void
  newTaskOpen?: boolean
  onOpenSearch: () => void
  route: Route
  interaction?: boolean
  homeWaiting: number
  onBoard?: () => void
  onProduct?: () => void
  onArtifacts: () => void
  onFactories?: () => void
}) {
  return (
    <>
      <div className="group/brand flex min-w-0 items-center gap-0.5">
        {machines !== null ? (
          <MachineSwitch view={machines} placement="sidebar" />
        ) : (
          <button
            type="button"
            className="q-brand min-w-0 flex-1 border-0 bg-transparent text-left"
            onClick={onHome}
            title="QualityLayer"
          >
            <Logo />
            <span className="truncate">QualityLayer</span>
          </button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "order-first text-muted-foreground",
            onNewTask !== undefined && "w-7 min-w-7",
          )}
          onClick={onHide}
          aria-label="Hide the task list"
          title={appShortcut("Hide the task list", CHORD.taskList)}
        >
          <PanelLeftIcon />
        </Button>
        {onNewTask !== undefined ? (
          <NewMenu cardOpen={newTaskOpen === true} onPick={onNewTask} />
        ) : null}
      </div>
      <SearchRow onOpen={onOpenSearch} />
      <HomePlace
        current={route.view === "home"}
        interaction={interaction === true}
        waiting={homeWaiting}
        onHome={onHome}
      />
      {onBoard ? (
        <button
          type="button"
          className="q-sitem ir-home-nav"
          aria-current={route.view === "board" ? "page" : undefined}
          title="Board · Prioritize ideas and track delivery"
          onClick={onBoard}
          data-testid="board-place"
        >
          <Columns3Icon className="size-4" aria-hidden="true" />
          <span className="ir-place-label">Board</span>
        </button>
      ) : null}
      {onProduct !== undefined ? (
        <button
          type="button"
          className="q-sitem ir-product-nav"
          aria-current={route.view === "product" ? "page" : undefined}
          onClick={onProduct}
          title="Product · Brief, Principles, Personas, Initiatives and PRD"
          data-testid="product-place"
        >
          <CompassIcon className="size-4" aria-hidden="true" />
          <span className="ir-place-label">Product</span>
        </button>
      ) : null}
      <button
        type="button"
        className="q-sitem ir-artifacts-nav"
        aria-current={route.view === "artifacts" || route.view === "artifact" ? "page" : undefined}
        onClick={onArtifacts}
        title={appShortcut(
          "Artifacts · every project's lasting artifacts and the drafts in open tasks",
          CHORD.artifacts,
        )}
        data-testid="artifacts-place"
      >
        <ShapesIcon className="size-4" aria-hidden="true" />
        <span className="ir-place-label">Artifacts</span>
      </button>
      {onFactories !== undefined ? (
        <button
          type="button"
          className="q-sitem ir-artifacts-nav ir-factories-nav"
          aria-current={route.view === "factories" ? "page" : undefined}
          onClick={onFactories}
          title="Factories · workflows, stages, components and automations"
          data-testid="factories-place"
        >
          <FactoryIcon className="size-4" aria-hidden="true" />
          <span className="ir-place-label">Factories</span>
        </button>
      ) : null}
    </>
  )
}

type RowBaseProps = {
  onTaskMenu?: (task: TaskSummary, event: React.MouseEvent) => void
  oneLine: boolean
  detailed: boolean
  unread: ReadonlySet<string>
  factsOf: (task: TaskSummary) => ProjectFacts
  route: Route
  go: (route: Route) => void
  now: number
  interaction?: boolean
}

function SidebarTaskList({
  tasks,
  group,
  withInteraction = true,
  base,
}: {
  tasks: TaskSummary[]
  group: RowGroup
  withInteraction?: boolean
  base: RowBaseProps
}) {
  return (
    <>
      {tasks.map((t) => (
        <TaskRow
          key={t.id}
          onMenu={base.onTaskMenu}
          oneLine={base.oneLine}
          detailed={base.detailed}
          unread={base.unread.has(t.id)}
          project={base.factsOf(t)}
          task={t}
          group={group}
          route={base.route}
          go={base.go}
          now={base.now}
          {...(withInteraction ? { interaction: base.interaction } : {})}
        />
      ))}
    </>
  )
}

function FoldableTaskGroup({
  testId,
  label,
  count,
  open,
  onToggle,
  tasks,
  base,
  footer,
}: {
  testId: string
  label: string
  count: number
  open: boolean
  onToggle: () => void
  tasks: TaskSummary[]
  base: RowBaseProps
  footer?: ReactNode
}) {
  return (
    <div className="q-sgroup" data-testid={testId}>
      <button type="button" className="q-shead" aria-expanded={open} onClick={onToggle}>
        <span>{label}</span>
        <span>
          {count}
          {open ? (
            <ChevronDownIcon className="size-3" aria-hidden="true" />
          ) : (
            <ChevronRightIcon className="size-3" aria-hidden="true" />
          )}
        </span>
      </button>
      {open ? (
        <SidebarTaskList tasks={tasks} group="shipped" withInteraction={false} base={base} />
      ) : null}
      {footer}
    </div>
  )
}

function OpenTaskSection({
  visible,
  testId,
  headClass,
  label,
  count,
  tasks,
  group,
  emptyLabel,
  extra,
  base,
}: {
  visible: boolean
  testId: string
  headClass: string
  label: string
  count: number
  tasks: TaskSummary[]
  group: Exclude<RowGroup, "shipped">
  emptyLabel: string
  extra?: ReactNode
  base: RowBaseProps
}) {
  if (!visible) return null
  return (
    <div className="q-sgroup" data-testid={testId}>
      <div className={headClass}>
        <span>{label}</span>
        <span>{count}</span>
      </div>
      <SidebarTaskList tasks={tasks} group={group} base={base} />
      {extra}
      {count === 0 ? <p className="q-nav-empty">{emptyLabel}</p> : null}
    </div>
  )
}

function shouldShowStatusSection(
  allowed: boolean,
  filtered: boolean,
  firstRun: boolean,
  itemCount: number,
  displayCount = itemCount,
): boolean {
  if (!allowed) return false
  if (filtered && itemCount === 0) return false
  return !firstRun || displayCount > 0
}

export function SidebarStatusGroups({
  groups,
  currentTask,
  currentHidden,
  currentGroup,
  filterNeed,
  filtered,
  firstRun,
  searching,
  openId,
  shippedOpen,
  archivedOpen,
  onToggleShipped,
  onToggleArchived,
  unboundRuns,
  onOpenRun,
  emptyFiltered,
  nothingFound,
  base,
}: {
  groups: StatusTaskGroups
  currentTask: TaskSummary | undefined
  currentHidden: boolean
  currentGroup: RowGroup
  filterNeed: TaskFilter["need"]
  filtered: boolean
  firstRun: boolean
  searching: boolean
  openId: string | null
  shippedOpen: boolean
  archivedOpen: boolean
  onToggleShipped: () => void
  onToggleArchived: () => void
  unboundRuns: RunWindow[]
  onOpenRun: (run: RunWindow) => void
  emptyFiltered: boolean
  nothingFound: ReactNode
  base: RowBaseProps
}) {
  const show = (need: Exclude<TaskFilter["need"], "">) => filterNeed === "" || filterNeed === need
  const idle = groups.idle ?? []
  const statusEmpty = [groups.you, groups.progress, idle, groups.shipped, groups.archived].every(
    (tasks) => tasks.length === 0,
  )
  const runningCount = groups.progress.length + unboundRuns.length
  const visibleShipped = groups.shipped.filter((t, i) => searching || i < 12 || t.id === openId)
  const shippedFooter =
    shippedOpen && !searching && groups.shipped.length > 12 ? (
      <p className="q-smore m-0" data-testid="shipped-more">
        {groups.shipped.length - 12} more. Search finds them.
      </p>
    ) : null
  return (
    <>
      {currentHidden && currentTask !== undefined ? (
        <div className="q-sgroup" data-testid="group-current">
          <div className="q-shead">
            <span>Open now</span>
          </div>
          <SidebarTaskList tasks={[currentTask]} group={currentGroup} base={base} />
        </div>
      ) : null}
      <OpenTaskSection
        visible={shouldShowStatusSection(show("you"), filtered, firstRun, groups.you.length)}
        testId="group-you"
        headClass="q-shead you"
        label={base.interaction === true ? "Your turn" : NEED_WORD.you}
        count={groups.you.length}
        tasks={groups.you}
        group="you"
        emptyLabel="Nothing right now"
        base={base}
      />
      <OpenTaskSection
        visible={shouldShowStatusSection(
          show("running"),
          filtered,
          firstRun,
          groups.progress.length,
          runningCount,
        )}
        testId="group-running"
        headClass="q-shead"
        label={NEED_WORD.running}
        count={runningCount}
        tasks={groups.progress}
        group="running"
        emptyLabel="No agent is working"
        extra={unboundRuns.map((run) => (
          <RunRow key={run.id} run={run} onOpen={onOpenRun} oneLine={base.oneLine} />
        ))}
        base={base}
      />
      <OpenTaskSection
        visible={filterNeed === "" && idle.length > 0}
        testId="group-no-agent"
        headClass="q-shead"
        label="No agent"
        count={idle.length}
        tasks={idle}
        group="idle"
        emptyLabel=""
        base={base}
      />
      {show("shipped") && (!filtered || groups.shipped.length > 0) ? (
        <FoldableTaskGroup
          testId="group-shipped"
          label={NEED_WORD.shipped}
          count={groups.shipped.length}
          open={shippedOpen}
          onToggle={onToggleShipped}
          tasks={visibleShipped}
          base={base}
          footer={shippedFooter}
        />
      ) : null}
      {filterNeed === "" && (!filtered || groups.archived.length > 0) ? (
        <FoldableTaskGroup
          testId="archived-group"
          label="Archived"
          count={groups.archived.length}
          open={archivedOpen}
          onToggle={onToggleArchived}
          tasks={groups.archived}
          base={base}
        />
      ) : null}
      {statusEmpty && !emptyFiltered ? nothingFound : null}
    </>
  )
}
