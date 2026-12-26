import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { OutsideState } from "../../../core/integrations/approval-app.ts"
import { fixWords } from "../../../core/ship/pr-words.ts"
import type { TaskDetail } from "../../api.ts"

function pushWords(sending: boolean, number: number | undefined): string {
  if (sending) return "Pushing…"
  return number === undefined ? "Push branch and open GitHub" : "Push branch and update PR"
}

/** What the push for a review on GitHub sends, shown before it goes out. */
export function PushBranchDialog({
  task,
  state,
  blocked,
  open,
  setOpen,
  disabled,
  sending,
  onConfirm,
}: {
  task: TaskDetail
  state: OutsideState
  /** Why nothing can be pushed from here, or null. */
  blocked: string | null
  open: boolean
  setOpen: (open: boolean) => void
  disabled: boolean
  sending: boolean
  onConfirm: () => void
}) {
  const number = state.sent?.number
  const { send } = state
  const ready = Boolean(task.branch && send) && blocked === null
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!sending) setOpen(next)
      }}
    >
      <DialogContent>
        <DialogTitle>Request review on GitHub</DialogTitle>
        <DialogDescription>
          Pushes the current branch to GitHub
          {number === undefined ? " and opens the comparison page" : ` to update #${number}`}.
          Approval here stays separate.
        </DialogDescription>
        <div className="grid gap-2 break-all text-sm">
          <strong>{state.destination?.project || task.projectName}</strong>
          <code>{task.branch || "No branch selected"}</code>
          {send ? (
            <span
              className="break-normal text-muted-foreground"
              data-testid="request-review-sends"
              title={send.commits
                .map(({ sha, subject }) => `${sha.slice(0, 7)} ${subject}`)
                .join("\n")}
            >
              {fixWords(send)}
            </span>
          ) : null}
          {blocked !== null ? (
            <p role="alert" data-testid="request-review-blocked" className="break-normal">
              {blocked} Approve it here first; then <b>Create pull request…</b> commits and pushes
              it for you.
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2">
          <Button disabled={sending} variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={disabled || sending || !ready} onClick={onConfirm}>
            {pushWords(sending, number)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
