import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { Api, TaskDetail } from "../../api.ts"
import { draftsOf } from "../../review-workspace/line-drafts.ts"
import { stageView } from "../stage-view.ts"
import { pageComments } from "../stop/page-comments.ts"
import { discardPins, pendingPins, sendPins } from "./review-drafts.ts"

/** The comments on the result's page and on lines of the code that wait for the final decision. */
export function waitingComments(task: TaskDetail) {
  const file = stageView(task, "verify")?.stop?.page?.file
  return { lines: draftsOf(task), page: file === undefined ? [] : pageComments(task, file), file }
}

export function useFeedbackGuard(
  task: TaskDetail,
  api: Api | undefined,
  reload?: () => void,
  requestChanges?: () => Promise<boolean | undefined>,
) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const waiting = waitingComments(task)
  const comments = [...waiting.lines, ...waiting.page]
  const pins = pendingPins(task.id)
  const count = pins.count + comments.length
  const confirm = () => {
    if (!pendingPins(task.id).count && !comments.length) return true
    setError("")
    setOpen(true)
    return false
  }
  const act = async (approve?: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const current = pendingPins(task.id)
      if (current.sending) throw new Error("Wait for the feedback to finish sending.")
      if (approve) {
        if (waiting.lines.length) {
          if (!api?.putComments) throw new Error("Open the review to remove the pending comments.")
          await api.putComments(task.id, "final", [])
        }
        if (waiting.file !== undefined)
          for (const { id } of waiting.page)
            await api?.artifactResolve({ scope: "task", id: task.id }, waiting.file, id)
        discardPins(task.id)
        setOpen(false)
        await approve()
      } else {
        if (current.count) await sendPins(task.id)
        if (comments.length) {
          if (!requestChanges) throw new Error("Open the review to send the pending comments.")
          if ((await requestChanges()) === false) throw new Error("Could not send review comments.")
        }
        setOpen(false)
        reload?.()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resolve feedback.")
    } finally {
      setBusy(false)
    }
  }
  const dialog = (approve: () => Promise<void>) => (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next)
      }}
    >
      <DialogContent>
        <DialogTitle>Unsent review feedback</DialogTitle>
        <DialogDescription>
          {count} unsent {count === 1 ? "note" : "notes"} · {pins.count} visual{" "}
          {pins.count === 1 ? "pin" : "pins"} and {comments.length} review{" "}
          {comments.length === 1 ? "comment" : "comments"}. Approval will discard this feedback.
        </DialogDescription>
        {error ? <p role="alert">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            Back
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void act(approve)}>
            Discard notes and approve
          </Button>
          <Button disabled={busy} onClick={() => void act()}>
            Send feedback instead
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
  return { confirm, dialog, open }
}
