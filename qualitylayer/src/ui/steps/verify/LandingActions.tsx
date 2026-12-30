// The header after the approval, where Approve stood: the one button that does the next thing, and a line
// only for what that button does not say. What was made after the approval asks for nothing here: the
// Create pull request dialog names it before anything goes out, and the ⋯ menu shows and approves it at
// any time. Approving it approves that head and nothing else. Mark as merged is in the ⋯ menu too.

import { ExternalLinkIcon, GitPullRequestIcon, HistoryIcon, PlusIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import { pendingHead } from "../../../core/ship/landing-pending.ts"
import { forgeNameOf } from "../../../core/ship/pr-address.ts"
import { currentRequest } from "../../../core/ship/pr-merge-order.ts"
import type { TaskDetail } from "../../api.ts"
import { startFollowUp } from "../../follow-up.ts"
import type { TaskSurfaceProps } from "../../interaction/props.ts"
import { useWatchOnly, WatchOnlyHint } from "../../kit/WatchOnly.tsx"
import { MenuEntry } from "../../shell/bar-menu.tsx"
import { BarMenu } from "../../shell/bar-slots.tsx"
import { approvalMessage } from "../../shell/landing-state.ts"
import { approvedWord } from "../../shell/landing-words.ts"
import { finalApproved, landingHeader, landingOf, prOpen, sinceWords } from "../../shell/lines.ts"
import {
  CreatePrSheet,
  canCreatePullRequest,
  factoryApproved,
  requestMove,
} from "./CreatePrSheet.tsx"
import { LandingDiffDialog } from "./LandingDiffDialog.tsx"

/** Whether the header has something to say about this task after its approval. */
export const landingActionsShow = (task: TaskDetail): boolean => landingHeader(task) !== null

type SlotProps = { surface: TaskSurfaceProps }

function CreatePullRequest({ words, onClick }: { words: string; onClick: () => void }) {
  const watchOnly = useWatchOnly()
  return (
    <WatchOnlyHint on={watchOnly}>
      <Button disabled={watchOnly} data-testid="open-create-pr-sheet" onClick={onClick}>
        <GitPullRequestIcon size={14} aria-hidden="true" />
        {words}
      </Button>
    </WatchOnlyHint>
  )
}

/** What was made since the approval, in the ⋯ menu: read it, then approve exactly that head. */
function SinceApproval({ surface }: SlotProps) {
  const { task, api, reload } = surface
  const [viewing, setViewing] = useState(false)
  const watchOnly = useWatchOnly()
  const words = sinceWords(task)
  const head = pendingHead(landingOf(task))
  if (words === null || head === null) return null
  const approve = async (shown: string) => {
    if (!task.landing?.scope) throw new Error("Open the task again before approving this change.")
    await api.approveChange(task.id, shown, task.landing.scope)
    reload()
  }
  return (
    <>
      <BarMenu id="since-approval" part="moment">
        <MenuEntry
          icon={<HistoryIcon aria-hidden="true" />}
          note={words}
          data-testid="since-approval"
          onClick={() => setViewing(true)}
        >
          Changes since your approval
        </MenuEntry>
      </BarMenu>
      <LandingDiffDialog
        taskId={task.id}
        api={api}
        commits={task.landing?.since ?? []}
        open={viewing}
        onOpenChange={setViewing}
        onApprove={watchOnly ? undefined : approve}
      />
    </>
  )
}

/** The one button that goes with the line; none where nothing is left to do here. */
function Move({ surface, create }: SlotProps & { create: () => void }): ReactNode {
  const { task } = surface
  if (createsRequest(task)) return <CreatePullRequest words={requestMove(task)} onClick={create} />
  const request = currentRequest(task.pullRequest)
  if (prOpen(task) && request?.url)
    return (
      <Button
        variant="outline"
        render={<a href={request.url} target="_blank" rel="noreferrer" />}
        nativeButton={false}
        data-testid="open-pull-request"
      >
        <ExternalLinkIcon size={14} aria-hidden="true" />
        Open on {forgeNameOf(request.url)}
      </Button>
    )
  if (task.pullRequest?.state === "merged" || task.landing?.state === "landed")
    return (
      <Button variant="outline" data-testid="start-follow-up" onClick={() => startFollowUp(task)}>
        <PlusIcon size={14} aria-hidden="true" />
        Start a follow-up
      </Button>
    )
  return null
}

const createsRequest = (task: TaskDetail): boolean =>
  Boolean(finalApproved(task) || factoryApproved(task)) && canCreatePullRequest(task)

export function LandingActions({ surface }: SlotProps) {
  const [creating, setCreating] = useState(false)
  const header = landingHeader(surface.task)
  if (header === null) return null
  const { line, hint, href } = header
  const titles = [line, hint, approvalMessage(surface.task, true)].filter(Boolean)
  // The open request's address stands on its button.
  const link = prOpen(surface.task) ? undefined : href
  // Beside Create pull request the change needs no second sentence.
  const said = createsRequest(surface.task) ? approvedWord(surface.task) : line
  return (
    <fieldset
      className="ir-plan-approval review-header-actions ld-header"
      aria-label="After your approval"
      data-testid="landing-actions"
    >
      <span className="ld-line" role="status" title={titles.join("\n")} data-testid="landing-line">
        {link === undefined ? (
          said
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
      <SinceApproval surface={surface} />
    </fieldset>
  )
}
