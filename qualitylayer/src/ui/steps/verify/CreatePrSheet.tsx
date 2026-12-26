// Create pull request (App Model: create-pr-sheet; Workflow model: verify, after the approval). One click
// commits the approved files, pushes their branch and opens the request, and nothing happens before it:
// the sheet shows the files, the message, the branch and the text first. Where the App cannot open the
// request (no remote, another host, no signed-in gh) it says why, still commits and pushes, and hands
// over the draft. Git and gh run on the server; each step answers for itself (create-pr/use-publish.ts).

import { GitPullRequestIcon, RotateCcwIcon } from "lucide-react"
import type { ReactElement } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  canCreatePullRequest,
  defaultTargetBranch,
  factoryApproved,
  publicDescription,
} from "../../../core/ship/publish-choices.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { ReviewProviderIcon } from "../../turn/ReviewProviderIcon.tsx"
import { SheetForm } from "./create-pr/SheetForm.tsx"
import { usePublish } from "./create-pr/use-publish.ts"
import "../factory/factory-stages.css"

export { canCreatePullRequest, defaultTargetBranch, factoryApproved, publicDescription }

export type CreatePrSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: TaskDetail
  api?: Api
  reload?: () => void
}

export function CreatePrSheet({
  open,
  onOpenChange,
  task,
  api,
  reload,
}: CreatePrSheetProps): ReactElement {
  const work = usePublish(task, api, open)
  const { facts, unread, running } = work
  const close = () => {
    onOpenChange(false)
    if (work.done.length > 0) reload?.()
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (running === null && !next) close()
      }}
    >
      <DialogContent
        data-testid="create-pr-sheet"
        className="flex max-h-[92dvh] w-[860px] max-w-[95vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(860px,95vw)]"
      >
        <DialogHeader className="px-5 pt-4">
          <DialogTitle className="flex items-center gap-2">
            <GitPullRequestIcon size={17} aria-hidden="true" />
            Create pull request
          </DialogTitle>
          <DialogDescription className="flex items-center gap-1.5" data-testid="cpr-forge">
            {facts?.destination.host ? (
              <>
                <ReviewProviderIcon provider={facts.destination.provider} size={13} />
                {facts.destination.project || facts.destination.host}
              </>
            ) : (
              task.projectName
            )}
          </DialogDescription>
        </DialogHeader>
        {facts === null ? (
          <div className="cpr-body" data-testid="cpr-loading">
            {unread === null ? (
              <p role="status">Reading the change…</p>
            ) : (
              <>
                <p role="alert" className="cpr-alert">
                  {unread}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() => void work.read()}
                >
                  <RotateCcwIcon aria-hidden="true" />
                  Try again
                </Button>
              </>
            )}
          </div>
        ) : (
          <SheetForm
            task={task}
            api={api}
            facts={facts}
            work={work}
            close={close}
            reload={reload}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
