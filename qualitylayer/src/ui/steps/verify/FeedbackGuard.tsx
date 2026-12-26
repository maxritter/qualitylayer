import { useState } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { draftsOf } from "../../review-workspace/line-drafts.ts"
import { stageView } from "../stage-view.ts"
import { pageComments } from "../stop/page-comments.ts"
import { FeedbackDialog } from "./FeedbackDialog.tsx"
import { discardPins, pendingPins, sendPins } from "./review-drafts.ts"

/** The comments on the result's page and on lines of the code that wait for the final decision. */
export function waitingComments(task: TaskDetail) {
  const file = stageView(task, "verify")?.stop?.page?.file
  return { lines: draftsOf(task), page: file === undefined ? [] : pageComments(task, file), file }
}

type Waiting = ReturnType<typeof waitingComments>
type RequestChanges = () => Promise<boolean | undefined>

/** Take the waiting comments off the code's lines and the result's page. */
async function removeComments(task: TaskDetail, api: Api | undefined, waiting: Waiting) {
  if (waiting.lines.length) {
    if (!api?.putComments) throw new Error("Open the review to remove the pending comments.")
    await api.putComments(task.id, "final", [])
  }
  const { file, page } = waiting
  if (file === undefined) return
  for (const { id } of page) await api?.artifactResolve({ scope: "task", id: task.id }, file, id)
}

/** Send the pins on the screens, then the change back with its waiting comments. */
async function sendWaiting(
  taskId: string,
  comments: number,
  requestChanges: RequestChanges | undefined,
) {
  if (pendingPins(taskId).count) await sendPins(taskId)
  if (comments === 0) return
  if (!requestChanges) throw new Error("Open the review to send the pending comments.")
  if ((await requestChanges()) === false) throw new Error("Could not send review comments.")
}

export function useFeedbackGuard(
  task: TaskDetail,
  api: Api | undefined,
  reload?: () => void,
  requestChanges?: RequestChanges,
) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const waiting = waitingComments(task)
  const comments = [...waiting.lines, ...waiting.page]
  const pins = pendingPins(task.id)
  const confirm = () => {
    if (!pendingPins(task.id).count && !comments.length) return true
    setError("")
    setOpen(true)
    return false
  }
  const act = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      if (pendingPins(task.id).sending) throw new Error("Wait for the feedback to finish sending.")
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resolve feedback.")
    } finally {
      setBusy(false)
    }
  }
  const discard = (approve: () => Promise<void>) =>
    act(async () => {
      await removeComments(task, api, waiting)
      discardPins(task.id)
      setOpen(false)
      await approve()
    })
  const send = () =>
    act(async () => {
      await sendWaiting(task.id, comments.length, requestChanges)
      setOpen(false)
      reload?.()
    })
  const dialog = (approve: () => Promise<void>) => (
    <FeedbackDialog
      open={open}
      setOpen={setOpen}
      busy={busy}
      error={error}
      pins={pins.count}
      comments={comments.length}
      onDiscard={() => void discard(approve)}
      onSend={() => void send()}
    />
  )
  return { confirm, dialog, open }
}
