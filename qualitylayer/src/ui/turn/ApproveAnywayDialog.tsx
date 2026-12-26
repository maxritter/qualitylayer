// The question before a Plan is approved while its second opinion is still being worked on.

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export function ApproveAnywayDialog({
  working,
  open,
  reviewState,
  saving,
  onClose,
  onApproveAnyway,
}: {
  open: boolean
  working: boolean
  reviewState: string | undefined
  saving: boolean
  onClose: () => void
  onApproveAnyway: () => void
}) {
  const running = reviewState === "running"
  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent data-testid="approve-anyway-dialog">
        <DialogHeader>
          <DialogTitle>
            {running
              ? "Second opinion is still running"
              : working
                ? "Incorporating findings"
                : "Waiting for the planner"}
          </DialogTitle>
          <DialogDescription>
            {running
              ? "The second opinion is still running and its findings will be incorporated automatically. Wait for it to finish, or approve the Plan as it stands?"
              : "Wait for the planner to address the findings, or approve the Plan as it stands?"}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Wait for agent
          </Button>
          <Button
            variant="default"
            disabled={saving}
            data-testid="approve-anyway-confirm"
            onClick={onApproveAnyway}
          >
            {saving ? "Approving…" : "Approve anyway"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
