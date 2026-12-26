import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import type { OutsideState } from "../../../core/integrations/approval-app.ts"
import type { TaskDetail } from "../../api.ts"
import {
  GitHubPullRequestMenu,
  outsideApi,
  PortableDraftControl,
  pushOutsideApproval,
} from "../../turn/RequestReviewParts.tsx"
import { defaultTargetBranch, publicDescription } from "./CreatePrSheet.tsx"
import { PushBranchDialog } from "./PushBranchDialog.tsx"

/** What GitHub and the checkout say now, read again every half minute. */
function useOutsideState(taskId: string, reload: () => void) {
  const [state, setState] = useState<OutsideState>()
  const look = useCallback(
    (wanted: () => boolean = () => true) =>
      outsideApi.read(taskId).then(
        (next) => {
          if (!wanted()) return
          setState(next)
          if (next.state === "approved") reload()
        },
        () => {},
      ),
    [taskId, reload],
  )
  useEffect(() => {
    let active = true
    const wanted = () => active
    void look(wanted)
    const timer = setInterval(() => void look(wanted), 30000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [look])
  return { state, setState, look }
}

/** Why the branch cannot be pushed for a review, or null when it can. */
function blockedWhy(task: TaskDetail, state: OutsideState): string | null {
  const { branch } = task
  const same = branch === defaultTargetBranch(task)
  return (
    state.blocked ??
    (same ? `The change is on ${branch}, the branch a pull request goes into.` : null)
  )
}

export function RequestReview({
  task,
  disabled,
  reload,
}: {
  task: TaskDetail
  disabled: boolean
  reload: () => void
}) {
  const { state, setState, look } = useOutsideState(task.id, reload)
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [portable, setPortable] = useState(false)

  if (!state || state.state === "approved" || task.pullRequest?.state === "merged") return null
  if (state.destination && (portable || state.destination.host !== "github.com")) {
    return (
      <PortableDraftControl
        task={task.id}
        destination={state.destination}
        disabled={disabled}
        sending={sending}
        draft={
          portable
            ? { title: task.title, body: publicDescription(task.prDescription ?? task.title) }
            : null
        }
        onPrepare={() => setPortable(true)}
        onCloseDraft={() => {
          setOpen(false)
          setPortable(false)
        }}
      />
    )
  }
  const number = state.sent?.number
  const confirm = async () => {
    if (sending || disabled) return
    setSending(true)
    try {
      await pushOutsideApproval({
        task: task.id,
        state,
        withTab: number === undefined,
        onState: (next) => {
          setState(next)
          setOpen(false)
        },
        onPrepareDraft: () => setPortable(true),
      })
      // A push that was refused may have been for another commit or place than there is now.
      await look()
    } finally {
      setSending(false)
    }
  }
  const show = () => {
    setOpen(true)
    void look()
  }
  return (
    <>
      {number !== undefined ? (
        <GitHubPullRequestMenu
          state={state}
          number={number}
          url={state.sent?.url}
          disabled={disabled}
          sending={sending}
          onUpdate={show}
        />
      ) : (
        <Button
          variant="outline"
          disabled={disabled || sending}
          data-testid="pull-request"
          onClick={show}
        >
          Request review on GitHub…
        </Button>
      )}
      <PushBranchDialog
        task={task}
        state={state}
        blocked={blockedWhy(task, state)}
        open={open}
        setOpen={setOpen}
        disabled={disabled}
        sending={sending}
        onConfirm={() => void confirm()}
      />
    </>
  )
}
