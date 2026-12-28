import { cn } from "cn"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CircleXIcon,
  FileTextIcon,
  PencilLineIcon,
  Trash2Icon,
} from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { Api, TaskCost, TaskDetail } from "./api.ts"
import type { TaskSurfaceProps } from "./interaction/props.ts"
import { ReportThis } from "./ReportThis.tsx"
import { Resizer, type StoredWidth } from "./Resizer.tsx"
import type { Fact } from "./shell/bar-facts.ts"
import { TaskTopBar } from "./shell/TaskTopBar.tsx"
import type { DerivedTaskViewState } from "./task-view-derived.ts"

type ValidationError = NonNullable<Awaited<ReturnType<Api["doc"]>>["validation"]>["errors"][number]

function checksCopy(
  errorCount: number,
  writing: boolean,
  historicalFormat: boolean,
  agentName: string,
) {
  const plural = errorCount === 1 ? "" : "s"
  if (historicalFormat) {
    return {
      chip: `Older document format · ${errorCount} finding${plural}`,
      body: "These findings compare this saved document with the current format. Code check results are shown in Verify.",
      Icon: FileTextIcon,
    }
  }
  if (writing) {
    return {
      chip: `being written · ${errorCount} format finding${plural}`,
      body: `${agentName} fills these parts before it asks for your approval; nothing here needs you.`,
      Icon: PencilLineIcon,
    }
  }
  return {
    chip: `Document format · ${errorCount} finding${plural}`,
    title: "Document format findings",
    body: "These findings concern the document format. Code check results are shown in Verify.",
    Icon: CircleXIcon,
  }
}

function Checks({
  body,
  findings,
  muted,
}: {
  body: string
  findings: readonly ValidationError[]
  muted: boolean
}) {
  return (
    <div className="grid gap-2 text-[13px]" data-testid="checks-chip">
      <p className="m-0 text-muted-foreground">{body}</p>
      {findings.map((c) => (
        <div key={`${c.rule}-${c.line}-${c.message}`}>
          <span
            className={cn(
              "font-mono text-xs",
              c.severity === "error" && !muted ? "text-danger" : "text-muted-foreground",
            )}
          >
            {c.rule} · line {c.line}
          </span>
          <p className="m-0">{c.message}</p>
          {c.fix_hint !== "" ? (
            <p className="m-0 text-xs text-muted-foreground">{c.fix_hint}</p>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** What a document on the page says of its own format, among the row's facts. */
function documentFacts(opts: {
  isDoc: boolean
  hasValidation: boolean
  derived: DerivedTaskViewState
}): Fact[] {
  const { isDoc, hasValidation, derived } = opts
  const { errors, warnings, writing, historicalFormat, agent } = derived
  if (!isDoc || !hasValidation || errors.length === 0) return []
  const muted = writing || historicalFormat
  const { chip, body, Icon } = checksCopy(errors.length, writing, historicalFormat, agent.name)
  return [
    {
      key: "document-format",
      icon: Icon,
      words: chip,
      ...(muted ? {} : { tone: "warn" as const }),
      panel: <Checks body={body} findings={[...errors, ...warnings]} muted={muted} />,
    },
  ]
}

export function TaskHeaderSection({
  surfaceProps,
  costData,
  menu,
  isDoc,
  hasValidation,
  derived,
  panel,
  viewedStageId,
}: {
  surfaceProps: TaskSurfaceProps
  /** The factory stage the page shows, also when the address names none. */
  viewedStageId?: string | undefined
  costData: TaskCost | null
  menu: { compact: boolean; onOpen: () => void } | null
  isDoc: boolean
  hasValidation: boolean
  derived: DerivedTaskViewState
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
      facts={documentFacts({ isDoc, hasValidation, derived })}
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
