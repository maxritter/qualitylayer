// The card of an approved task whose pull request waits on the person: threads, failing checks, a
// request for changes, a conflict, or a fix to push. It stands only while something does.

import { useState } from "react"
import { toast } from "sonner"
import { forgeNameOf } from "../../core/ship/pr-address.ts"
import { currentRequest } from "../../core/ship/pr-merge-order.ts"
import { fixWords, isWaiting, type PullRequestLife } from "../../core/ship/pr-words.ts"
import type { Api, TaskDetail } from "../api.ts"
import { TurnLabel } from "./TurnLabel.tsx"

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What waits, in a title: "2 threads and 1 failing check wait on you". */
export function waitingTitle(life: PullRequestLife): string {
  const w = life.waiting
  const parts = [
    w.threads > 0 ? plural(w.threads, "thread", "threads") : null,
    w.failing > 0 ? plural(w.failing, "failing check", "failing checks") : null,
    w.changes ? "a request for changes" : null,
    w.conflict === true ? "a conflict with its base" : null,
    w.person === undefined ? null : "a gate",
  ].filter((part): part is string => part !== null)
  if (parts.length === 0) return "A fix is ready to push"
  const single = w.changes || w.conflict === true || w.person !== undefined
  const count = w.threads + w.failing + (single ? 1 : 0)
  const said =
    parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "")
  const verb = parts.length === 1 && count === 1 ? "waits" : "wait"
  return `${said.charAt(0).toUpperCase()}${said.slice(1)} ${verb} on you`
}

/** Something of what waits is work for the agent; a gate that needs the person alone is not. */
const forAgent = ({ waiting: { threads, failing, changes, conflict } }: PullRequestLife) =>
  threads + failing > 0 || changes || conflict === true

function WaitingFooter({
  life,
  asking,
  busy,
  onAct,
}: {
  life: PullRequestLife
  asking: boolean
  busy: "push" | "leave" | null
  onAct: (what: "push" | "leave") => void
}) {
  const { fix } = life
  return (
    <footer className="pr-turn-f">
      {fix ? (
        <button
          type="button"
          className="q-btn primary"
          disabled={busy !== null}
          onClick={() => onAct("push")}
          data-testid="push-fix"
        >
          {busy === "push" ? "Pushing…" : "Push the fix"}
        </button>
      ) : null}
      {asking ? (
        <button
          type="button"
          className="q-link"
          disabled={busy !== null}
          onClick={() => onAct("leave")}
          data-testid="leave-pull-request"
        >
          Not now
        </button>
      ) : null}
      {forAgent(life) ? (
        <span className="pr-hint">
          Settled answers are posted on {forgeNameOf(life.url)} in your name.
        </span>
      ) : null}
      {fix ? (
        <span
          className="pr-hint"
          data-testid="push-fix-sends"
          title={fix.commits.map(({ sha, subject }) => `${sha.slice(0, 7)} ${subject}`).join("\n")}
        >
          {fixWords(fix)}
        </span>
      ) : null}
    </footer>
  )
}

async function performPullRequestAction(
  api: Api,
  taskId: string,
  { url, fix }: Pick<PullRequestLife, "url" | "fix">,
  what: "push" | "leave",
  reload: (() => void) | undefined,
): Promise<string | null> {
  try {
    if (what === "push" && fix !== undefined) {
      await api.pushFix(taskId, { head: fix.head, to: fix.to })
      toast.success(`Pushed. ${forgeNameOf(url)} runs the checks again.`)
    } else {
      await api.leavePullRequest(taskId, url)
    }
    reload?.()
    return null
  } catch (cause) {
    // What the push would send may be another commit or place now: the card names it again.
    if (what === "push") reload?.()
    return cause instanceof Error ? cause.message : "That did not go through. Try again."
  }
}

/** The Your turn card: how much waits, Not now, Push the fix. The open rows under it say what. */
function Waiting({
  task,
  life,
  api,
  reload,
}: {
  task: TaskDetail
  life: PullRequestLife
  api: Api
  reload: (() => void) | undefined
}) {
  const [busy, setBusy] = useState<"push" | "leave" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const w = life.waiting
  const asking = forAgent(life) || w.person !== undefined
  const act = async (what: "push" | "leave") => {
    setBusy(what)
    setError(null)
    const err = await performPullRequestAction(api, task.id, life, what, reload)
    if (err !== null) setError(err)
    setBusy(null)
  }
  return (
    <section
      className="ir-step-turn pr-turn"
      id="your-turn"
      aria-label="Your turn"
      data-testid="pull-request-turn"
      tabIndex={-1}
    >
      <TurnLabel {...(life.number !== null ? { why: `pull request #${life.number}` } : {})} />
      <header>
        <h2>{waitingTitle(life)}</h2>
        {asking ? null : (
          <p>
            Your agent fixed what you agreed to and committed it. QualityLayer pushes nothing on its
            own: push the fix to update the pull request.
          </p>
        )}
      </header>
      {error !== null ? (
        <p className="pr-error" role="alert">
          {error}
        </p>
      ) : null}
      <WaitingFooter life={life} asking={asking} busy={busy} onAct={(what) => void act(what)} />
    </section>
  )
}

export function PullRequestTurn({
  task,
  api,
  reload,
}: {
  task: TaskDetail
  /** Without it (a page that only shows) there is nothing to act with, and no card. */
  api: Api | undefined
  reload: (() => void) | undefined
}) {
  const life = currentRequest(task.pullRequest)
  if (task.stage !== "shipped" || life === undefined || api === undefined) return null
  return isWaiting(life.waiting) ? (
    <Waiting task={task} life={life} api={api} reload={reload} />
  ) : null
}
