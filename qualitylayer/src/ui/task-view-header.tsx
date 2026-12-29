import { cn } from "cn"
import { ArchiveIcon, ArchiveRestoreIcon, FileTextIcon, Trash2Icon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { TaskCost, TaskDetail } from "./api.ts"
import type { TaskSurfaceProps } from "./interaction/props.ts"
import { ReportThis } from "./ReportThis.tsx"
import { Resizer, type StoredWidth } from "./Resizer.tsx"
import { TaskTopBar } from "./shell/TaskTopBar.tsx"

export function TaskHeaderSection({
  surfaceProps,
  costData,
  menu,
  panel,
  viewedStageId,
}: {
  surfaceProps: TaskSurfaceProps
  /** The factory stage the page shows, also when the address names none. */
  viewedStageId?: string | undefined
  costData: TaskCost | null
  menu: { compact: boolean; onOpen: () => void } | null
  panel: { open: boolean; onToggle: () => void }
}) {
  return (
    <TaskTopBar
      {...surfaceProps}
      viewedStageId={viewedStageId}
      cost={costData}
      // A narrow window has the button in the App's own bar above.
      onTaskList={menu?.compact ? undefined : menu?.onOpen}
      panel={panel}
    />
  )
}

export function TaskBanners({
  task,
  decisionError,
  onRestore,
  onConfirmDelete,
}: {
  task: TaskDetail
  decisionError: string | null
  onRestore: () => void
  onConfirmDelete: () => void
}) {
  return (
    <>
      {task.archived ? (
        <p
          className="m-0 flex items-center gap-3 border-b border-line bg-surface-2 px-8 py-2 text-[13px] text-muted-foreground"
          data-testid="archived-banner"
        >
          <ArchiveIcon className="size-4" />
          {task.earlier === true
            ? "Archived: an earlier-workflow task cannot be continued; its files stay as they are."
            : "Archived: no agent picks this task up until you restore it."}
          {task.earlier === true ? null : (
            <Button variant="outline" size="sm" onClick={onRestore}>
              <ArchiveRestoreIcon />
              Restore
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-coral"
            title="Delete this task and its files for good"
            onClick={onConfirmDelete}
          >
            <Trash2Icon />
            Delete…
          </Button>
        </p>
      ) : null}
      {task.earlier === true ? (
        <p
          className="m-0 flex items-center gap-3 border-b border-line bg-surface-2 px-8 py-2 text-[13px] text-muted-foreground"
          data-testid="earlier-banner"
        >
          <FileTextIcon className="size-4" />
          Earlier workflow: this task was made before the three steps. It cannot be continued; its
          files stay as they are. Open them under Files.
        </p>
      ) : null}
      {decisionError !== null ? (
        <p
          role="alert"
          className="m-0 flex flex-wrap items-baseline gap-x-3 border-b border-line bg-danger-soft px-8 py-2 text-[13px] text-danger"
        >
          <span className="min-w-0">{decisionError}</span>
          <ReportThis error={decisionError} className="ml-auto" />
        </p>
      ) : null}
    </>
  )
}

export function TaskSidebarColumn({
  effectiveRailOpen,
  compact,
  terminalRightActive,
  railSize,
  onResizing,
  closeSidebar,
  sidebar,
}: {
  effectiveRailOpen: boolean
  compact: boolean
  terminalRightActive: boolean
  railSize: StoredWidth
  onResizing?: (dragging: boolean) => void
  closeSidebar: () => void
  sidebar: ReactNode
}) {
  return (
    <div
      className={cn(
        "ir-task-sidebar-column relative flex min-h-0 min-w-0 [&>aside]:flex-1",
        !effectiveRailOpen && "overflow-hidden",
      )}
    >
      {effectiveRailOpen && !compact && !terminalRightActive ? (
        <Resizer
          side="left"
          label="Resize the sidebar"
          width={railSize.width}
          min={railSize.min}
          max={railSize.max}
          onResize={railSize.setWidth}
          onReset={railSize.reset}
          onDragging={onResizing}
          onCollapse={closeSidebar}
        />
      ) : null}
      {!compact ? sidebar : null}
    </div>
  )
}
