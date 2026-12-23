// The Review page of a shipped task whose change has not reached its base branch (landing), and
// of one that has (landed). It reads only Git: what the approved change still lacks (a commit, a push,
// the merge) with Mark as merged, the commits made after the approval, or the one line that says
// where it landed. It asks nothing in the chat (Max, 11 Nov 2026: merging is the person's, the
// header's Create pull request… commits, pushes and opens the request). With the
// pull request open, the pull request's own card holds the story and says when it merged: this one
// lists the commits after the approval, quiet, without Mark as merged.

import {
  FileDiffIcon,
  FileTextIcon,
  FlagIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  UploadIcon,
} from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { LandingCommit, LandingState } from "../../../core/ship/landing.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { landedWords, landingOf, landingWaits, prOpen } from "../../shell/lines.ts"
import { LandingDiffDialog } from "./LandingDiffDialog.tsx"

const short = (sha: string) => sha.slice(0, 7)

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

function MarkMerged({ task, api, reload }: { task: TaskDetail; api: Api; reload: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mark = async () => {
    setBusy(true)
    setError(null)
    try {
      if (!task.landing?.scope) throw new Error("Refresh Review before marking it as merged.")
      await api.markMerged(task.id, task.landing.scope)
      reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not mark it as merged.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        data-testid="landing-mark-merged"
        onClick={() => void mark()}
      >
        <FlagIcon size={14} aria-hidden="true" />
        Mark as merged
      </Button>
      {error !== null ? (
        <span className="pr-bad" role="alert">
          {error}
        </span>
      ) : null}
    </>
  )
}

function Since({ commits, quiet }: { commits: LandingCommit[]; quiet: boolean }) {
  return (
    <ul className="pr-list ld-since" data-testid="landing-since">
      {commits.map((commit) => (
        <li className="pr-row" key={commit.sha} data-kind="commit">
          <GitCommitHorizontalIcon size={12} aria-hidden="true" />
          <span className="pr-what">
            <code>{short(commit.sha)}</code> {commit.subject}
          </span>
          <span className="pr-side ld-files">
            {commit.files === 1 ? "1 file" : `${commit.files} files`}{" "}
            <span className="ld-add">+{commit.added}</span>{" "}
            <span className="ld-del">−{commit.removed}</span>
          </span>
        </li>
      ))}
      {quiet ? (
        <li className="pr-foot ld-quiet">On the pull request · your merge accepts them.</li>
      ) : null}
    </ul>
  )
}

function Changes({
  task,
  landing,
  api,
  reload,
  marking,
}: {
  task: TaskDetail
  landing: LandingState
  api: Api
  reload: () => void
  /** Mark as merged, only while no pull request is open: a squash merge never shows in Git. */
  marking: boolean
}) {
  const waits = landingWaits(task)
  const [viewing, setViewing] = useState(false)
  const files = landing.uncommitted?.changed ?? []
  const n = landing.since.length + files.length
  const rewritten = landing.rewritten === true
  return (
    <section
      className="pr-card ld-card"
      aria-label="Changes since your approval"
      data-testid="landing-changes"
      data-waits={waits}
    >
      <header className="pr-h ld-h" data-waits={waits}>
        {waits ? <WhoMark who="you" /> : <GitCommitHorizontalIcon size={15} aria-hidden="true" />}
        <h2>
          {rewritten
            ? "Rewritten since your approval"
            : `${n === 1 ? "1 change" : `${n} changes`} since your approval`}
        </h2>
        <Button variant="outline" size="sm" className="ld-end" onClick={() => setViewing(true)}>
          <FileTextIcon size={14} aria-hidden="true" />
          View the change
        </Button>
        <LandingDiffDialog taskId={task.id} api={api} open={viewing} onOpenChange={setViewing} />
      </header>
      <div className="ld-b">
        {rewritten ? (
          <p className="pr-n" data-testid="landing-rewritten">
            {landing.branch ?? "The branch"} now points at{" "}
            <code>{(landing.tip ?? "").slice(0, 7)}</code>, which no longer builds on the commit you
            approved ({(landing.approvedHead ?? "").slice(0, 7)}).
          </p>
        ) : (
          <>
            <OpenFiles files={files} />
            {landing.since.length > 0 ? <Since commits={landing.since} quiet={!waits} /> : null}
          </>
        )}
      </div>
      {marking ? (
        <footer className="ld-f">
          <MarkMerged task={task} api={api} reload={reload} />
        </footer>
      ) : null}
    </section>
  )
}

const FILES_SHOWN = 8

/** Approved files no commit holds, as a short list. */
function OpenFiles({ files }: { files: string[] }) {
  if (files.length === 0) return null
  return (
    <ul className="pr-list ld-open" data-testid="landing-files">
      {files.slice(0, FILES_SHOWN).map((path) => (
        <li key={path}>
          <FileDiffIcon size={12} aria-hidden="true" />
          <code>{path}</code>
        </li>
      ))}
      {files.length > FILES_SHOWN ? <li>and {files.length - FILES_SHOWN} more</li> : null}
    </ul>
  )
}

type Standing = {
  title: string
  icon: typeof GitMergeIcon
  /** What ends it, beside the title. */
  ends?: string
  hint?: string
  files?: string[]
}

/** What the approved change still lacks: a commit, a push, the merge, or any change at all. */
function standing(landing: LandingState): Standing {
  const { base, uncommitted, approvedHead } = landing
  if (uncommitted?.gone === true)
    return {
      title: "The approved files are gone",
      icon: FileDiffIcon,
      hint: "This checkout no longer changes them, and no commit holds them.",
      files: uncommitted.files,
    }
  if (uncommitted !== undefined)
    return {
      title: "Not committed yet",
      icon: GitCommitHorizontalIcon,
      hint: "Create pull request… commits these files. A commit of your own counts too.",
      files: uncommitted.files,
    }
  if (landing.unchanged === true)
    return {
      title: "Nothing to merge",
      icon: GitMergeIcon,
      hint: "This task changed no file here.",
    }
  const sha = approvedHead === null ? null : short(approvedHead)
  if (landing.pushTo !== undefined)
    return {
      title: "Not pushed yet",
      icon: UploadIcon,
      ...(sha === null ? {} : { ends: `Ends when ${landing.pushTo} contains ${sha}` }),
    }
  return {
    title: "Not merged yet",
    icon: GitMergeIcon,
    ...(base !== null && sha !== null ? { ends: `Ends when ${base} contains ${sha}` } : {}),
    // Git here is read, never fetched: a merge made on the web shows once the base is pulled.
    ...(base !== null ? { hint: `Merged on the web? Pull ${base} first.` } : {}),
  }
}

function NotMerged({
  task,
  landing,
  api,
  reload,
}: {
  task: TaskDetail
  landing: LandingState
  api: Api
  reload: () => void
}) {
  // A branch that is its own base names itself once: "main", not "main → main".
  const route = [...new Set([landing.branch, landing.base].filter((part) => part !== null))]
  const { title, icon: Icon, ends, hint, files = [] } = standing(landing)
  return (
    <section
      className="pr-card ld-card"
      aria-label={title}
      data-testid="landing-card"
      data-state="landing"
    >
      <header className="pr-h ld-h">
        <Icon className="pr-icon" size={15} aria-hidden="true" />
        <h2>{title}</h2>
        {route.length > 0 ? <code className="ld-route">{route.join(" → ")}</code> : null}
        {ends ? <span className="pr-n ld-end">{ends}</span> : null}
      </header>
      {files.length > 0 ? (
        <div className="ld-b">
          <OpenFiles files={files} />
        </div>
      ) : null}
      <footer className="ld-foot">
        {hint ? (
          <span className="pr-n" data-testid="landing-hint">
            {hint}
          </span>
        ) : null}
        <MarkMerged task={task} api={api} reload={reload} />
      </footer>
    </section>
  )
}

function Landed({ landing }: { landing: LandingState }) {
  const seen =
    landing.at === undefined
      ? null
      : landing.how === "person"
        ? `Marked as merged at ${clock(landing.at)}`
        : `Seen in Git at ${clock(landing.at)}`
  return (
    <section
      className="pr-card ld-card"
      aria-label={landedWords(landing)}
      data-testid="landing-card"
      data-state="landed"
    >
      <header className="pr-h ld-h">
        <WhoMark who="check" />
        <h2>{landedWords(landing)}</h2>
        {seen !== null ? <span className="pr-n ld-end">{seen}</span> : null}
      </header>
    </section>
  )
}

/** The card for the task's Review page; draws nothing for a task that is not shipped or has no record. */
export function LandingCard({
  task,
  api,
  reload,
}: {
  task: TaskDetail
  api: Api
  reload: () => void
}) {
  if (task.stage !== "shipped" || task.archived || !task.landing) return null
  const landing = task.landing
  if (landing.state === "landed") {
    // A merged pull request says so in its own card; an old task's history is not retold.
    if (landing.how === "legacy" || task.pullRequest !== undefined) return null
    return (
      <div className="pr-top" data-testid="landing-top">
        <Landed landing={landing} />
      </div>
    )
  }
  const live = landingOf(task)
  if (live === null) return null
  const open = prOpen(task)
  return (
    <div className="pr-top" data-testid="landing-top">
      {live.since.length > 0 || live.rewritten === true || live.uncommitted?.changed ? (
        <Changes task={task} landing={live} api={api} reload={reload} marking={!open} />
      ) : open ? // The pull request's own card says the rest, its merge included.
      null : (
        <NotMerged task={task} landing={live} api={api} reload={reload} />
      )}
    </div>
  )
}
