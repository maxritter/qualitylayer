// The question before a Plan is approved while its second opinion is still being worked on, or while its
// text does not say yet what the person changed on its page.

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

function wordsOf({
  editing,
  working,
  reviewState,
}: {
  editing: boolean
  working: boolean
  reviewState: string | undefined
}): { title: string; question: string } {
  if (editing)
    return {
      title: "Taking in your edit",
      question: "Wait until the Plan’s text says the same as the page, or approve now?",
    }
  if (reviewState === "running")
    return {
      title: "Second opinion is still running",
      question:
        "The second opinion is still running and its findings will be incorporated automatically. Wait for it to finish, or approve the Plan as it stands?",
    }
  return {
    title: working ? "Incorporating findings" : "Waiting for the planner",
    question: "Wait for the planner to address the findings, or approve the Plan as it stands?",
  }
}

export function ApproveAnywayDialog({
  open,
  saving,
  onClose,
  onApproveAnyway,
  ...held
}: {
  open: boolean
  editing: boolean
  working: boolean
  reviewState: string | undefined
  saving: boolean
  onClose: () => void
  onApproveAnyway: () => void
}) {
  const { title, question } = wordsOf(held)
  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent data-testid="approve-anyway-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{question}</DialogDescription>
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
