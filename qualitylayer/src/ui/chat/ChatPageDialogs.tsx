import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Api, TaskDetail } from "../api.ts"
import type { RunWindow, useRuns, WorkflowController } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { StartWorkflow } from "./StartWorkflow.tsx"

export type ChatRunsState = NonNullable<ReturnType<typeof useRuns>>
export type ChatDocumentState = { name: string; markdown?: string; error?: string }

export function matchesSessionRun(
  run: RunWindow,
  taskId: string,
  session: { run: string; generation?: number; nativeSession?: string } | undefined,
) {
  if (!session || runTaskId(run) !== taskId) return false
  if (run.id !== session.run) return false
  return run.generation === session.generation && run.nativeSession === session.nativeSession
}

export function ArchiveConfirmDialog({
  open,
  busy,
  problem,
  keepLabel = "Keep chatting",
  onClose,
  onAccept,
}: {
  open: boolean
  busy: boolean
  problem: string | undefined
  keepLabel?: string
  onClose(open: boolean): void
  onAccept(): Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent aria-describedby="chat-archive-detail">
        <DialogHeader>
          <DialogTitle>Stop and archive?</DialogTitle>
        </DialogHeader>
        <p id="chat-archive-detail">The agent is still running.</p>
        {problem ? <p role="alert">{problem}</p> : null}
        <div className="q-chat-dialog-actions flex justify-end gap-2">
          <button type="button" className="q-btn" disabled={busy} onClick={() => onClose(false)}>
            {keepLabel}
          </button>
          <button
            type="button"
            className="q-btn primary"
            disabled={busy}
            onClick={() => void onAccept()}
          >
            {busy ? "Stopping…" : "Stop and archive"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

async function runWorkflowHandoff({
  runs,
  api,
  taskId,
  workflowController,
  type,
  fromSavedPlan,
  onHandoffFlight,
}: {
  runs: ChatRunsState
  api: Api
  taskId: string
  workflowController: WorkflowController | undefined
  type: "feature" | "bugfix"
  fromSavedPlan: boolean
  onHandoffFlight?: (active: boolean) => void
}) {
  const selected = runs.runs.find((run) => matchesSessionRun(run, taskId, workflowController))
  const canHandoff = Boolean(selected && workflowController && runs.adapter.handoffWorkflow)
  // Adopting the saved plan needs no agent window: without a bound one, the App records it
  // and the agent continues at the Plan on its next run.
  if (fromSavedPlan && !canHandoff) {
    await api.promoteChat(taskId, type, true)
    return
  }
  if (!selected || !workflowController || !runs.adapter.handoffWorkflow) {
    throw new Error(
      "Take control of the existing agent window before starting the Plan. No new session will be started.",
    )
  }
  onHandoffFlight?.(true)
  try {
    await runs.adapter.handoffWorkflow(
      selected,
      type,
      workflowController.proof,
      false,
      fromSavedPlan,
    )
    await runs.refresh()
  } finally {
    onHandoffFlight?.(false)
  }
}

export function ChatPromoteDialog({
  open,
  task,
  api,
  runs,
  workflowController,
  onHandoffFlight,
  onClose,
  onPromoted,
}: {
  open: boolean
  task: TaskDetail
  api: Api
  runs: ChatRunsState | null
  workflowController: WorkflowController | undefined
  onHandoffFlight?(active: boolean): void
  onClose(): void
  onPromoted(): void
}) {
  if (!open) return null
  const onStart =
    runs && !task.outside
      ? (type: "feature" | "bugfix", fromSavedPlan: boolean) =>
          runWorkflowHandoff({
            runs,
            api,
            taskId: task.id,
            workflowController,
            type,
            fromSavedPlan,
            onHandoffFlight,
          })
      : undefined
  return (
    <StartWorkflow
      task={task.id}
      api={api}
      detail={task}
      onStart={onStart}
      onClose={onClose}
      onPromoted={onPromoted}
    />
  )
}
