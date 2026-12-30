import type { RefObject } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  keepWhile,
} from "@/components/ui/dialog"
import type { TaskDetail } from "./api.ts"
import type { useTaskArtifacts } from "./artifact/TaskArtifact.tsx"
import type { ClipboardCopy } from "./clipboard.ts"
import { type BuildLaunchSelection, ImplementStart } from "./ImplementStart.tsx"
import type { useTaskApproval } from "./task-view/useTaskApproval.ts"

function resolveBuildDialogFinalFocus(opts: {
  opener: { task: string; element: HTMLElement | null } | null
  taskId: string
  foregroundTask: string
}): HTMLElement | boolean {
  const { opener, taskId, foregroundTask } = opts
  if (!opener || opener.task !== taskId || foregroundTask !== taskId) return false
  const active = document.activeElement
  if (
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== opener.element &&
    !active.closest(".q-build-launch-dialog")
  )
    return false
  if (opener.element?.isConnected) return opener.element
  return (
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="task-agent-build-ready"] .q-agent-ready-actions > button',
      ),
    ).find(
      (button) =>
        button.textContent?.trim() === "Start the build" &&
        button.getClientRects().length > 0 &&
        button.closest("[inert], [hidden]") === null,
    ) ?? true
  )
}

function buildConfirmLabel(
  selection: BuildLaunchSelection,
  approved: boolean,
  buildLaunchFailed: boolean,
): string {
  if (!approved) return selection.runWhere === "app" ? "Approve & start" : "Approve"
  if (selection.runWhere === "app") return buildLaunchFailed ? "Retry start" : "Start the build"
  return buildLaunchFailed ? "Retry" : "Done"
}

export function TaskBuildDialog({
  task,
  approval,
  foreground,
  artifacts,
  onCopy,
}: {
  task: TaskDetail
  approval: ReturnType<typeof useTaskApproval>
  foreground: RefObject<{ task: string; view: string; reader: boolean }>
  artifacts: ReturnType<typeof useTaskArtifacts>
  onCopy: ClipboardCopy
}) {
  const {
    implementationChoice,
    buildScheduleDefault,
    buildBusy,
    dismissImplementationChoice,
    buildOpener,
    confirmBuildStart,
    currentBuildApproved,
    buildApproved,
    buildLaunchFailed,
  } = approval
  return (
    <Dialog
      key="build-start-choice"
      open={implementationChoice === task.id}
      onOpenChange={(open, details) =>
        open ? undefined : keepWhile(buildBusy, open, details, dismissImplementationChoice)
      }
    >
      <DialogContent
        className="q-build-launch-dialog max-h-[calc(100dvh-2rem)] overflow-hidden sm:max-w-[640px]"
        overlayProps={{ forceRender: true }}
        showCloseButton={!buildBusy}
        finalFocus={() =>
          resolveBuildDialogFinalFocus({
            opener: buildOpener.current,
            taskId: task.id,
            foregroundTask: foreground.current.task,
          })
        }
      >
        <DialogHeader>
          <DialogTitle>Start the build</DialogTitle>
          <DialogDescription className="sr-only">
            Choose where this Plan is built.
          </DialogDescription>
        </DialogHeader>
        <ImplementStart
          key={buildScheduleDefault ? "schedule" : "now"}
          task={task.slug}
          planned={task.session?.agent ?? "claude-code"}
          flow={task.flow}
          initialWhen={buildScheduleDefault ? "later" : "now"}
          onCopy={onCopy}
          onStarted={dismissImplementationChoice}
          onOpened={dismissImplementationChoice}
          onConfirmStart={confirmBuildStart}
          planApproved={
            task.stage !== "plan" || task.gate?.decision === "approved" || currentBuildApproved()
          }
          artifacts={{
            data: artifacts.list.data?.task ?? null,
            loading: artifacts.list.loading,
            error: artifacts.list.error,
            reload: artifacts.list.reload,
          }}
          confirmLabel={(selection) =>
            buildConfirmLabel(
              selection,
              buildApproved() || task.stage !== "plan",
              buildLaunchFailed,
            )
          }
          onCancel={dismissImplementationChoice}
          cancelDisabled={buildBusy}
          compact
        />
      </DialogContent>
    </Dialog>
  )
}

export function TaskDeleteDialog({
  open,
  onOpenChange,
  task,
  onArchive,
  onDelete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: TaskDetail
  onArchive: () => void
  onDelete: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete “{task.title}”?</DialogTitle>
          <DialogDescription>
            Its plan folder
            {` (docs/plans/${task.slug})`} and its state are removed from this computer. Commits and
            branches in git stay.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="items-center sm:justify-between">
          {task.archived ? (
            <span />
          ) : (
            <button
              type="button"
              className="q-link"
              onClick={() => {
                onOpenChange(false)
                onArchive()
              }}
            >
              Archive it instead
            </button>
          )}
          <span className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="destructive" className="q-delete-confirm" onClick={onDelete}>
              Delete
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
