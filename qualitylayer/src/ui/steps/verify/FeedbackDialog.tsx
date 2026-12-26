import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"

/** Approving with feedback that was never sent: discard it, or send it instead. */
export function FeedbackDialog({
  open,
  setOpen,
  busy,
  error,
  pins,
  comments,
  onDiscard,
  onSend,
}: {
  open: boolean
  setOpen: (open: boolean) => void
  busy: boolean
  error: string
  pins: number
  comments: number
  onDiscard: () => void
  onSend: () => void
}) {
  const count = pins + comments
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next)
      }}
    >
      <DialogContent>
        <DialogTitle>Unsent review feedback</DialogTitle>
        <DialogDescription>
          {count} unsent {count === 1 ? "note" : "notes"} · {pins} visual{" "}
          {pins === 1 ? "pin" : "pins"} and {comments} review{" "}
          {comments === 1 ? "comment" : "comments"}. Approval will discard this feedback.
        </DialogDescription>
        {error ? <p role="alert">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            Back
          </Button>
          <Button variant="outline" disabled={busy} onClick={onDiscard}>
            Discard notes and approve
          </Button>
          <Button disabled={busy} onClick={onSend}>
            Send feedback instead
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
