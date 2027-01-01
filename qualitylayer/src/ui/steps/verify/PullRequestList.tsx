// The last list of a task: its open pull requests, in the order they merge, until each is merged and the
// gates after it have passed. What waits on the person stands above it as the one card that asks; the
// checks, reviewers and comments are closed rows like every other stage's. Read from the task's own
// `pull-request.json`, which the server keeps current while a window is open.

import { GitPullRequestIcon, PauseIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  forgeNameOf,
  notFollowedWords,
  numberedName,
  requestName,
} from "../../../core/ship/pr-address.ts"
import { stillFollowed } from "../../../core/ship/pr-gate-words.ts"
import { inMergeOrder } from "../../../core/ship/pr-merge-order.ts"
import { isWaiting, type PullRequestLife } from "../../../core/ship/pr-words.ts"
import { requestLacksChange } from "../../../core/ship/publish-choices.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { useNow } from "../../hooks.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { MenuEntry } from "../../shell/bar-menu.tsx"
import { BarMenu } from "../../shell/bar-slots.tsx"
import { pushWaits } from "../../shell/landing-state.ts"
import { PullRequestTurn } from "../../turn/PullRequestTurn.tsx"
import { pullRequestItems } from "../progress/pull-request-items.ts"
import { StageList } from "../progress/StageList.tsx"

type Hold = (reason?: string) => Promise<void>

/** Put on hold with a reason, or the hold that stands with what lifts it. */
function HoldLine({ life, hold }: { life: PullRequestLife; hold: Hold | undefined }) {
  const [reason, setReason] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (why?: string) => {
    setBusy(true)
    setError(null)
    try {
      await hold?.(why)
      setReason(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not go through. Try again.")
    }
    setBusy(false)
  }
  const failed = error === null ? null : <span role="alert">{error}</span>
  if (life.hold)
    return (
      <p className="pr-hold" data-testid="pull-request-hold">
        <PauseIcon className="size-4" aria-hidden="true" />
        <span>
          <b>On hold</b> {life.hold.reason}
        </span>
        {hold ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act()}>
            Lift the hold
          </Button>
        ) : null}
        {failed}
      </p>
    )
  if (hold === undefined || life.state !== "open" || !life.followed) return null
  if (reason === null)
    return (
      <BarMenu id={`hold ${life.url}`}>
        <MenuEntry
          icon={<PauseIcon aria-hidden="true" />}
          title="Nothing asks, wakes your agent or merges until you lift it"
          onClick={() => setReason("")}
        >
          Put {numberedName(life.number).toLowerCase()} on hold…
        </MenuEntry>
      </BarMenu>
    )
  return (
    <form
      className="pr-hold"
      onSubmit={(event) => {
        event.preventDefault()
        void act(reason)
      }}
    >
      <Input
        autoFocus
        aria-label="What it waits for"
        placeholder="What it waits for"
        maxLength={200}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button size="sm" type="submit" disabled={busy || reason.trim() === ""}>
        Put on hold
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setReason(null)}>
        Cancel
      </Button>
      {failed}
    </form>
  )
}

/** Why the rows may be missing or old; null while the request is followed. */
function standingWords(life: PullRequestLife): string | null {
  if (!life.followed) return notFollowedWords(life.url)
  return life.unread === undefined ? null : `The last read did not work. ${life.unread}`
}

/** What is left once the pull request is there; where it stands says the task's first row. */
function leftWords(task: TaskDetail, url: string, watched: boolean): string {
  if (requestLacksChange(task)) return "The approved change is not in the pull request yet"
  if (pushWaits(task)) return "Newer commits are not in the pull request yet"
  if (url === "") return "Finished"
  const forge = forgeNameOf(url)
  return watched
    ? `Review it on ${forge} while its checks run`
    : `Finished. Review and merge it on ${forge}`
}

type Standing = { life: PullRequestLife; task: TaskDetail; watched: boolean }

function Stands({ life: { url }, task, watched }: Standing) {
  return (
    <header className="pr-stands">
      <span className="bp-mark" aria-hidden="true">
        <GitPullRequestIcon size={18} />
      </span>
      <h2>{leftWords(task, url, watched)}</h2>
    </header>
  )
}

function Request({
  life,
  title,
  now,
  task,
  api,
  reload,
}: {
  life: PullRequestLife
  title: string
  now: number
  task: TaskDetail
  api?: Api | undefined
  reload?: (() => void) | undefined
}) {
  const items = pullRequestItems(
    life,
    api
      ? async (thread) => {
          await api.handPullRequestThread(task.id, life.url, thread)
          reload?.()
        }
      : undefined,
  )
  const hold: Hold | undefined =
    api && life.url !== ""
      ? async (reason) => {
          await api.holdPullRequest(task.id, life.url, reason)
          reload?.()
        }
      : undefined
  // What passed needs nobody.
  const open = items.filter(({ state }) => state !== "done")
  const words = standingWords(life)
  // The card above asks and has its own Not now: no second way to put it off.
  const asks = life.state === "open" && isWaiting(life.waiting)
  const holdLine = <HoldLine life={life} hold={asks && !life.hold ? undefined : hold} />
  return (
    <div className="pr-one" data-testid="pull-request-list">
      {life.state === "open" && !asks ? (
        <Stands life={life} task={task} watched={open.some(({ state }) => state === "working")} />
      ) : null}
      {life.hold ? holdLine : null}
      {words === null ? null : (
        <p className="sl-empty" data-testid="pull-request-standing">
          <InlineMarkdown text={words} />
        </p>
      )}
      <StageList title={title} items={open} now={now} counted={false} />
      {life.mergeAfter ? <p className="sl-empty">Merges after {life.mergeAfter}.</p> : null}
      {life.hold ? null : holdLine}
    </div>
  )
}

export function PullRequestList({
  task,
  api,
  reload,
}: {
  task: TaskDetail
  api?: Api | undefined
  reload?: (() => void) | undefined
}) {
  const all = task.pullRequest ? inMergeOrder(task.pullRequest) : []
  const shown = all.filter(stillFollowed)
  const now = useNow(shown.length > 0, 60_000)
  if (task.stage !== "shipped" || shown.length === 0) return null
  return (
    <div className="pr-top" data-testid="pull-request-top">
      <PullRequestTurn task={task} api={api} reload={reload} />
      {shown.map((life) => (
        <Request
          key={life.url}
          life={life}
          title={
            all.length === 1
              ? "Checks and comments"
              : `${all.indexOf(life) + 1} of ${all.length} · ${requestName(life.url, life.number)}`
          }
          {...{ now, task, api, reload }}
        />
      ))}
    </div>
  )
}
