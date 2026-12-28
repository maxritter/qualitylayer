import { FolderIcon } from "lucide-react"
import { type RefObject, useRef } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { TaskCost } from "../../core/cost/labels.ts"
import { flowStepOf } from "../../core/flow.ts"
import { CostTable } from "../CostPanel.tsx"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import type { MenuPanel } from "./TaskMoreMenu.tsx"

function CostDialogBody({
  task,
  cost,
}: {
  task: TaskSurfaceProps["task"]
  cost: { data: TaskCost | null | undefined; error: unknown; reload: () => void }
}) {
  if (cost.error) {
    return (
      <p role="alert">
        Could not read the cost.{" "}
        <button type="button" className="q-link" onClick={cost.reload}>
          Try again
        </button>
      </p>
    )
  }
  if (!cost.data) return <p>Reading the transcripts…</p>
  const liveStep =
    task.archived || task.stage === "shipped" ? undefined : (flowStepOf(task.stage) ?? undefined)
  return <CostTable cost={cost.data} live={liveStep} />
}

function DeleteDialogBody({
  project,
  cancel,
  busy,
  onCancel,
  onConfirm,
}: {
  project: string
  cancel: RefObject<HTMLButtonElement | null>
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <>
      <div className="flex items-center gap-2 text-muted-foreground">
        <FolderIcon size={15} className="shrink-0" aria-hidden="true" />
        <span className="wrap-anywhere">{project}</span>
      </div>
      <p>This permanently deletes the task’s documents and local records.</p>
      <div className="flex justify-end gap-2">
        <button type="button" ref={cancel} className="q-btn quiet" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="q-btn q-delete-confirm"
          disabled={busy}
          onClick={onConfirm}
        >
          Delete task
        </button>
      </div>
    </>
  )
}

export function TaskActionDialog({
  panel,
  task,
  cost,
  busy,
  opener,
  onClose,
  onConfirmDelete,
}: {
  panel: MenuPanel | null
  task: TaskSurfaceProps["task"]
  cost: { data: TaskCost | null | undefined; error: unknown; reload: () => void }
  busy: boolean
  /** The menu it was opened from takes the focus back. */
  opener: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onConfirmDelete: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <Dialog
      open={panel !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        initialFocus={panel === "delete" ? cancel : undefined}
        finalFocus={() => opener.current ?? true}
        className={
          panel === "cost" ? "ir-cost-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto" : undefined
        }
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere pr-6 leading-snug">
            {panel === "cost" ? "What it cost" : `Delete “${task.title}”?`}
          </DialogTitle>
        </DialogHeader>
        {panel === "cost" ? <CostDialogBody task={task} cost={cost} /> : null}
        {panel === "delete" ? (
          <DeleteDialogBody
            project={task.projectName || task.project}
            cancel={cancel}
            busy={busy}
            onCancel={onClose}
            onConfirm={onConfirmDelete}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
