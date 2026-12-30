// Create pull request (App Model: create-pr-sheet; Workflow model: verify, after the approval). One click
// commits the approved files, pushes their branch and opens the request, and nothing happens before it.
// The text a reviewer reads takes the room; beside it one column says where it goes and what goes out.
// Where the App cannot open the request itself, the foot counts the two steps that are left to do. Git
// and gh run on the server; each step answers for itself (create-pr/use-publish.ts).

import { ExternalLinkIcon, GitPullRequestIcon, LoaderCircleIcon, RotateCcwIcon } from "lucide-react"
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
  requestMove,
} from "../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { ReviewProviderIcon } from "../../turn/ReviewProviderIcon.tsx"
import { SheetForm } from "./create-pr/SheetForm.tsx"
import { usePublish } from "./create-pr/use-publish.ts"
import "./create-pr/create-pr.css"

export {
  canCreatePullRequest,
  defaultTargetBranch,
  factoryApproved,
  publicDescription,
  requestMove,
}

export type CreatePrSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: TaskDetail
  api?: Api
  reload?: () => void
}

/** The repository it goes to, said once, and the way to its page. */
function Repository({
  destination,
  name,
}: {
  destination?: PublishFacts["destination"]
  name: string
}) {
  if (!destination?.host) return name
  const { provider, host, project, web } = destination
  const words = (
    <>
      <ReviewProviderIcon provider={provider} size={13} />
      <span className="truncate">{project ? `${host}/${project}` : host}</span>
    </>
  )
  if (web === null) return <span className="cpr-repo">{words}</span>
  return (
    <a
      className="cpr-repo"
      href={web}
      target="_blank"
      rel="noopener noreferrer"
      title="Open the repository"
    >
      {words}
      <ExternalLinkIcon size={12} aria-hidden="true" />
    </a>
  )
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
      <DialogContent data-testid="create-pr-sheet" className="cpr-sheet flex flex-col gap-0 p-0">
        <DialogHeader className="cpr-head">
          <DialogTitle className="flex items-center gap-2">
            <GitPullRequestIcon size={17} aria-hidden="true" />
            {requestMove(task)}
          </DialogTitle>
          <DialogDescription render={<div />} data-testid="cpr-forge" className="min-w-0">
            <Repository destination={facts?.destination} name={task.projectName} />
          </DialogDescription>
        </DialogHeader>
        {facts === null ? (
          <div className="cpr-wait" data-testid="cpr-loading">
            {unread === null ? (
              <p role="status">
                <LoaderCircleIcon size={14} className="animate-spin" aria-hidden="true" />
                Reading the change…
              </p>
            ) : (
              <>
                <p role="alert">{unread}</p>
                <Button variant="outline" size="sm" onClick={() => void work.read()}>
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
