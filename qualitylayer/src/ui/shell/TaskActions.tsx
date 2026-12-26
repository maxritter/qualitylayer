import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CoinsIcon,
  FolderOpenIcon,
  Trash2Icon,
} from "lucide-react"
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import type { TaskCost } from "../../core/cost/labels.ts"
import { ArchiveConfirmDialog } from "../chat/ChatPageDialogs.tsx"
import { hasLiveTaskRun, useArchiveConfirm } from "../chat/use-chat-archive.ts"
import { useQuery, useViewportWidth } from "../hooks.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { useWatchOnly } from "../kit/WatchOnly.tsx"
import { offersHostActions } from "../machines/framed.ts"
import { useOptionalRuns } from "../run-context.tsx"
import { landingOf, prOpen } from "./lines.ts"
import { TaskActionDialog } from "./TaskActionDialog.tsx"
import { type MenuPanel, showTaskFolder, TaskMoreMenu } from "./TaskMoreMenu.tsx"
import { FOLD, useActionFold } from "./useActionFold.ts"

/** The widest window whose top bar is the shell's one row (shell.css, 480 px). */
export const PHONE_BAR = 480

function LifecycleActionButtons({
  archived,
  busy,
  onArchive,
  onDelete,
}: {
  archived: boolean
  busy: boolean
  onArchive: () => void
  onDelete: (opener: HTMLElement) => void
}) {
  return (
    <>
      <span className="ir-task-sep" aria-hidden="true" />
      <button
        type="button"
        className="q-btn quiet sm ir-task-icon ir-task-archive"
        aria-label={archived ? "Restore" : "Archive"}
        title={archived ? "Restore" : "Archive"}
        disabled={busy}
        onClick={onArchive}
      >
        {archived ? (
          <ArchiveRestoreIcon size={16} aria-hidden="true" />
        ) : (
          <ArchiveIcon size={16} aria-hidden="true" />
        )}
      </button>
      <span className="ir-task-delete">
        <button
          type="button"
          className="q-btn quiet sm ir-task-icon"
          aria-label="Delete…"
          title="Delete…"
          disabled={busy}
          onClick={(event) => onDelete(event.currentTarget)}
        >
          <Trash2Icon size={16} aria-hidden="true" />
        </button>
      </span>
    </>
  )
}

function UtilitiesGroup({
  contextFolded,
  utilities,
  api,
  taskId,
}: {
  contextFolded: boolean
  utilities: ReactNode
  api: TaskSurfaceProps["api"]
  taskId: string
}) {
  return (
    <>
      {contextFolded ? null : <span className="ir-task-sep" aria-hidden="true" />}
      {utilities}
      {offersHostActions() ? (
        <button
          type="button"
          className="q-btn quiet sm ir-task-icon"
          aria-label="Show task folder"
          title="Show task folder"
          onClick={() => void showTaskFolder(api, taskId)}
        >
          <FolderOpenIcon size={16} aria-hidden="true" />
        </button>
      ) : null}
    </>
  )
}

function TaskActionBar({
  actionButtons,
  menuTrigger,
  foldLevel,
  phone,
  fold,
  contextFolded,
  lifecycleFolded,
  panel,
  task,
  api,
  busy,
  utilities,
  directUtilities,
  onCopy,
  onOpenAgent,
  onSetPanel,
  onMenuPanel,
  onArchive,
  onMarkMerged,
}: {
  actionButtons: RefObject<HTMLDivElement | null>
  menuTrigger: RefObject<HTMLButtonElement | null>
  foldLevel: number
  phone: boolean
  fold: boolean
  contextFolded: boolean
  lifecycleFolded: boolean
  panel: MenuPanel | null
  task: TaskSurfaceProps["task"]
  api: TaskSurfaceProps["api"]
  busy: boolean
  utilities?: ReactNode
  directUtilities?: ReactNode
  onCopy: TaskSurfaceProps["onCopy"]
  onOpenAgent: TaskSurfaceProps["onOpenAgent"]
  onSetPanel: (next: MenuPanel, opener: HTMLElement) => void
  onMenuPanel: (next: MenuPanel) => void
  onArchive: () => void
  onMarkMerged: (() => void) | undefined
}) {
  return (
    <div
      ref={actionButtons}
      className="ir-task-actions flex flex-wrap items-center justify-end gap-2"
      data-testid="task-header-actions"
      data-fold={foldLevel}
    >
      {phone ? null : <span className="ir-task-group-divider" aria-hidden="true" />}
      {contextFolded ? null : (
        <button
          type="button"
          className="q-btn quiet sm ir-task-icon"
          title="Open task cost details"
          aria-label="Cost"
          aria-haspopup="dialog"
          aria-expanded={panel === "cost"}
          onClick={(event) => onSetPanel("cost", event.currentTarget)}
        >
          <CoinsIcon size={16} aria-hidden="true" />
          <span className="ir-task-tool-label">Cost</span>
        </button>
      )}
      {directUtilities}
      {phone || fold ? null : (
        <UtilitiesGroup
          contextFolded={contextFolded}
          utilities={utilities}
          api={api}
          taskId={task.id}
        />
      )}
      <TaskMoreMenu
        task={task}
        api={api}
        busy={busy}
        phone={phone}
        changesOverflow={false}
        fold={fold}
        lifecycleFolded={lifecycleFolded}
        contextFolded={contextFolded}
        triggerRef={menuTrigger}
        onCopy={onCopy}
        onPanel={onMenuPanel}
        onArchive={onArchive}
        onMarkMerged={onMarkMerged}
        onAgent={onOpenAgent}
      />
      {phone || lifecycleFolded ? null : (
        <LifecycleActionButtons
          archived={Boolean(task.archived)}
          busy={busy}
          onArchive={onArchive}
          onDelete={(opener) => onSetPanel("delete", opener)}
        />
      )}
    </div>
  )
}

function useTaskPanelState(taskId: string) {
  const focusTrigger = useRef<HTMLElement | null>(null)
  const focusLabel = useRef<string | null>(null)
  const returnToMenu = useRef(false)
  const [opened, setOpened] = useState<{ task: string; panel: MenuPanel } | null>(null)
  const panel = opened?.task === taskId ? opened.panel : null
  const setPanel = useCallback(
    (next: MenuPanel | null, opener?: HTMLElement) => {
      if (next !== null) {
        focusTrigger.current =
          opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
        focusLabel.current =
          focusTrigger.current?.dataset.testid ??
          focusTrigger.current?.getAttribute("aria-label") ??
          null
      }
      setOpened(next === null ? null : { task: taskId, panel: next })
    },
    [taskId],
  )
  useEffect(() => {
    focusTrigger.current = null
    focusLabel.current = null
    returnToMenu.current = false
    setPanel(null)
  }, [setPanel])
  return { panel, setPanel, focusTrigger, focusLabel, returnToMenu }
}

function useTaskActionRunner(reload: () => void) {
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await action()
      reload()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not finish. Try again.")
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

/** The task's cost: the one the page already has, else read once its panel opens. */
function useTaskCost({
  api,
  taskId,
  knownCost,
  version,
  wanted,
}: Pick<TaskSurfaceProps, "api" | "version"> & {
  taskId: string
  knownCost: TaskCost | null | undefined
  wanted: boolean
}) {
  const known = knownCost !== undefined
  const read = useQuery(
    () => (known || !wanted ? Promise.resolve(null) : api.cost(taskId)),
    [taskId, known, version, wanted],
  )
  return known ? { ...read, data: knownCost, error: null } : read
}

/** Archive or restore; a task whose agent still runs asks first. */
function useTaskArchive({
  task,
  api,
  reload,
  onDeleted,
  onArchive,
  run,
}: Pick<TaskSurfaceProps, "task" | "api" | "reload" | "onDeleted"> & {
  onArchive: (() => void | Promise<void>) | undefined
  run: (action: () => Promise<unknown>) => Promise<void>
}) {
  const windows = useOptionalRuns()
  const archiveAndRefresh = async (taskId: string, archived: boolean) => {
    await api.archive(taskId, archived)
    void windows?.refresh()
    if (archived) onDeleted?.()
  }
  const archiveConfirm = useArchiveConfirm(async (taskId) => {
    await archiveAndRefresh(taskId, true)
    reload()
  })
  const archive = () => {
    if (onArchive) return onArchive()
    if (!task.archived && hasLiveTaskRun(windows?.runs ?? [], task.id)) {
      archiveConfirm.request(task.id)
      return
    }
    return run(() => archiveAndRefresh(task.id, !task.archived))
  }
  return { archive, archiveConfirm }
}

export function TaskActions({
  task,
  api,
  onCopy,
  reload,
  onDeleted,
  cost: knownCost,
  version,
  controls = true,
  host,
  onArchive,
  onOpenAgent,
  utilities,
  directUtilities,
}: Pick<
  TaskSurfaceProps,
  "task" | "api" | "onCopy" | "reload" | "planning" | "onDeleted" | "version" | "onOpenAgent"
> & {
  cost?: TaskCost | null
  controls?: boolean
  host?: HTMLElement | null
  onArchive?: () => void | Promise<void>
  utilities?: ReactNode
  directUtilities?: ReactNode
}) {
  const actionButtons = useRef<HTMLDivElement | null>(null)
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  const { panel, setPanel, focusTrigger, focusLabel, returnToMenu } = useTaskPanelState(task.id)
  const { busy, run } = useTaskActionRunner(reload)
  const phone = useViewportWidth() <= PHONE_BAR
  const foldLevel = useActionFold(host, phone, actionButtons)
  const cost = useTaskCost({ api, taskId: task.id, knownCost, version, wanted: panel === "cost" })
  const { archive, archiveConfirm } = useTaskArchive({
    task,
    api,
    reload,
    onDeleted,
    onArchive,
    run,
  })
  const watchOnly = useWatchOnly()
  const landing = landingOf(task)
  const merges = landing !== null && !task.archived && !prOpen(task) && !watchOnly
  const markMerged = () =>
    void run(async () => {
      if (!landing?.scope) throw new Error("Open the task again before marking it as merged.")
      await api.markMerged(task.id, landing.scope)
    })
  const confirmDelete = () =>
    void run(async () => {
      if (!task.archived) await api.archive(task.id, true)
      await api.deleteTask(task.id)
      setPanel(null)
      onDeleted?.()
    })
  const controlButtons = controls ? (
    <TaskActionBar
      actionButtons={actionButtons}
      menuTrigger={menuTrigger}
      foldLevel={foldLevel}
      phone={phone}
      fold
      contextFolded={foldLevel >= FOLD.actions}
      lifecycleFolded
      panel={panel}
      task={task}
      api={api}
      busy={busy}
      utilities={utilities}
      directUtilities={directUtilities}
      onCopy={onCopy}
      onOpenAgent={onOpenAgent}
      onSetPanel={setPanel}
      onMenuPanel={(next) => {
        returnToMenu.current = true
        setPanel(next)
      }}
      onArchive={() => void archive()}
      onMarkMerged={merges ? markMerged : undefined}
    />
  ) : null
  return (
    <>
      {host ? createPortal(controlButtons, host) : controlButtons}
      <TaskActionDialog
        panel={panel}
        task={task}
        cost={cost}
        busy={busy}
        returnToMenu={returnToMenu}
        menuTrigger={menuTrigger}
        focusTrigger={focusTrigger}
        focusLabel={focusLabel}
        actionButtons={actionButtons}
        onClose={() => setPanel(null)}
        onConfirmDelete={confirmDelete}
      />
      <ArchiveConfirmDialog
        open={archiveConfirm.open}
        busy={archiveConfirm.busy}
        problem={archiveConfirm.problem}
        keepLabel="Keep working"
        onClose={archiveConfirm.close}
        onAccept={archiveConfirm.accept}
      />
    </>
  )
}
