// Request a review where the code lives, from the ⋯ menu once there is a result: another path than the
// person's own approval, so it is no third button beside it. A request that is open stands among the
// facts, and says when the change moved on since.

import { ExternalLinkIcon, GitPullRequestIcon, UploadIcon } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import type { OutsideState } from "../../../core/integrations/approval-app.ts"
import type { TaskDetail } from "../../api.ts"
import { MenuEntry } from "../../shell/bar-menu.tsx"
import { BarFact, BarMenu } from "../../shell/bar-slots.tsx"
import { PortableReviewDraft } from "../../turn/PortableReviewDraft.tsx"
import { outsideApi, pushOutsideApproval } from "../../turn/RequestReviewParts.tsx"
import { ReviewProviderIcon } from "../../turn/ReviewProviderIcon.tsx"
import { defaultTargetBranch, publicDescription } from "./CreatePrSheet.tsx"
import { PushBranchDialog } from "./PushBranchDialog.tsx"
import "../../turn/request-review.css"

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

/** A request that is open on GitHub: the way there, and what the change got since. */
function OpenRequest({
  number,
  url,
  stale,
  disabled,
  onUpdate,
}: {
  number: number
  url: string | undefined
  stale: boolean
  disabled: boolean
  onUpdate: () => void
}) {
  const open = () => window.open(url, "_blank", "noopener")
  return (
    <>
      <BarFact
        id="review-request"
        rank={45}
        icon={GitPullRequestIcon}
        strong={`#${number}`}
        words={stale ? "needs the update" : "asked for review"}
        tone={stale ? "warn" : undefined}
        title={stale ? "The change moved on since it was pushed" : url}
        onOpen={stale && !disabled ? onUpdate : open}
      />
      <BarMenu id="request-review" part="moment">
        <MenuEntry
          icon={<ExternalLinkIcon aria-hidden="true" />}
          data-testid="request-review-open"
          onClick={open}
        >
          {`#${number} on GitHub`}
        </MenuEntry>
        {stale ? (
          <MenuEntry
            icon={<UploadIcon aria-hidden="true" />}
            disabled={disabled}
            data-testid="pull-request-update"
            onClick={onUpdate}
          >
            Push the update
          </MenuEntry>
        ) : null}
      </BarMenu>
    </>
  )
}

/** A repository somewhere else, or without a way to push: the words to paste there. */
function Portable({
  task,
  destination,
  disabled,
  asked,
  setAsked,
}: {
  task: TaskDetail
  destination: NonNullable<OutsideState["destination"]>
  disabled: boolean
  asked: boolean
  setAsked: (asked: boolean) => void
}) {
  return (
    <>
      <BarMenu id="request-review" part="moment">
        <MenuEntry
          icon={<ReviewProviderIcon provider={destination.provider} />}
          disabled={disabled}
          data-testid="pull-request"
          onClick={() => setAsked(true)}
        >
          Request review…
        </MenuEntry>
      </BarMenu>
      {asked ? (
        <PortableReviewDraft
          key={task.id}
          destination={destination}
          initialTitle={task.title}
          initialBody={publicDescription(task.prDescription ?? task.title)}
          onClose={() => setAsked(false)}
        />
      ) : null}
    </>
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

  if (!state || state.state === "approved") return null
  // A request that is open already is not offered a second time.
  if (task.pullRequest !== undefined && !state.sent) return null
  const { destination } = state
  if (destination && (portable || destination.host !== "github.com"))
    return (
      <Portable
        task={task}
        destination={destination}
        disabled={disabled || sending}
        asked={portable}
        setAsked={setPortable}
      />
    )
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
        onPrepareDraft: () => {
          setOpen(false)
          setPortable(true)
        },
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
        <OpenRequest
          number={number}
          url={state.sent?.url}
          stale={state.state === "stale"}
          disabled={disabled || sending}
          onUpdate={show}
        />
      ) : (
        <BarMenu id="request-review" part="moment">
          <MenuEntry
            icon={<ReviewProviderIcon provider="github" size={14} />}
            disabled={disabled || sending}
            data-testid="pull-request"
            onClick={show}
          >
            Request review on GitHub…
          </MenuEntry>
        </BarMenu>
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
