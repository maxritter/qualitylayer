// The header after the approval, where Approve stood: one line that says what the change still lacks
// or where it went, and the one button that goes with it. Approve change approves the commits made
// since and nothing else; it never reopens the workflow. Mark as merged waits in the More menu.

import {
  CheckIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GitPullRequestIcon,
  PlusIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import { pendingHead } from "../../../core/ship/landing-pending.ts"
import type { TaskDetail } from "../../api.ts"
import { startFollowUp } from "../../follow-up.ts"
import type { TaskSurfaceProps } from "../../interaction/props.ts"
import { useWatchOnly, WatchOnlyHint } from "../../kit/WatchOnly.tsx"
import { approvalMessage } from "../../shell/landing-state.ts"
import { finalApproved, landingHeader, landingOf, landingWaits, prOpen } from "../../shell/lines.ts"
import { CreatePrSheet, canCreatePullRequest, factoryApproved } from "./CreatePrSheet.tsx"
import { LandingDiffDialog } from "./LandingDiffDialog.tsx"
import { forgeNameOf } from "./PullRequestList.tsx"

/** Whether the header has something to say about this task after its approval. */
export const landingActionsShow = (task: TaskDetail): boolean => landingHeader(task) !== null

type SlotProps = { surface: TaskSurfaceProps }

function CreatePullRequest({ onClick }: { onClick: () => void }) {
  const watchOnly = useWatchOnly()
  return (
    <WatchOnlyHint on={watchOnly}>
      <Button disabled={watchOnly} data-testid="open-create-pr-sheet" onClick={onClick}>
        <GitPullRequestIcon size={14} aria-hidden="true" />
        Create pull request
      </Button>
    </WatchOnlyHint>
  )
}

/** What was made since the approval: read it, then approve exactly that head. */
function ApproveChange({ surface, head }: SlotProps & { head: string }) {
  const { task, api, reload } = surface
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState(false)
  const watchOnly = useWatchOnly()
  const approve = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      if (!task.landing?.scope) throw new Error("Refresh Review before approving this change.")
      await api.approveChange(task.id, head, task.landing.scope)
      reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be approved.")
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      {error === null ? null : (
        <span role="alert" className="review-approval-error">
          {error}
        </span>
      )}
      <Button variant="outline" data-testid="view-the-change" onClick={() => setViewing(true)}>
        <FileTextIcon size={14} aria-hidden="true" />
        View the change
      </Button>
      <WatchOnlyHint on={watchOnly}>
        <Button
          disabled={saving || watchOnly}
          data-testid="approve-change"
          onClick={() => void approve()}
        >
          <CheckIcon size={14} aria-hidden="true" />
          {saving ? "Saving…" : "Approve change"}
        </Button>
      </WatchOnlyHint>
      <LandingDiffDialog
        taskId={task.id}
        api={api}
        commits={task.landing?.since ?? []}
        open={viewing}
        onOpenChange={setViewing}
      />
    </>
  )
}

/** The one button that goes with the line; none where nothing is left to do here. */
function Move({ surface, create }: SlotProps & { create: () => void }): ReactNode {
  const { task } = surface
  const head = pendingHead(landingOf(task))
  if (landingWaits(task) && head !== null) return <ApproveChange surface={surface} head={head} />
  if (prOpen(task) && task.pullRequest?.url)
    return (
      <Button
        variant="outline"
        render={<a href={task.pullRequest.url} target="_blank" rel="noreferrer" />}
        nativeButton={false}
        data-testid="open-pull-request"
      >
        <ExternalLinkIcon size={14} aria-hidden="true" />
        Open on {forgeNameOf(task.pullRequest.url)}
      </Button>
    )
  if (task.pullRequest?.state === "merged" || task.landing?.state === "landed")
    return (
      <Button variant="outline" data-testid="start-follow-up" onClick={() => startFollowUp(task)}>
        <PlusIcon size={14} aria-hidden="true" />
        Start a follow-up
      </Button>
    )
  return (finalApproved(task) || factoryApproved(task)) && canCreatePullRequest(task) ? (
    <CreatePullRequest onClick={create} />
  ) : null
}

export function LandingActions({ surface }: SlotProps) {
  const [creating, setCreating] = useState(false)
  const header = landingHeader(surface.task)
  if (header === null) return null
  const { line, hint, href } = header
  const titles = [hint ?? line, approvalMessage(surface.task, true)].filter(Boolean)
  // The open request's address stands on its button.
  const link = prOpen(surface.task) ? undefined : href
  return (
    <fieldset
      className="ir-plan-approval review-header-actions ld-header"
      aria-label="After your approval"
      data-testid="landing-actions"
    >
      <span className="ld-line" role="status" title={titles.join("\n")} data-testid="landing-line">
        {link === undefined ? (
          line
        ) : (
          <a href={link} target="_blank" rel="noreferrer">
            {line}
          </a>
        )}
      </span>
      <Move surface={surface} create={() => setCreating(true)} />
      {/* Beside the button: a change made meanwhile takes that away, and the open sheet is what asks about it. */}
      <CreatePrSheet
        open={creating}
        onOpenChange={setCreating}
        task={surface.task}
        api={surface.api}
        reload={surface.reload}
      />
    </fieldset>
  )
}
