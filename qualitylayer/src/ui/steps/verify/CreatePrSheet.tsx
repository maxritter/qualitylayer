// Create pull request (App Model: create-pr-sheet; Workflow model: verify, after the approval). One click
// commits the approved files, pushes their branch and opens the request, and nothing happens before it:
// the sheet shows the files, the message, the branch and the text first. Where the App cannot open the
// request (no remote, another host, no signed-in gh) it says why, still commits and pushes, and hands
// over the draft. Git and gh run on the server; each step answers for itself (create-pr/use-publish.ts).

import {
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GitPullRequestIcon,
  RotateCcwIcon,
} from "lucide-react"
import { type ReactElement, type ReactNode, useId, useState } from "react"
import { toast } from "sonner"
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
  configuredReviewersOf,
  defaultTargetBranch,
  draftFirst,
  factoryApproved,
  publicDescription,
  stepsOf,
  wordCount,
} from "../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../core/ship/publish-facts.ts"
import { titleInFull } from "../../../core/task/store-title.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { writeClipboardText } from "../../clipboard.ts"
import { ReviewProviderIcon } from "../../turn/ReviewProviderIcon.tsx"
import { Description, WritingRules } from "./create-pr/Description.tsx"
import { CommitBlock, Progress, SinceApproval } from "./create-pr/PublishWork.tsx"
import { bare, Route, type RouteChoice } from "./create-pr/Route.tsx"
import { clickWords, type Outcome, usePublish } from "./create-pr/use-publish.ts"
import "../factory/factory-stages.css"

export { canCreatePullRequest, defaultTargetBranch, factoryApproved, publicDescription }

export type CreatePrSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: TaskDetail
  api?: Api
  reload?: () => void
}

const HOSTS = {
  github: "GitHub",
  gitlab: "GitLab",
  bitbucket: "Bitbucket",
  other: "the repository",
}

const isWeb = (url: string) => /^https?:\/\//i.test(url)

/** What the click did, said once the sheet is gone. */
function announce({ done, url, number }: Outcome) {
  toast.success(number === null ? "Pull request created" : `Pull request #${number} created`, {
    description: done
      .filter(({ step }) => step !== "create")
      .map(({ words }) => words)
      .join(" · "),
    ...(url !== null && isWeb(url)
      ? {
          action: {
            label: "View pull request",
            onClick: () => window.open(url, "_blank", "noopener,noreferrer"),
          },
        }
      : {}),
  })
  const note = done.map(({ note }) => note).find(Boolean)
  if (note) toast.warning(note)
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

function useFields(task: TaskDetail, facts: PublishFacts) {
  const first = draftFirst(task)
  const [route, setRoute] = useState<RouteChoice>(() => ({
    branch: facts.branch,
    target: defaultTargetBranch(task),
    draft: first.draft,
  }))
  const [title, setTitle] = useState(titleInFull(task.title, task.request ?? ""))
  const [body, setBody] = useState(() => publicDescription(task.prDescription ?? ""))
  const [message, setMessage] = useState(facts.message)
  return {
    route,
    setRoute,
    title,
    setTitle,
    body,
    setBody,
    message,
    setMessage,
    locked: first.locked,
  }
}

function SheetForm({
  task,
  api,
  facts,
  work,
  close,
  reload,
}: {
  task: TaskDetail
  api: Api | undefined
  facts: PublishFacts
  work: ReturnType<typeof usePublish>
  close: () => void
  reload?: () => void
}) {
  const titleId = useId()
  const fields = useFields(task, facts)
  const { route, title, body } = fields
  const reviewers = configuredReviewersOf(task)
  const { running } = work
  const busy = running !== null
  const create = facts.how === "create"
  const steps = stepsOf(facts)
  const branch = facts.newBranch ? bare(route.branch) : facts.branch
  const clean = publicDescription(body)
  const privateText = clean !== body.trim()
  const maxWords = task.prPolicy?.maxWords
  const written =
    title.trim() !== "" &&
    clean !== "" &&
    !privateText &&
    (!maxWords || wordCount(clean) <= maxWords)
  const target = bare(route.target)
  const canGo =
    !busy &&
    facts.blocked === undefined &&
    branch !== "" &&
    (facts.files.length === 0 || fields.message.trim() !== "") &&
    (!create || (written && target !== "" && target !== branch))
  const targets = [
    ...new Set(
      [defaultTargetBranch(task), facts.base, task.pullRequest?.base].filter(
        (name): name is string => Boolean(name),
      ),
    ),
  ]
  const again = () => {
    work.forget()
    void work.read()
  }
  const go = async () => {
    if (!canGo) return
    const outcome = await work.run({
      message: fields.message,
      branch,
      title: title.trim(),
      body: clean,
      draft: route.draft,
      base: target,
      reviewers,
    })
    if (!outcome?.created) return
    announce(outcome)
    close()
    reload?.()
  }
  return (
    <>
      <div className="cpr-body min-h-0 text-[13px]">
        {facts.why ? (
          <p className="cpr-why" data-testid="cpr-why">
            {facts.why}
          </p>
        ) : null}
        {facts.blocked ? (
          <BlockedChange blocked={facts.blocked} close={close} reload={reload} again={again}>
            {facts.blocked.since && api ? (
              <SinceApproval
                since={facts.blocked.since}
                task={task}
                api={api}
                again={again}
                approved={() => {
                  again()
                  reload?.()
                }}
              />
            ) : null}
          </BlockedChange>
        ) : null}
        <Route
          facts={facts}
          choice={route}
          targets={targets}
          locked={fields.locked}
          disabled={busy}
          onChange={(next) => fields.setRoute((was) => ({ ...was, ...next }))}
        />
        <CommitBlock
          facts={facts}
          message={fields.message}
          onMessage={fields.setMessage}
          disabled={busy}
        />
        <div className="cpr-row">
          <label htmlFor={titleId}>Title</label>
          <input
            id={titleId}
            className="cpr-input"
            value={title}
            disabled={busy}
            onChange={(event) => fields.setTitle(event.target.value)}
          />
        </div>
        <Description body={body} clean={clean} onBody={fields.setBody} disabled={busy} />
        {privateText ? (
          <p role="alert" className="cpr-alert">
            The text holds QualityLayer's private Ship section.{" "}
            <Button variant="outline" size="sm" onClick={() => fields.setBody(clean)}>
              Remove it
            </Button>
          </p>
        ) : null}
        {create && !clean ? <p role="status">Write a description first.</p> : null}
        <WritingRules task={task} title={title} body={body} />
        {create && reviewers.length > 0 ? (
          <p className="text-muted-foreground" data-testid="cpr-reviewers">
            Asks for a review: {reviewers.join(", ")}
          </p>
        ) : null}
      </div>
      {facts.blocked && work.done.length === 0 ? null : (
        <Progress steps={steps} done={work.done} running={running} failure={work.failure} />
      )}
      <SheetFoot
        facts={facts}
        busy={busy}
        canGo={canGo}
        again={work.failure !== null}
        handOver={!create || work.failure?.step === "create"}
        words={clickWords(steps, route.draft)}
        draft={`${title.trim()}\n\n${clean}`}
        close={close}
        go={() => void go()}
      />
    </>
  )
}

/** The approved files are not what they were: the way on is a look at the change, not this sheet. */
function BlockedChange({
  blocked,
  close,
  reload,
  again,
  children,
}: {
  blocked: NonNullable<PublishFacts["blocked"]>
  close: () => void
  reload?: () => void
  again: () => void
  children?: ReactNode
}) {
  return (
    <div role="alert" className="cpr-alert" data-testid="cpr-blocked">
      <span>{blocked.why} Nothing was committed or pushed.</span>
      {blocked.review ? (
        <Button
          variant="outline"
          size="sm"
          data-testid="cpr-back-to-review"
          onClick={() => {
            close()
            reload?.()
          }}
        >
          <FileTextIcon aria-hidden="true" />
          Back to review
        </Button>
      ) : blocked.since ? null : (
        <Button variant="outline" size="sm" data-testid="cpr-check-again" onClick={again}>
          <RotateCcwIcon aria-hidden="true" />
          Check again
        </Button>
      )}
      {children}
    </div>
  )
}

function SheetFoot({
  facts,
  busy,
  canGo,
  again,
  handOver,
  words,
  draft,
  close,
  go,
}: {
  facts: PublishFacts
  busy: boolean
  canGo: boolean
  again: boolean
  /** The App does not open the request, or could not: the draft can be taken along. */
  handOver: boolean
  /** What the click does; empty when only the draft is left to hand over. */
  words: string
  draft: string
  close: () => void
  go: () => void
}) {
  const copy = async () => {
    if (await writeClipboardText(draft)) toast.success("Copied the title and description")
    else toast.error("Not copied", { description: "Select the text and copy it yourself." })
  }
  const web = facts.how === "copy" ? facts.destination.web : null
  return (
    <footer className="cpr-foot">
      <Button variant="ghost" size="sm" disabled={busy} onClick={close}>
        {words === "" ? "Close" : "Cancel"}
      </Button>
      {handOver ? (
        <Button
          variant={words === "" ? "default" : "outline"}
          size="sm"
          data-testid="cpr-copy"
          onClick={() => void copy()}
        >
          <CopyIcon aria-hidden="true" />
          Copy draft
        </Button>
      ) : null}
      {web ? (
        <Button
          variant="outline"
          size="sm"
          data-testid="cpr-open-host"
          render={<a href={web} target="_blank" rel="noopener noreferrer" />}
        >
          Open {HOSTS[facts.destination.provider]}
          <ExternalLinkIcon aria-hidden="true" />
        </Button>
      ) : null}
      {words === "" ? null : (
        <Button size="sm" disabled={!canGo} data-testid="push-and-create-pr" onClick={go}>
          {again ? <RotateCcwIcon aria-hidden="true" /> : null}
          {busy ? "Working…" : words}
        </Button>
      )}
    </footer>
  )
}
