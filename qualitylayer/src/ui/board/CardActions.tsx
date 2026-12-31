import { Archive, ArrowLeft, ArrowRight, RotateCcw, Trash2, WifiOff } from "lucide-react"
import { useState } from "react"
import type { BoardCard } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { BoardButton } from "./BoardParts.tsx"
import { openTarget, taskTarget } from "./presentation.ts"

const confirms = {
  "archive-task": [
    "Archive this task?",
    "This stops any running agent. To restore the task later, choose Archived in the Board's filter.",
    "Archive task",
  ],
  "delete-task": [
    "Delete this task?",
    "This stops any running agent and permanently deletes the task documents and local records. The code and branch stay. The idea stays under Archived.",
    "Delete task",
  ],
  "delete-idea": [
    "Delete this idea?",
    "This permanently removes the card and its attached feedback. Linked documents stay in place.",
    "Delete idea",
  ],
}
export function CardActions({
  card,
  busy,
  submit,
  go,
  retry,
  machineName,
  machineOffline = false,
}: {
  card: BoardCard
  busy: boolean
  submit: (op: string) => Promise<void>
  go: (route: Route) => void
  retry?: () => void
  machineName?: string
  machineOffline?: boolean
}) {
  const [confirm, setConfirm] = useState<keyof typeof confirms>()
  const archived = card.state === "archived"
  const remoteLocked = Boolean(card.remote) && machineOffline
  if (confirm)
    return (
      <ConfirmAction
        action={confirm}
        busy={busy}
        cancel={() => setConfirm(undefined)}
        submit={submit}
      />
    )
  if (card.status === "Workflow unavailable")
    return (
      <footer>
        <BoardButton
          quiet
          icon={Archive}
          disabled={busy}
          onClick={() => void submit("archive-missing")}
        >
          Archive idea
        </BoardButton>
        <BoardButton
          primary
          className="bb-push"
          icon={ArrowLeft}
          disabled={busy}
          onClick={() => void submit("recover")}
        >
          Return to Ideas
        </BoardButton>
      </footer>
    )
  const task = card.task
  return (
    <>
      {remoteLocked && (
        <p className="bb-hint" role="status">
          <WifiOff size={15} />
          {machineName ?? card.remote?.machine} is offline. Connect it to open, archive, or delete
          this task.
        </p>
      )}
      <footer>
        {archived ? (
          <BoardButton
            quiet
            icon={RotateCcw}
            disabled={busy || remoteLocked}
            onClick={() => void submit(task ? "restore-task" : "restore")}
          >
            {task ? "Restore task" : "Restore idea"}
          </BoardButton>
        ) : (
          <BoardButton
            quiet
            icon={Archive}
            disabled={busy || remoteLocked}
            onClick={() => setConfirm("archive-task")}
          >
            Archive task
          </BoardButton>
        )}
        <BoardButton
          quiet
          className={task ? "bb-delete" : "bb-push bb-delete"}
          icon={Trash2}
          disabled={busy || remoteLocked}
          onClick={() => setConfirm(task ? "delete-task" : "delete-idea")}
        >
          {task ? "Delete task…" : "Delete idea…"}
        </BoardButton>
        {retry && (
          <BoardButton className="bb-push" icon={RotateCcw} disabled={busy} onClick={retry}>
            Retry start
          </BoardButton>
        )}
        {task && (
          <WorkflowAction
            card={card}
            task={task}
            busy={busy}
            go={go}
            pushed={!retry}
            machineName={machineName}
            machineOffline={remoteLocked}
          />
        )}
      </footer>
    </>
  )
}

function ConfirmAction({
  action,
  busy,
  cancel,
  submit,
}: {
  action: keyof typeof confirms
  busy: boolean
  cancel: () => void
  submit: (op: string) => Promise<void>
}) {
  const [title, message, label] = confirms[action]
  const remove = action !== "archive-task"
  return (
    <>
      <div className="bb-confirm" role="alert">
        <strong>{title}</strong>
        <p>{message}</p>
      </div>
      <footer>
        <BoardButton quiet disabled={busy} onClick={cancel}>
          Cancel
        </BoardButton>
        <BoardButton
          className={remove ? "bb-push bb-delete-confirm" : "bb-push"}
          icon={remove ? Trash2 : Archive}
          primary={!remove}
          disabled={busy}
          onClick={() => void submit(action)}
        >
          {label}
        </BoardButton>
      </footer>
    </>
  )
}

function WorkflowAction({
  card,
  task,
  busy,
  go,
  pushed = true,
  machineName,
  machineOffline = false,
}: {
  card: BoardCard
  task: string
  busy: boolean
  go: (route: Route) => void
  pushed?: boolean
  machineName?: string
  machineOffline?: boolean
}) {
  const move = card.state === "needs-you" ? card.status : undefined
  const remote = card.remote
  const label = remote
    ? move
      ? `${move} on ${machineName ?? remote.machine}`
      : `Open on ${machineName ?? remote.machine}`
    : (move ??
      (card.state === "shipped"
        ? "View shipped task"
        : card.state === "archived"
          ? "View archived task"
          : "Open workflow task"))
  return (
    <BoardButton
      primary
      className={pushed ? "bb-push" : ""}
      disabled={busy || machineOffline}
      onClick={() => {
        const target = taskTarget({ ...card, task })
        if (target) openTarget(target, go)
      }}
    >
      {label}
      <ArrowRight size={15} aria-hidden="true" />
    </BoardButton>
  )
}
