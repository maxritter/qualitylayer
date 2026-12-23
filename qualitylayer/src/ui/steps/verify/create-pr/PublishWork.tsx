// The parts of the Create pull request sheet that say what goes out: the files its click commits under
// one editable message, or the commits already there, and, once clicked, how each step went.

import {
  CheckIcon,
  CircleDashedIcon,
  FileDiffIcon,
  FileMinusIcon,
  FilePlusIcon,
  FileTextIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react"
import { type ReactElement, useState } from "react"
import { Button } from "@/components/ui/button"
import type { PublishStep } from "../../../../core/ship/publish.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../../api.ts"
import { Disclosure } from "../../../kit/Fold.tsx"
import { plural } from "../../../step-page/state-types.ts"
import { LandingDiffDialog } from "../LandingDiffDialog.tsx"
import type { Done, Failure } from "./use-publish.ts"

const FILE = {
  added: { icon: FilePlusIcon, word: "new" },
  changed: { icon: FileTextIcon, word: "changed" },
  deleted: { icon: FileMinusIcon, word: "deleted" },
} as const

function Files({ files }: { files: PublishFacts["files"] }) {
  return (
    <ul className="cpr-files" data-testid="cpr-files">
      {files.map(({ path, status }) => {
        const { icon: Icon, word } = FILE[status]
        return (
          <li key={path} data-status={status}>
            <Icon size={13} aria-hidden="true" />
            <code>{path}</code>
            <span>{word}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** Other changed files in the checkout: named, never in the commit. */
function Others({ paths }: { paths: string[] }) {
  if (paths.length === 0) return null
  return (
    <Disclosure
      className="cpr-others"
      data-testid="cpr-others"
      head={`${plural(paths.length, "other changed file stays", "other changed files stay")} as ${paths.length === 1 ? "it is" : "they are"}`}
    >
      <ul className="cpr-files">
        {paths.map((path) => (
          <li key={path}>
            <FileTextIcon size={13} aria-hidden="true" />
            <code>{path}</code>
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}

function Commits({ commits }: { commits: PublishFacts["commits"] }) {
  return (
    <ul className="cpr-files">
      {commits.map(({ sha, subject }) => (
        <li key={sha}>
          <code className="cpr-sha">{sha.slice(0, 7)}</code>
          <span className="cpr-subject">{subject}</span>
        </li>
      ))}
    </ul>
  )
}

/** Commits made after the approval that the click would send too: look at them, then approve them here. */
export function SinceApproval({
  since,
  task,
  api,
  again,
  approved,
}: {
  since: NonNullable<NonNullable<PublishFacts["blocked"]>["since"]>
  task: TaskDetail
  api: Api
  /** Look at the checkout again, after taking the commits off the branch. */
  again: () => void
  approved: () => void
}): ReactElement {
  const [viewing, setViewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const approve = async () => {
    setSaving(true)
    setError(null)
    try {
      await api.approveChange(task.id, since.head, since.scope)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be approved.")
    }
    setSaving(false)
    approved()
  }
  const count = since.commits.length
  const them = count === 1 ? "it" : "them"
  return (
    <div className="cpr-since" data-testid="cpr-since">
      {count > 0 ? (
        <>
          <Commits commits={since.commits} />
          <p>
            To leave {them} out, take {them} off this branch in Git, then check again.
          </p>
        </>
      ) : null}
      {error ? <p>{error}</p> : null}
      <div>
        <Button variant="outline" size="sm" onClick={() => setViewing(true)}>
          <FileTextIcon aria-hidden="true" />
          View the change
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={saving}
          data-testid="cpr-approve-since"
          onClick={() => void approve()}
        >
          <CheckIcon aria-hidden="true" />
          {saving ? "Saving…" : count === 0 ? "Approve it as it is now" : `Approve ${them} too`}
        </Button>
        <Button variant="ghost" size="sm" data-testid="cpr-check-again" onClick={again}>
          <RotateCcwIcon aria-hidden="true" />
          Check again
        </Button>
      </div>
      <LandingDiffDialog taskId={task.id} api={api} open={viewing} onOpenChange={setViewing} />
    </div>
  )
}

export function CommitBlock({
  facts,
  message,
  onMessage,
  disabled,
}: {
  facts: PublishFacts
  message: string
  onMessage: (text: string) => void
  disabled: boolean
}): ReactElement {
  if (facts.files.length === 0)
    return (
      <section className="cpr-block" aria-label="Commits" data-testid="cpr-commits">
        <h3>
          <GitCommitHorizontalIcon size={14} aria-hidden="true" />
          {plural(facts.commits.length, "commit", "commits")}
        </h3>
        <Commits commits={facts.commits} />
        <Others paths={facts.others} />
      </section>
    )
  return (
    <section className="cpr-block" aria-label="Files to commit" data-testid="cpr-commit">
      <h3>
        <FileDiffIcon size={14} aria-hidden="true" />
        {plural(facts.files.length, "file", "files")} to commit
      </h3>
      <Files files={facts.files} />
      {facts.commits.length > 0 ? (
        <Disclosure
          className="cpr-others"
          data-testid="cpr-below"
          head={`${plural(facts.commits.length, "commit goes", "commits go")} out with them`}
        >
          <Commits commits={facts.commits} />
        </Disclosure>
      ) : null}
      <Others paths={facts.others} />
      <label className="cpr-field">
        <span>Commit message</span>
        <textarea
          className="cpr-textarea cpr-message"
          data-testid="cpr-message"
          rows={Math.min(8, Math.max(2, message.split("\n").length))}
          value={message}
          disabled={disabled}
          onChange={(event) => onMessage(event.target.value)}
        />
      </label>
    </section>
  )
}

const STEP = {
  commit: {
    icon: GitCommitHorizontalIcon,
    todo: "Commit",
    doing: "Committing. Your hooks run now…",
  },
  push: { icon: UploadIcon, todo: "Push", doing: "Pushing…" },
  create: { icon: GitPullRequestIcon, todo: "Create", doing: "Creating the pull request…" },
} as const

type RowState = "done" | "doing" | "failed" | "todo"

function StepRow({
  step,
  state,
  words,
  note,
}: {
  step: PublishStep
  state: RowState
  words: string
  note?: string
}) {
  const Mark = {
    done: CheckIcon,
    doing: LoaderCircleIcon,
    failed: TriangleAlertIcon,
    todo: CircleDashedIcon,
  }[state]
  const Icon = STEP[step].icon
  return (
    <li data-state={state} data-step={step}>
      <Mark
        size={14}
        className={state === "doing" ? "animate-spin" : undefined}
        aria-hidden="true"
      />
      <Icon size={13} aria-hidden="true" />
      <span>
        {words}
        {note ? <small>{note}</small> : null}
      </span>
    </li>
  )
}

/** How the click went, step by step; nothing before the first one ran. */
export function Progress({
  steps,
  done,
  running,
  failure,
}: {
  steps: PublishStep[]
  done: Done[]
  running: PublishStep | null
  failure: Failure | null
}): ReactElement | null {
  if (done.length === 0 && running === null && failure === null) return null
  const finished = new Set(done.map(({ step }) => step))
  const rest = steps.filter((step) => !finished.has(step))
  return (
    <section className="cpr-progress" aria-label="Progress" data-testid="cpr-progress">
      <ol aria-live="polite">
        {done.map(({ step, words, note }) => (
          <StepRow key={step} step={step} state="done" words={words} {...(note ? { note } : {})} />
        ))}
        {rest.map((step) =>
          failure?.step === step ? (
            <StepRow key={step} step={step} state="failed" words={failure.why} />
          ) : running === step ? (
            <StepRow key={step} step={step} state="doing" words={STEP[step].doing} />
          ) : (
            <StepRow key={step} step={step} state="todo" words={STEP[step].todo} />
          ),
        )}
      </ol>
      {failure ? (
        <div role="alert" className="cpr-failed" data-testid="cpr-failed">
          {failure.output ? <pre>{failure.output}</pre> : null}
          {failure.state ? <p>{failure.state}</p> : null}
        </div>
      ) : null}
    </section>
  )
}
